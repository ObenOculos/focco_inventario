import type { EstoqueExterno, EstoqueInterno } from '@/hooks/usePanoramaQuery';
import type { EstoquePower } from '@/hooks/usePowerEstoqueQuery';
import type { EstoqueOticas } from '@/hooks/useOticasEstoqueQuery';
import { ehOculos } from '@/lib/centralEstoque';
import { lerData, type Fonte } from '@/lib/resumoGrupo';

/**
 * O estoque do grupo inteiro como UMA lista de linhas (local × referência), para a tela de
 * Estoque da Visão geral ler na ordem que o Fábio pediu (21/12/2026): resumo (custo, unidades,
 * preço de venda) → onde está → por marca → por referência, com um filtro de Loja que vale
 * para tudo.
 *
 * Por que uma lista só: cada recorte (local, marca, referência) é uma SOMA da mesma lista,
 * então o total do resumo, a soma da tabela "Onde está" e a da tabela de marcas são o mesmo
 * número por construção. Quando cada bloco fazia a própria conta, um dizia 32.032 e o outro
 * 32.034 e o Fábio perguntava qual era o certo.
 *
 * Sem React e sem Supabase, como o `resumoGrupo.ts`: se o conector MCP um dia precisar, lê
 * daqui.
 */

export type EmpresaGrupo = 'focco' | 'power' | 'oticas';

export const NOME_EMPRESA: Record<EmpresaGrupo, string> = {
  focco: 'Focco',
  power: 'Power',
  oticas: 'Óticas',
};

export interface LocalEstoque {
  /** `focco-deposito`, `focco-malas`, `power`, `otica:<código da loja no SSótica>`. */
  id: string;
  empresa: EmpresaGrupo;
  /** Sem a empresa: "Depósito", "Malas", "Lentes", "Crateús". */
  nome: string;
  fonte: Fonte | null;
}

export interface LinhaEstoque {
  local: string;
  /** Só nas malas: o dono da mala (terceiro do Ciclone). */
  sub?: string;
  marca: string;
  /** Chave da referência dentro da empresa (código do produto; nas Óticas, o cadastro). */
  ref: string;
  nome: string;
  unidades: number;
  custo: number;
  /** Preço de tabela. Só a Focco tem; Power e Óticas mandam só custo. */
  venda: number | null;
}

/** Marca das lentes da Power: "POWER" sozinho colaria com a coleção POWER de óculos da Focco. */
export const MARCA_LENTES_POWER = 'Lentes Power';

/**
 * A mesma marca vem "OBEN" do Ciclone e "Oben" do SSótica: sem isto a tabela de marcas tinha
 * duas linhas da Oben (vista na tela em 21/12/2026). Junta pela grafia em maiúsculas.
 */
const marcaDe = (m: string | null | undefined) => (m ?? '').trim().toUpperCase() || 'SEM MARCA';

export const ID_DEPOSITO = 'focco-deposito';
export const ID_MALAS = 'focco-malas';
export const ID_POWER = 'power';

