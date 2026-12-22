import type { FoccoMes } from '@/hooks/useFoccoMesQuery';
import type { EstoqueOticas, MovimentoOticas } from '@/hooks/useOticasEstoqueQuery';
import type { EstoquePower } from '@/hooks/usePowerEstoqueQuery';

/**
 * Movimentação mensal (Fábio, 22/12/2026, ponto 3): escolher os meses e ver, por local,
 * saldo inicial + entradas − saídas ± ajustes = saldo final, e o final de um mês sendo a
 * abertura do seguinte.
 *
 * As três operações viram a MESMA forma (`MesMovimento`), para uma tabela só:
 *
 *  - Focco: do kardex do Ciclone (`focco_mes.py`), que traz saldo de início e fim por marca e
 *    lugar e o fluxo por motivo. Fecha por construção (o fim é o saldo de hoje menos o
 *    movimento posterior) e o gateway confere centavo a centavo.
 *  - Óticas e Power: as fontes só dão o FLUXO do mês (compra e venda). O saldo de cada fim de
 *    mês é RECONSTRUÍDO a partir do saldo de hoje. Transferência entre lojas e acerto de
 *    inventário não aparecem nessas fontes, então ficam embutidos no saldo inicial: a tela diz
 *    isso (`reconstruido`).
 *
 * "Fechamento abre o seguinte" é calculado, não gravado: o saldo final de um mês e o inicial
 * do próximo saem da mesma conta, e a tela mostra os dois lado a lado para conferir.
 */

export interface Par {
  un: number;
  /** R$ a custo; null quando a fonte não dá custo do movimento (Power). */
  rs: number | null;
}

export interface LinhaMotivo {
  motivo: string;
  origem: string;
  destino: string;
  un: number;
  rs: number | null;
}

export interface MesMovimento {
  /** AAAA-MM */
  mes: string;
  /** Mês corrente: o "final" é o saldo de agora. */
  parcial: boolean;
  inicial: Par;
  entradas: LinhaMotivo[];
  saidas: LinhaMotivo[];
  /** Com sinal: + aumentou o saldo, − diminuiu. */
  ajustes: LinhaMotivo[];
  final: Par;
  /** Óticas e Power: o saldo inicial foi refeito do saldo de hoje e não é medido. */
  reconstruido: boolean;
}

export const somaUn = (l: LinhaMotivo[]) => l.reduce((s, x) => s + x.un, 0);
export const somaRs = (l: LinhaMotivo[]) =>
  l.some((x) => x.rs === null) ? null : l.reduce((s, x) => s + (x.rs ?? 0), 0);

/** inicial + entradas − saídas ± ajustes − final: zero quando a conta fecha. */
export function diferenca(m: MesMovimento): number {
  return m.inicial.un + somaUn(m.entradas) - somaUn(m.saidas) + somaUn(m.ajustes) - m.final.un;
}

// ── Focco ─────────────────────────────────────────────────────────────────────

export const LUGAR_DEPOSITO = 'focco02';
export const LUGAR_MALAS = 'malas';

/** Motivo que só muda a peça de lugar: some quando os dois lugares estão somados. */
const TRANSFERENCIA = new Set([
  'Remessa para a mala',
  'Retorno da mala',
  'Recebido do depósito',
  'Devolvido ao depósito',
]);
/** Motivo sem mercadoria andando: acerto de contagem, ajuste de saldo, reavaliação de custo. */
const AJUSTE = new Set(['Acerto de inventário', 'Ajuste da mala', 'Diferença de custo']);

/** De onde veio e para onde foi, pelo motivo do Ciclone. */
function origemDestino(motivo: string, entrou: boolean, lugar: string): [string, string] {
  const aqui = lugar === LUGAR_MALAS ? 'Malas' : lugar === LUGAR_DEPOSITO ? 'Depósito' : 'Focco';
  switch (motivo) {
    case 'Compra':
      return ['Fornecedor', aqui];
    case 'Venda':
      return [aqui, 'Cliente'];
    case 'Devolução de venda':
      return ['Cliente', aqui];
    case 'Devolução de compra':
      return [aqui, 'Fornecedor'];
    case 'Remessa para a mala':
      return ['Depósito', 'Malas'];
    case 'Recebido do depósito':
      return ['Depósito', 'Malas'];
    case 'Retorno da mala':
    case 'Devolvido ao depósito':
      return ['Malas', 'Depósito'];
    case 'Assistência':
      return [aqui, 'Assistência'];
    case 'Perda':
      return [aqui, 'Baixa por perda'];
    case 'Bonificação':
      return entrou ? ['Fornecedor (bonificação)', aqui] : [aqui, 'Cliente (bonificação)'];
    case 'Acerto de inventário':
      return ['Contagem', aqui];
    case 'Ajuste da mala':
      return ['Nota só da mala', 'Malas'];
    case 'Diferença de custo':
      return ['Nota cancelada', aqui];
    default:
      return entrou ? ['—', aqui] : [aqui, '—'];
  }
}

