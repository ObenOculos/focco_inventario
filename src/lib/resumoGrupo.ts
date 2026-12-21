import type { EstoqueExterno, EstoqueInterno } from '@/hooks/usePanoramaQuery';
import type { PecaFocco } from '@/hooks/useFoccoPecasQuery';
import type { EstoquePower } from '@/hooks/usePowerEstoqueQuery';
import type { EstoqueOticas } from '@/hooks/useOticasEstoqueQuery';
import {
  DIAS_VENCIDA,
  ehOculos,
  montarCentral,
  resumirEstoqueFocco,
  somarContagens,
  type ContagemAguardando,
  type VendedorDaCentral,
} from '@/lib/centralEstoque';
import { faltasDasOticas } from '@/lib/estoqueOticas';
import { resumirPeca } from '@/lib/pecasFocco';

/**
 * O resumo do grupo (Focco, Power e Óticas) que a aba Central › Geral mostra.
 *
 * Saiu de `ResumoGeral.tsx` em 18/12/2026 porque passou a ter DOIS leitores: a tela e o
 * conector MCP (`supabase/functions/mcp-optistock`), por onde o ChatGPT do Fábio pergunta.
 * Se cada um fizesse a própria conta, o ChatGPT diria um número e a tela outro, e o
 * Fábio deixaria de confiar nos dois.
 *
 * Por isso este arquivo não pode importar nada de React nem o cliente do Supabase: o
 * conector roda em Deno e carrega este arquivo direto de `src/`. Tipos dos hooks entram
 * só com `import type` (o Deno descarta). Ver o `deno.json` do conector.
 */

export interface Fonte {
  nome: string;
  /** Quando o dado foi tirado (o Ciclone: quando foi consultado). */
  quando: Date;
  /** O Ciclone é consulta na hora: mostra o horário, não o dia. */
  aoVivo: boolean;
}

export interface Resumo {
  quantidade: number;
  unidade: string;
  custo: number;
  vendeu: number | null;
  /** Dias de venda que a `vendeu` cobre (30, ou o período da exportação do SSótica). */
  diasDeVenda: number;
  falta: number | null;
  /** Peças = produtos distintos com saldo (na Focco, referência + cor). `null` = a fonte não diz. */
  pecas: number | null;
  /** Estoque a preço de venda. Só a Focco tem preço de tabela; as outras fontes, só custo. */
  venda: number | null;
  /** Do que é a falta: "cores", "graus", "peças". */
  faltaDe: string;
  fonte: Fonte | null;
}

/**
 * A data do gateway vem sem fuso ("2026-12-14T03:10") e é hora de Brasília. No navegador o
 * `Date` já lia como hora local, mas no conector (Deno, em UTC) leria como UTC e a data
 * citada ao Fábio sairia 3 horas errada. Por isso o fuso vai explícito: o Brasil não tem
 * horário de verão desde 2019, então -03:00 vale o ano todo.
 */