export function montarEstoque(dados: {
  interno?: EstoqueInterno[];
  externo?: EstoqueExterno[];
  /** Quando o app consultou o Ciclone (o `dataUpdatedAt` da consulta mais velha). */
  consultadoEm?: Date | null;
  power?: EstoquePower;
  oticas?: EstoqueOticas;
}): { locais: LocalEstoque[]; linhas: LinhaEstoque[] } {
  const { interno, externo, consultadoEm, power, oticas } = dados;
  const locais: LocalEstoque[] = [];
  const linhas: LinhaEstoque[] = [];
  const ciclone: Fonte | null = consultadoEm
    ? { nome: 'Ciclone', quando: consultadoEm, aoVivo: true }
    : null;

  // Focco: o mesmo recorte do cartão antigo (`resumirEstoqueFocco`): só óculos, negativo
  // incluído, para o total fechar com o que o Ciclone diz.
  if (interno) {
    locais.push({ id: ID_DEPOSITO, empresa: 'focco', nome: 'Depósito', fonte: ciclone });
    for (const l of interno) {
      if (!ehOculos(l.tipo)) continue;
      linhas.push({
        local: ID_DEPOSITO,
        marca: marcaDe(l.marca),
        // Vazio no nível de categoria das malas (sem produto): conta na soma, não como referência.
        ref: l.codigo_produto == null ? '' : String(l.codigo_produto),
        nome: l.nome_produto ?? '',
        unidades: l.quantidade,
        custo: l.custo,
        venda: l.valor,
      });
    }
  }
  if (externo) {
    locais.push({ id: ID_MALAS, empresa: 'focco', nome: 'Malas', fonte: ciclone });
    for (const l of externo) {
      if (!ehOculos(l.tipo)) continue;
      linhas.push({
        local: ID_MALAS,
        sub: l.terceiro || `Terceiro ${l.terceiro_cod ?? '?'}`,
        marca: marcaDe(l.marca),
        // Vazio no nível de categoria das malas (sem produto): conta na soma, não como referência.
        ref: l.codigo_produto == null ? '' : String(l.codigo_produto),
        nome: l.nome_produto ?? '',
        unidades: l.quantidade,
        custo: l.custo,
        venda: l.valor,
      });
    }
  }

  // Power: o Microbit dá custo por GRUPO de lente (visão simples, multifocal…), não por grau.
  // O grupo faz as vezes de referência — é o nível em que o custo existe.
  if (power) {
    const quando = lerData(power.gerado_em);
    locais.push({
      id: ID_POWER,
      empresa: 'power',
      nome: 'Lentes',
      fonte: quando ? { nome: 'Microbit', quando, aoVivo: false } : null,
    });
    for (const g of power.grupos) {
      linhas.push({
        local: ID_POWER,
        marca: MARCA_LENTES_POWER,
        ref: g.grupo,
        nome: g.grupo,
        unidades: g.unidades,
        custo: g.custo,
        venda: null,
      });
    }
  }

  // Óticas: uma linha por produto e loja. Só o saldo POSITIVO, como o total de cada loja no
  // gateway (`oticas.py`): o negativo é cadastro a conferir e fica fora da soma lá também.
  if (oticas) {
    for (const loja of oticas.lojas) {
      const quando = lerData(loja.foto);
      locais.push({
        id: `otica:${loja.codigo}`,
        empresa: 'oticas',
        nome: loja.nome,
        fonte: quando ? { nome: 'SSótica', quando, aoVivo: false } : null,
      });
    }
    for (const p of oticas.produtos) {
      for (const [codigo, s] of Object.entries(p.lojas)) {
        const unidades = s.saldo - (s.negativo ?? 0);
        const custo = s.custo ?? 0;
        if (unidades === 0 && custo === 0) continue;
        linhas.push({
          local: `otica:${codigo}`,
          marca: marcaDe(p.marca),
          ref: p.codigo,
          nome: p.nome,
          unidades,
          custo,
          venda: null,
        });
      }
    }
  }

  return { locais, linhas };
}

export interface Soma {
  unidades: number;
  custo: number;
  /** `null` quando nenhuma linha somada tem preço de venda. */
  venda: number | null;
  /** Alguma linha somada não tem preço de venda: o total de venda é só de parte. */
  vendaParcial: boolean;
}

function somar(linhas: LinhaEstoque[]): Soma {
  let unidades = 0;
  let custo = 0;
  let venda: number | null = null;
  let semVenda = false;
  for (const l of linhas) {
    unidades += l.unidades;
    custo += l.custo;
    if (l.venda === null) semVenda = true;
    else venda = (venda ?? 0) + l.venda;
  }
  return { unidades, custo, venda, vendaParcial: semVenda && venda !== null };
}

const chaveRef = (l: LinhaEstoque, empresaDe: (local: string) => EmpresaGrupo) =>
  `${empresaDe(l.local)}|${l.ref}`;

export interface ResumoEstoque extends Soma {
  /** Referências distintas com saldo positivo (peça = produto distinto). */
  referencias: number;
  locais: number;
  malas: number;
}

export function resumir(linhas: LinhaEstoque[], locais: LocalEstoque[]): ResumoEstoque {
  const empresaDe = empresaDoLocal(locais);
  const porRef = new Map<string, number>();
  for (const l of linhas) {
    if (!l.ref) continue;
    const k = chaveRef(l, empresaDe);
    porRef.set(k, (porRef.get(k) ?? 0) + l.unidades);
  }
  const malas = new Set<string>();
  for (const l of linhas) if (l.sub && l.unidades > 0) malas.add(l.sub);
  return {
    ...somar(linhas),
    referencias: [...porRef.values()].filter((q) => q > 0).length,
    locais: locais.length,
    malas: malas.size,
  };
}