const mesCurto = (iso: string) => iso.slice(0, 7);

/**
 * `lugar` null = a Focco inteira (depósito + malas): a remessa e o retorno se anulam e não
 * entram nem como entrada nem como saída — a peça não saiu da empresa.
 */
export function movimentoFocco(
  dados: FoccoMes,
  filtro: { lugar: string | null; marcas: string[] }
): MesMovimento[] {
  const hoje = new Date().toISOString().slice(0, 7);
  const marcaOk = (m: string) => filtro.marcas.length === 0 || filtro.marcas.includes(m);
  const lugarOk = (l: string) =>
    filtro.lugar === null ? l === LUGAR_DEPOSITO || l === LUGAR_MALAS : l === filtro.lugar;

  return dados.meses
    .filter((m) => m.fluxo && m.marcas)
    .map((m) => {
      const inicial: Par = { un: 0, rs: 0 };
      const final: Par = { un: 0, rs: 0 };
      for (const mk of m.marcas ?? []) {
        if (!marcaOk(mk.marca)) continue;
        for (const [lg, v] of Object.entries(mk.inicio)) if (lugarOk(lg)) inicial.un += v ?? 0;
        for (const [lg, v] of Object.entries(mk.fim)) if (lugarOk(lg)) final.un += v ?? 0;
        for (const [lg, v] of Object.entries(mk.inicio_valor ?? {}))
          if (lugarOk(lg)) inicial.rs! += v ?? 0;
        for (const [lg, v] of Object.entries(mk.fim_valor ?? {}))
          if (lugarOk(lg)) final.rs! += v ?? 0;
      }

      // Soma por motivo e lugar (o lugar decide origem/destino).
      const por = new Map<
        string,
        { motivo: string; lugar: string; e: number; s: number; ve: number; vs: number }
      >();
      for (const [marca, lugar, motivo, e, s, ve, vs] of m.fluxo ?? []) {
        if (!marcaOk(marca) || !lugarOk(lugar)) continue;
        // Na Focco inteira, a transferência vira um lugar só ("Focco"): os dois lados se somam.
        const chaveLugar = filtro.lugar === null && TRANSFERENCIA.has(motivo) ? 'transf' : lugar;
        const chaveMotivo = chaveLugar === 'transf' ? 'Transferência sem a outra ponta' : motivo;
        const k = `${chaveLugar}|${chaveMotivo}`;
        const x = por.get(k) ?? {
          motivo: chaveMotivo,
          lugar: chaveLugar,
          e: 0,
          s: 0,
          ve: 0,
          vs: 0,
        };
        x.e += e;
        x.s += s;
        x.ve += ve;
        x.vs += vs;
        por.set(k, x);
      }

      const entradas: LinhaMotivo[] = [];
      const saidas: LinhaMotivo[] = [];
      const ajustes: LinhaMotivo[] = [];
      for (const x of por.values()) {
        if (x.lugar === 'transf') {
          // Remessa e retorno somados: sobra só o que uma ponta registrou e a outra não.
          const un = x.e - x.s;
          const rs = x.ve - x.vs;
          if (Math.abs(un) >= 0.5 || Math.abs(rs) >= 0.01)
            ajustes.push({ motivo: x.motivo, origem: 'Depósito', destino: 'Malas', un, rs });
          continue;
        }
        if (AJUSTE.has(x.motivo)) {
          const [origem, destino] = origemDestino(x.motivo, x.e >= x.s, x.lugar);
          ajustes.push({ motivo: x.motivo, origem, destino, un: x.e - x.s, rs: x.ve - x.vs });
          continue;
        }
        if (x.e) {
          const [origem, destino] = origemDestino(x.motivo, true, x.lugar);
          entradas.push({ motivo: x.motivo, origem, destino, un: x.e, rs: x.ve });
        }
        if (x.s) {
          const [origem, destino] = origemDestino(x.motivo, false, x.lugar);
          saidas.push({ motivo: x.motivo, origem, destino, un: x.s, rs: x.vs });
        }
      }
      const ordem = (a: LinhaMotivo, b: LinhaMotivo) => Math.abs(b.un) - Math.abs(a.un);
      return {
        mes: mesCurto(m.mes),
        parcial: mesCurto(m.mes) === hoje,
        inicial,
        entradas: entradas.sort(ordem),
        saidas: saidas.sort(ordem),
        ajustes: ajustes.sort(ordem),
        final,
        reconstruido: false,
      };
    });
}

// ── Óticas ────────────────────────────────────────────────────────────────────

