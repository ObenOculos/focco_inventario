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
  /** Código do dono da mala no Ciclone (= `codigo_vendedor` no app). Só nas malas. */
  subCodigo?: number | null;
  marca: string;
  /**
   * Categorias do sistema, em caixa alta; '' quando a empresa não tem o nível (a Óticas
   * só tem grupo, a Power só o grupo de lente). A árvore pula o nível vazio.
   */
  tipo: string;
  subtipo: string;
  grupo: string;
  /** Chave da referência dentro da empresa (código do produto; nas Óticas, o cadastro). */
  ref: string;
  nome: string;
  unidades: number;
  custo: number;
  /** Preço de tabela. Só a Focco tem; Power e Óticas mandam só custo. */
  venda: number | null;
}

/**
 * Marca das lentes da Power. "POWER" sozinho colaria com a coleção POWER de óculos da Focco, e
 * "Lentes Power" logo acima de "POWER" na tabela parecia a mesma marca duas vezes (Fábio, na
 * tela de 21/12/2026). O ponto da empresa na linha também diz de quem é.
 */
export const MARCA_LENTES_POWER = 'LENTES DA POWER';

/**
 * O SSótica chama de "Armações" e "Óculos de sol" o que o Ciclone chama de tipo "OCULOS
 * RECEITUARIO" e "OCULOS SOLAR". Sem a tradução, abrir OBEN mostrava os dois vocabulários
 * lado a lado, em níveis diferentes, e parecia estoque duplicado (tela de 21/12/2026).
 */
const TIPO_DAS_OTICAS: Record<string, string> = {
  ARMACOES: 'OCULOS RECEITUARIO',
  'OCULOS DE SOL': 'OCULOS SOLAR',
  ACESSORIOS: 'ACESSORIOS',
};
const semAcentoMaiusculo = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
const tipoDasOticas = (grupo: string) => {
  const g = semAcentoMaiusculo(grupo);
  return TIPO_DAS_OTICAS[g] ?? g;
};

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
        tipo: marcaDe(l.tipo),
        subtipo: marcaDe(l.subtipo),
        grupo: marcaDe(l.grupo),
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
        subCodigo: l.terceiro_cod,
        marca: marcaDe(l.marca),
        tipo: marcaDe(l.tipo),
        subtipo: marcaDe(l.subtipo),
        grupo: marcaDe(l.grupo),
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
        tipo: 'LENTES',
        subtipo: '',
        grupo: marcaDe(g.grupo),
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
          // O grupo do SSótica é o TIPO do Ciclone: mesmo nível, mesmo nome.
          tipo: tipoDasOticas(p.grupo),
          subtipo: '',
          grupo: '',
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

export function somar(linhas: LinhaEstoque[]): Soma {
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

/**
 * Peças = referências distintas com saldo positivo (vocabulário do app: peça é o produto,
 * unidade é a quantidade). `incompleto` quando há linha sem referência — as malas antes de a
 * consulta por produto chegar —, e aí a tela mostra "…" em vez de um número menor.
 */
export function contarPecas(
  linhas: LinhaEstoque[],
  empresaDe: (local: string) => EmpresaGrupo
): { pecas: number; incompleto: boolean } {
  const porRef = new Map<string, number>();
  let incompleto = false;
  for (const l of linhas) {
    if (!l.ref) {
      if (l.unidades !== 0) incompleto = true;
      continue;
    }
    const k = chaveRef(l, empresaDe);
    porRef.set(k, (porRef.get(k) ?? 0) + l.unidades);
  }
  return { pecas: [...porRef.values()].filter((q) => q > 0).length, incompleto };
}

/** As quatro colunas de "onde está" da tabela por categoria. */
export type GrupoLocal = 'deposito' | 'malas' | 'oticas' | 'power';
export const GRUPOS_LOCAL: { chave: GrupoLocal; rotulo: string; empresa: EmpresaGrupo }[] = [
  { chave: 'deposito', rotulo: 'Depósito', empresa: 'focco' },
  { chave: 'malas', rotulo: 'Malas', empresa: 'focco' },
  { chave: 'oticas', rotulo: 'Óticas', empresa: 'oticas' },
  { chave: 'power', rotulo: 'Power', empresa: 'power' },
];
export const grupoDoLocal = (local: string): GrupoLocal =>
  local === ID_DEPOSITO
    ? 'deposito'
    : local === ID_MALAS
      ? 'malas'
      : local === ID_POWER
        ? 'power'
        : 'oticas';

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
  pecas: number;
  pecasIncompleto: boolean;
  /** Só nas malas: cada dono de mala, do maior para o menor. */
  subs: (Soma & { nome: string; codigo: number | null; pecas: number; pecasIncompleto: boolean })[];
}