export function empresaDoLocal(locais: LocalEstoque[]) {
  const m = new Map(locais.map((l) => [l.id, l.empresa] as const));
  return (local: string): EmpresaGrupo => m.get(local) ?? 'focco';
}

export interface LinhaLocal extends Soma {
  local: LocalEstoque;
  /** Só nas malas: cada dono de mala, do maior para o menor. */
  subs: (Soma & { nome: string })[];
}

export function porLocal(linhas: LinhaEstoque[], locais: LocalEstoque[]): LinhaLocal[] {
  return locais.map((local) => {
    const doLocal = linhas.filter((l) => l.local === local.id);
    const subs = new Map<string, LinhaEstoque[]>();
    for (const l of doLocal) {
      if (!l.sub) continue;
      const lista = subs.get(l.sub) ?? [];
      lista.push(l);
      subs.set(l.sub, lista);
    }
    return {
      local,
      ...somar(doLocal),
      subs: [...subs.entries()]
        .map(([nome, ls]) => ({ nome, ...somar(ls) }))
        .filter((s) => s.unidades !== 0 || s.custo !== 0)
        .sort((a, b) => b.unidades - a.unidades),
    };
  });
}

export interface LinhaMarca extends Soma {
  marca: string;
  referencias: number;
}

export function porMarca(linhas: LinhaEstoque[], locais: LocalEstoque[]): LinhaMarca[] {
  const empresaDe = empresaDoLocal(locais);
  const grupos = new Map<string, LinhaEstoque[]>();
  for (const l of linhas) {
    const lista = grupos.get(l.marca) ?? [];
    lista.push(l);
    grupos.set(l.marca, lista);
  }
  return [...grupos.entries()]
    .map(([marca, ls]) => {
      const refs = new Map<string, number>();
      for (const l of ls) {
        if (!l.ref) continue;
        const k = chaveRef(l, empresaDe);
        refs.set(k, (refs.get(k) ?? 0) + l.unidades);
      }
      return {
        marca,
        ...somar(ls),
        referencias: [...refs.values()].filter((q) => q > 0).length,
      };
    })
    .filter((m) => m.unidades !== 0 || m.custo !== 0)
    .sort((a, b) => b.unidades - a.unidades);
}

export interface LinhaReferencia extends Soma {
  chave: string;
  ref: string;
  nome: string;
  marca: string;
  empresa: EmpresaGrupo;
  /** Onde está, do local com mais para o com menos (mala aparece com o nome do dono). */
  onde: { nome: string; unidades: number }[];
}

export function porReferencia(linhas: LinhaEstoque[], locais: LocalEstoque[]): LinhaReferencia[] {
  const empresaDe = empresaDoLocal(locais);
  const nomeDe = new Map(locais.map((l) => [l.id, l.nome] as const));
  const grupos = new Map<string, LinhaEstoque[]>();
  for (const l of linhas) {
    if (!l.ref) continue;
    const k = chaveRef(l, empresaDe);
    const lista = grupos.get(k) ?? [];
    lista.push(l);
    grupos.set(k, lista);
  }
  return [...grupos.entries()]
    .map(([chave, ls]) => {
      const onde = new Map<string, number>();
      for (const l of ls) {
        const n = l.sub ?? nomeDe.get(l.local) ?? l.local;
        onde.set(n, (onde.get(n) ?? 0) + l.unidades);
      }
      const primeira = ls[0];
      return {
        chave,
        ref: primeira.ref,
        nome: ls.find((l) => l.nome)?.nome ?? '',
        marca: primeira.marca,
        empresa: empresaDe(primeira.local),
        ...somar(ls),
        onde: [...onde.entries()]
          .filter(([, q]) => q !== 0)
          .map(([nome, unidades]) => ({ nome, unidades }))
          .sort((a, b) => b.unidades - a.unidades),
      };
    })
    .filter((r) => r.unidades !== 0 || r.custo !== 0)
    .sort((a, b) => b.unidades - a.unidades);
}