/** Categoria do Fábio (PDF de 21/12): armações, solares e acessórios. */
export const CATEGORIAS_OTICAS = ['Armações', 'Óculos de sol', 'Acessórios'] as const;

/**
 * Óticas: o saldo de hoje (exportação do SSótica) e o fluxo de cada mês. Do mês mais novo para
 * o mais antigo: inicial = final − entrou + saiu, e o inicial vira o final do mês anterior.
 * `lojas` vazio = todas; `grupo` null = todas as categorias.
 */
export function movimentoOticas(
  estoque: EstoqueOticas,
  movimento: MovimentoOticas,
  filtro: { lojas: string[]; grupo: string | null }
): MesMovimento[] {
  const codigoDe = new Map(estoque.lojas.map((l) => [l.nome, l.codigo]));
  const lojaOk = (nome: string) =>
    filtro.lojas.length === 0 || filtro.lojas.includes(codigoDe.get(nome) ?? nome);
  const codigoOk = (cod: string) => filtro.lojas.length === 0 || filtro.lojas.includes(cod);

  // Saldo de hoje no recorte: só o positivo, como o total de cada loja na aba Estoque.
  let un = 0;
  let rs = 0;
  for (const p of estoque.produtos) {
    if (filtro.grupo && p.grupo !== filtro.grupo) continue;
    for (const [cod, s] of Object.entries(p.lojas)) {
      if (!codigoOk(cod)) continue;
      un += s.saldo - (s.negativo ?? 0);
      rs += s.custo ?? 0;
    }
  }

  const meses = [...movimento.meses].sort((a, b) => b.mes.localeCompare(a.mes));
  const saida: MesMovimento[] = [];
  let final: Par = { un, rs };
  for (const m of meses) {
    let e = 0;
    let s = 0;
    let ve = 0;
    let vs = 0;
    for (const l of m.lojas) {
      if (!lojaOk(l.loja)) continue;
      const f = filtro.grupo ? l.grupos.find((g) => g.grupo === filtro.grupo) : l;
      if (!f) continue;
      e += f.entrou;
      s += f.saiu;
      ve += f.custo_entrou;
      vs += f.custo_saiu;
    }
    const inicial: Par = { un: final.un - e + s, rs: (final.rs ?? 0) - ve + vs };
    saida.push({
      mes: m.mes,
      parcial: m.parcial,
      inicial,
      entradas: e
        ? [{ motivo: 'Compra', origem: 'Fornecedor', destino: 'Loja', un: e, rs: ve }]
        : [],
      saidas: s ? [{ motivo: 'Venda', origem: 'Loja', destino: 'Cliente', un: s, rs: vs }] : [],
      ajustes: [],
      final,
      reconstruido: true,
    });
    final = inicial;
  }
  return saida.reverse();
}

// ── Power ─────────────────────────────────────────────────────────────────────

/**
 * Power: lentes compradas e vendidas por mês (relatórios do Microbit) e o saldo de hoje. Mês
 * sem relatório (null) interrompe a reconstrução: dali para trás não há como saber o saldo.
 * Sem custo por movimento: R$ só no saldo de hoje.
 */
export function movimentoPower(power: EstoquePower): MesMovimento[] {
  const meses = [...power.meses].sort((a, b) => b.mes.localeCompare(a.mes));
  const hoje = new Date().toISOString().slice(0, 7);
  const saida: MesMovimento[] = [];
  // Só o saldo positivo, como o total da aba Estoque: o negativo é grau a acertar no Microbit.
  let final: Par = { un: power.unidades, rs: power.custo };
  for (const m of meses) {
    if (m.compradas === null || m.vendidas === null) break;
    const inicial: Par = { un: final.un - m.compradas + m.vendidas, rs: null };
    saida.push({
      mes: m.mes,
      parcial: m.mes === hoje,
      inicial,
      entradas: m.compradas
        ? [
            {
              motivo: 'Compra',
              origem: 'Fornecedor',
              destino: 'Laboratório',
              un: m.compradas,
              rs: null,
            },
          ]
        : [],
      saidas: m.vendidas
        ? [{ motivo: 'Venda', origem: 'Laboratório', destino: 'Cliente', un: m.vendidas, rs: null }]
        : [],
      ajustes: [],
      final,
      reconstruido: true,
    });
    final = inicial;
  }
  return saida.reverse();
}

/** "2026-11" → "nov/2026". */
export function rotuloMes(mes: string) {
  const nomes = [
    'jan',
    'fev',
    'mar',
    'abr',
    'mai',
    'jun',
    'jul',
    'ago',
    'set',
    'out',
    'nov',
    'dez',
  ];
  return `${nomes[Number(mes.slice(5, 7)) - 1]}/${mes.slice(0, 4)}`;
}