export function porLocal(linhas: LinhaEstoque[], locais: LocalEstoque[]): LinhaLocal[] {
  const empresaDe = empresaDoLocal(locais);
  return locais.map((local) => {
    const doLocal = linhas.filter((l) => l.local === local.id);
    const subs = new Map<string, LinhaEstoque[]>();
    for (const l of doLocal) {
      if (!l.sub) continue;
      const lista = subs.get(l.sub) ?? [];
      lista.push(l);
      subs.set(l.sub, lista);
    }
    const p = contarPecas(doLocal, empresaDe);
    return {
      local,
      ...somar(doLocal),
      pecas: p.pecas,
      pecasIncompleto: p.incompleto,
      subs: [...subs.entries()]
        .map(([nome, ls]) => {
          const p = contarPecas(ls, empresaDe);
          return {
            nome,
            codigo: ls.find((l) => l.subCodigo != null)?.subCodigo ?? null,
            ...somar(ls),
            pecas: p.pecas,
            pecasIncompleto: p.incompleto,
          };
        })
        .filter((s) => s.unidades !== 0 || s.custo !== 0)
        .sort((a, b) => b.unidades - a.unidades),
    };
  });
}

export interface LinhaMarca extends Soma {
  marca: string;
  referencias: number;
  onde: { nome: string; unidades: number }[];
}