export function lerData(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(iso)) return new Date(iso);
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00-03:00` : `${iso}-03:00`);
}

export function resumoFocco(
  interno: EstoqueInterno[],
  externo: EstoqueExterno[],
  pecas: { pecas: PecaFocco[]; dias_de_venda?: number } | undefined,
  consultadoEm: Date
): Resumo {
  const e = resumirEstoqueFocco(interno, externo);
  const linhas = pecas?.pecas.map(resumirPeca);
  // Peça = referência + cor: a lista vem por cor e tamanho, então junta por cor.
  const pecasComSaldo = pecas
    ? pecas.pecas.reduce((t, p) => {
        const porCor = new Map<string, number>();
        for (const c of p.cores) porCor.set(c[0], (porCor.get(c[0]) ?? 0) + c[2] + c[3] + c[4]);
        return t + [...porCor.values()].filter((q) => q > 0).length;
      }, 0)
    : null;
  return {
    quantidade: e.total,
    unidade: 'unidades',
    pecas: pecasComSaldo,
    venda: e.venda,
    custo: e.custo,
    vendeu: linhas ? linhas.reduce((s, l) => s + l.vendeu30, 0) : null,
    diasDeVenda: pecas?.dias_de_venda ?? 30,
    falta: linhas ? linhas.reduce((s, l) => s + l.zeradas, 0) : null,
    faltaDe: 'cores',
    fonte: { nome: 'Ciclone', quando: consultadoEm, aoVivo: true },
  };
}

export function resumoPower(p: EstoquePower): Resumo {
  const quando = lerData(p.gerado_em);
  return {
    quantidade: p.unidades,
    unidade: 'unidades',
    // O relatório do Microbit não traz a contagem de graus com saldo nem o preço de venda.
    pecas: null,
    venda: null,
    custo: p.custo,
    // Janela sem o relatório de um dos meses dá venda menor e um estoque que "dura" mais
    // do que dura: melhor não mostrar.
    vendeu: p.venda.completa ? p.venda.lentes.reduce((s, l) => s + l.vendeu30, 0) : null,
    diasDeVenda: 30,
    falta: p.venda.lentes.reduce((s, l) => s + l.zerados, 0),
    faltaDe: 'graus',
    fonte: quando ? { nome: 'Microbit', quando, aoVivo: false } : null,
  };
}

export function resumoOticas(o: EstoqueOticas): Resumo {
  const quando = lerData(o.foto);
  const periodo = o.periodo_venda;
  return {
    quantidade: o.unidades,
    unidade: 'unidades',
    pecas: o.produtos.filter((p) => p.unidades > 0).length,
    venda: null,
    custo: o.custo,
    // Sem período de venda o SSótica só diz "já vendeu um dia", que não é venda do mês.
    vendeu: periodo
      ? o.produtos.reduce(
          (s, p) => s + Object.values(p.lojas).reduce((t, l) => t + l.venda, 0),
          0
        )
      : null,
    diasDeVenda: periodo
      ? Math.round((Date.parse(periodo.ate) - Date.parse(periodo.de)) / 86_400_000) + 1
      : 30,
    falta: faltasDasOticas(o).length,
    faltaDe: 'peças',
    fonte: quando ? { nome: 'SSótica', quando, aoVivo: false } : null,
  };
}

export interface PendenciasGrupo {
  contar: number | null;
  aprovar: number | null;
  zerados: number | null;
  trocar: number | null;
}

/** `null` em cada campo = a fonte dele não carregou (a tela e o chat dizem "fora do ar"). */
export function pendenciasDoGrupo(dados: {
  vendedores: VendedorDaCentral[] | undefined;
  contados: Parameters<typeof somarContagens>[0] | undefined;
  fila: ContagemAguardando[] | undefined;
  power: Resumo | null;
  oticas: EstoqueOticas | undefined;
}): PendenciasGrupo {
  const { vendedores, contados, fila, power, oticas } = dados;
  const central =
    vendedores && contados && fila
      ? montarCentral(vendedores, somarContagens(contados), fila)
      : null;
  return {
    contar: central ? central.malas.filter((m) => m.passo === 'contar').length : null,
    aprovar: central ? central.malas.filter((m) => m.passo === 'aprovar').length : null,
    zerados: power ? power.falta : null,
    trocar: oticas ? faltasDasOticas(oticas).filter((f) => f.outra).length : null,
  };
}

/**
 * A tabela que uma IA lê: o chat dentro do app e o conector MCP mandam exatamente isto.
 * Célula `null` = a fonte não informa esse dado ou não carregou.
 */
export function tabelaDoGrupo(
  partes: { focco: Resumo | null; power: Resumo | null; oticas: Resumo | null },
  pendencias: PendenciasGrupo,
  foraDoAr: { focco: boolean; power: boolean; oticas: boolean }
) {
  return {
    titulo: 'Estoque do grupo por operação',
    colunas: [
      'Operação',
      'Unidades',
      'Peças com saldo',
      'R$ a custo',
      'R$ a preço de venda',
      'Unidades vendidas no período',
      'Dias do período de venda',
      'Em falta',
      'Fonte',
      'Dado tirado em',
    ],
    linhas: (
      [
        ['Focco (óculos)', partes.focco],
        ['Power (lentes)', partes.power],
        ['Óticas (lojas)', partes.oticas],
      ] as const
    ).map(([nome, r]) => [
      nome,
      r?.quantidade ?? null,
      r?.pecas ?? null,
      r ? Math.round(r.custo * 100) / 100 : null,
      r?.venda != null ? Math.round(r.venda * 100) / 100 : null,
      r?.vendeu ?? null,
      r ? r.diasDeVenda : null,
      r?.falta != null ? `${r.falta} ${r.faltaDe}` : null,
      r?.fonte?.nome ?? null,
      r?.fonte
        ? r.fonte.quando.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })
        : null,
    ]),
    indicadores: {
      'Contagens de mala a aprovar (Focco)': pendencias.aprovar,
      [`Malas sem contar há mais de ${DIAS_VENCIDA} dias (Focco)`]: pendencias.contar,
      'Graus zerados que vendem (Power)': pendencias.zerados,
      'Produtos em falta numa loja que outra loja tem (Óticas)': pendencias.trocar,
    } as Record<string, number | null>,
    observacoes: [
      'Célula null = a fonte não informa esse dado ou não carregou.',
      'Só a Focco tem preço de venda de tabela; Power e Óticas só custo.',
      'Em falta: na Focco são cores zeradas que vendem; na Power, graus zerados; nas Óticas, peças.',
      ...(foraDoAr.focco ? ['A Focco (Ciclone) está fora do ar agora.'] : []),
      ...(foraDoAr.power ? ['A Power (Microbit) está fora do ar agora.'] : []),
      ...(foraDoAr.oticas ? ['As Óticas (SSótica) estão fora do ar agora.'] : []),
    ],
  };
}

/** Peças com saldo de uma referência: a lista vem por cor e tamanho, peça é referência + cor. */
function pecasComSaldo(p: PecaFocco): number {
  const porCor = new Map<string, number>();
  for (const c of p.cores) porCor.set(c[0], (porCor.get(c[0]) ?? 0) + c[2] + c[3] + c[4]);
  return [...porCor.values()].filter((q) => q > 0).length;
}

export interface MarcaFocco {
  marca: string;
  pecas: number | null;
  lojas: { rotulo: string; quantidade: number }[];
  malas: number;
  total: number;
  custo: number;
  venda: number;
}

/**
 * O estoque da Focco aberto por marca (coleção no Ciclone), com as MESMAS fontes e o mesmo
 * filtro de óculos do cartão da Geral: cada marca passa por `resumirEstoqueFocco`, então a
 * soma das marcas é o total do cartão. O "Saldo de hoje por marca" da aba Focco vem do kardex
 * (`/focco/mes`), que leva mais de um minuto no ERP: rápido demais para o ChatGPT esperar.
 */
export function focoPorMarca(
  interno: EstoqueInterno[],
  externo: EstoqueExterno[],
  pecas: PecaFocco[] | undefined
): MarcaFocco[] {
  const marcas = new Set([...interno, ...externo].map((l) => l.marca || 'Sem marca'));
  const pecasPorMarca = new Map<string, number>();
  for (const p of pecas ?? []) {
    const m = p.marca || 'Sem marca';
    pecasPorMarca.set(m, (pecasPorMarca.get(m) ?? 0) + pecasComSaldo(p));
  }
  return [...marcas]
    .map((marca) => {
      const daMarca = <T extends { marca: string }>(l: T) => (l.marca || 'Sem marca') === marca;
      const e = resumirEstoqueFocco(interno.filter(daMarca), externo.filter(daMarca));
      return {
        marca,
        pecas: pecas ? (pecasPorMarca.get(marca) ?? 0) : null,
        lojas: e.lojas,
        malas: e.malas,
        total: e.total,
        custo: e.custo,
        venda: e.venda,
      };
    })
    .filter((m) => m.total !== 0 || m.custo !== 0)
    .sort((a, b) => b.total - a.total);
}

export interface LocalFocco {
  /** `null` = o depósito; senão o código do terceiro (representante, ou cliente em demonstração). */
  terceiro: number | null;
  local: string;
  marca: string;
  /** Referência + cor com saldo positivo. */
  pecas: number;
  unidades: number;
  custo: number;
}

/**
 * O estoque da Focco por marca e LOCAL: o depósito e a mala de cada um, só óculos, como o
 * cartão da Geral. Precisa do nível `produto` dos dois lados para contar peça (referência +
 * cor); unidade e custo somam as linhas como vêm, negativo incluído, para fechar com o cartão.
 *
 * A peça que vai do depósito para uma mala conta uma vez só: o Ciclone tira do saldo do
 * depósito e põe no "em terceiro" no mesmo lançamento (remessa).
 */
export function focoPorLocal(interno: EstoqueInterno[], externo: EstoqueExterno[]): LocalFocco[] {
  const por = new Map<string, LocalFocco & { refs: Map<string, number> }>();
  const somar = (
    terceiro: number | null,
    local: string,
    l: { marca: string; codigo_produto?: string | number | null; cor?: string | number | null; quantidade: number; custo: number }
  ) => {
    const marca = l.marca || 'Sem marca';
    const chave = `${terceiro ?? 'dep'}|${marca}`;
    let x = por.get(chave);
    if (!x) {
      x = { terceiro, local, marca, pecas: 0, unidades: 0, custo: 0, refs: new Map() };
      por.set(chave, x);
    }
    x.unidades += l.quantidade;
    x.custo += l.custo;
    const ref = `${l.codigo_produto ?? ''}|${l.cor ?? ''}`;
    x.refs.set(ref, (x.refs.get(ref) ?? 0) + l.quantidade);
  };
  for (const l of interno) if (ehOculos(l.tipo)) somar(null, 'Depósito', l);
  for (const l of externo) {
    if (!ehOculos(l.tipo)) continue;
    somar(l.terceiro_cod, l.terceiro || `Terceiro ${l.terceiro_cod ?? '?'}`, l);
  }
  return [...por.values()]
    .map(({ refs, ...x }) => ({ ...x, pecas: [...refs.values()].filter((q) => q > 0).length }))
    .filter((x) => x.unidades !== 0 || x.custo !== 0)
    .sort(
      (a, b) =>
        Number(a.terceiro !== null) - Number(b.terceiro !== null) ||
        a.local.localeCompare(b.local, 'pt-BR') ||
        b.unidades - a.unidades
    );
}