export function porMarca(linhas: LinhaEstoque[], locais: LocalEstoque[]): LinhaMarca[] {
  const empresaDe = empresaDoLocal(locais);
  const nomeDe = new Map(locais.map((l) => [l.id, l.nome] as const));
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
      // Por LOCAL (as malas juntas): é a comparação depósito × malas que o Fábio quer ver
      // marca a marca. Mala por dono fica para o filtro de mala.
      const onde = new Map<string, number>();
      for (const l of ls) {
        const n = nomeDe.get(l.local) ?? l.local;
        onde.set(n, (onde.get(n) ?? 0) + l.unidades);
      }
      return {
        marca,
        ...somar(ls),
        referencias: [...refs.values()].filter((q) => q > 0).length,
        onde: [...onde.entries()]
          .filter(([, q]) => q !== 0)
          .map(([nome, unidades]) => ({ nome, unidades }))
          .sort((a, b) => b.unidades - a.unidades),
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
  /** Unidades em cada coluna de "onde está": Depósito, Malas, Óticas, Power. */
  porGrupo: Record<GrupoLocal, number>;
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
      const porGrupo: Record<GrupoLocal, number> = { deposito: 0, malas: 0, oticas: 0, power: 0 };
      for (const l of ls) porGrupo[grupoDoLocal(l.local)] += l.unidades;
      return {
        chave,
        porGrupo,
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

/* ---------------------------------------------------------------------------------------- */

export const NIVEIS_ESTOQUE = [
  { chave: 'marca', rotulo: 'Marca' },
  { chave: 'tipo', rotulo: 'Tipo' },
  { chave: 'subtipo', rotulo: 'Subtipo' },
  { chave: 'grupo', rotulo: 'Grupo' },
] as const;

export interface NoEstoque extends Soma {
  /** Caminho até aqui, único na árvore: "OBEN›OCULOS RECEITUARIO". */
  chave: string;
  rotulo: string;
  valor: string;
  /** Onde está, por local (as malas juntas), do que tem mais para o que tem menos. */
  onde: { nome: string; unidades: number }[];
  /** Unidades em cada coluna de "onde está": Depósito, Malas, Óticas, Power. */
  porGrupo: Record<GrupoLocal, number>;
  pecas: number;
  pecasIncompleto: boolean;
  /** Empresas que têm alguma linha aqui: o ponto colorido da linha. */
  empresas: EmpresaGrupo[];
  filhos: NoEstoque[];
  /** As referências que não têm categoria abaixo (no Grupo, todas). */
  referencias: LinhaReferencia[];
  /** Linhas por baixo deste nó: para saber se alguma ainda está sem referência. */
  linhas: LinhaEstoque[];
}

function ondeDe(linhas: LinhaEstoque[], nomeDe: Map<string, string>) {
  const onde = new Map<string, number>();
  for (const l of linhas) {
    const n = nomeDe.get(l.local) ?? l.local;
    onde.set(n, (onde.get(n) ?? 0) + l.unidades);
  }
  return [...onde.entries()]
    .filter(([, q]) => q !== 0)
    .map(([nome, unidades]) => ({ nome, unidades }))
    .sort((a, b) => b.unidades - a.unidades);
}

/**
 * Estoque nas categorias do sistema: Marca › Tipo › Subtipo › Grupo, e as referências
 * embaixo (pedido do Erick, 21/12/2026: "usar as categorias que existem no sistema").
 * Nível vazio é pulado: a Óticas vai de marca direto ao grupo.
 */
export function arvoreEstoque(linhas: LinhaEstoque[], locais: LocalEstoque[]): NoEstoque[] {
  const nomeDe = new Map(locais.map((l) => [l.id, l.nome] as const));
  const empresaDe = empresaDoLocal(locais);
  const porGrupoDe = (ls: LinhaEstoque[]) => {
    const g: Record<GrupoLocal, number> = { deposito: 0, malas: 0, oticas: 0, power: 0 };
    for (const l of ls) g[grupoDoLocal(l.local)] += l.unidades;
    return g;
  };
  const montar = (
    ls: LinhaEstoque[],
    nivel: number,
    prefixo: string
  ): {
    nos: NoEstoque[];
    soltas: LinhaEstoque[];
  } => {
    if (nivel >= NIVEIS_ESTOQUE.length) return { nos: [], soltas: ls };
    const { chave: campo, rotulo } = NIVEIS_ESTOQUE[nivel];
    const grupos = new Map<string, LinhaEstoque[]>();
    const vazias: LinhaEstoque[] = [];
    for (const l of ls) {
      const v = l[campo];
      if (!v) vazias.push(l);
      else grupos.set(v, [...(grupos.get(v) ?? []), l]);
    }
    const nos: NoEstoque[] = [...grupos.entries()].map(([valor, g]) => {
      const chave = prefixo ? `${prefixo}›${valor}` : valor;
      const abaixo = montar(g, nivel + 1, chave);
      return {
        chave,
        rotulo,
        valor,
        ...somar(g),
        onde: ondeDe(g, nomeDe),
        porGrupo: porGrupoDe(g),
        ...(() => {
          const p = contarPecas(g, empresaDe);
          return { pecas: p.pecas, pecasIncompleto: p.incompleto };
        })(),
        empresas: [...new Set(g.map((l) => empresaDe(l.local)))],
        filhos: abaixo.nos,
        referencias: porReferencia(abaixo.soltas, locais),
        linhas: g,
      };
    });
    // Sem este nível: desce para o próximo no mesmo lugar da árvore.
    const pulando = vazias.length ? montar(vazias, nivel + 1, prefixo) : { nos: [], soltas: [] };
    return {
      nos: [...nos, ...pulando.nos]
        .filter((n) => n.unidades !== 0 || n.custo !== 0)
        .sort((a, b) => b.unidades - a.unidades),
      soltas: pulando.soltas,
    };
  };
  // Empresa em cima de tudo (Erick, 22/12/2026): Focco, Power e Óticas têm cadastros
  // diferentes, e misturar as marcas das três numa lista só escondia de quem é cada uma.
  const porEmpresa = new Map<EmpresaGrupo, LinhaEstoque[]>();
  for (const l of linhas) {
    const e = empresaDe(l.local);
    porEmpresa.set(e, [...(porEmpresa.get(e) ?? []), l]);
  }
  return ORDEM_EMPRESA.filter((e) => porEmpresa.has(e))
    .map((e): NoEstoque => {
      const g = porEmpresa.get(e) ?? [];
      const abaixo = montar(g, 0, e);
      const p = contarPecas(g, empresaDe);
      return {
        chave: e,
        rotulo: 'Empresa',
        valor: ROTULO_EMPRESA_FONTE[e],
        ...somar(g),
        onde: ondeDe(g, nomeDe),
        porGrupo: porGrupoDe(g),
        pecas: p.pecas,
        pecasIncompleto: p.incompleto,
        empresas: [e],
        filhos: abaixo.nos,
        referencias: porReferencia(abaixo.soltas, locais),
        linhas: g,
      };
    })
    .filter((n) => n.unidades !== 0 || n.custo !== 0);
}

const ORDEM_EMPRESA: EmpresaGrupo[] = ['focco', 'power', 'oticas'];
/** O nome da empresa com o sistema de onde vem o número. */
export const ROTULO_EMPRESA_FONTE: Record<EmpresaGrupo, string> = {
  focco: 'Focco (Ciclone)',
  power: 'Power (Microbit)',
  oticas: 'Óticas (SSótica)',
};
