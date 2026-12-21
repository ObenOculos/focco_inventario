import { endOfMonth, format, startOfMonth, startOfYear, subMonths } from 'date-fns';
import type { FormaNota, NotaFocco, RecebidoFocco } from '@/hooks/useFoccoMesQuery';

/**
 * As contas do faturamento da Focco, sem React: o que a tela soma e filtra a partir da
 * lista de notas e de títulos recebidos do período (`/focco/periodo`).
 *
 * Regra dos blocos (a mesma da planilha do Fábio, conferida em out/nov de 2026): entra no
 * faturado a nota de venda NÃO cancelada que gera financeiro. Venda, custo e peças falam
 * sempre do mesmo conjunto de notas, para a margem fazer sentido. A venda sem financeiro
 * (51027) aparece no bloco dela, fora do total.
 */

export const reais = (n: number) =>
  n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

export interface Periodo {
  de: string;
  ate: string;
}

const iso = (d: Date) => format(d, 'yyyy-MM-dd');

export type Atalho = 'mes-passado' | 'este-mes' | 'tres-meses' | 'ano';

export const ATALHOS: { valor: Atalho; rotulo: string }[] = [
  { valor: 'mes-passado', rotulo: 'Mês passado' },
  { valor: 'este-mes', rotulo: 'Este mês' },
  { valor: 'tres-meses', rotulo: '3 meses' },
  { valor: 'ano', rotulo: 'No ano' },
];

export function periodoDoAtalho(a: Atalho, hoje = new Date()): Periodo {
  switch (a) {
    case 'mes-passado': {
      const m = subMonths(hoje, 1);
      return { de: iso(startOfMonth(m)), ate: iso(endOfMonth(m)) };
    }
    case 'este-mes':
      return { de: iso(startOfMonth(hoje)), ate: iso(hoje) };
    case 'tres-meses':
      return { de: iso(startOfMonth(subMonths(hoje, 2))), ate: iso(hoje) };
    case 'ano':
      return { de: iso(startOfYear(hoje)), ate: iso(hoje) };
  }
}

/** O mês inteiro de uma data AAAA-MM-DD, até hoje se for o mês corrente. */
export function periodoDoMes(mes: string, hoje = new Date()): Periodo {
  const inicio = new Date(`${mes.slice(0, 7)}-01T00:00:00`);
  const fim = endOfMonth(inicio);
  return { de: iso(inicio), ate: iso(fim > hoje ? hoje : fim) };
}

export function atalhoDe(p: Periodo, hoje = new Date()): Atalho | null {
  return (
    ATALHOS.find((a) => {
      const q = periodoDoAtalho(a.valor, hoje);
      return q.de === p.de && q.ate === p.ate;
    })?.valor ?? null
  );
}

// Ordem e nome de cada forma, do jeito que a Focco fala. O bloco 50% é a outra parte de uma
// nota fiscal: mesmo cliente, mesmas peças, e só a nota baixa o estoque.
export const FORMAS: { forma: FormaNota; rotulo: string }[] = [
  { forma: 'nota', rotulo: 'Nota fiscal' },
  { forma: 'bloco50', rotulo: 'Bloco junto da nota' },
  { forma: 'bloco', rotulo: 'Só bloco' },
];

/** Vendas que ficam FORA do total (a planilha do Fábio não as soma), mas aparecem na tela. */
export const FORMAS_FORA: { forma: FormaNota; rotulo: string; motivo: string }[] = [
  { forma: 'sem_financeiro', rotulo: 'Sem financeiro', motivo: 'não gera conta a receber' },
  { forma: 'assistencia', rotulo: 'Assistência', motivo: 'conserto e troca' },
];

export const rotuloForma = (f: FormaNota) =>
  [...FORMAS, ...FORMAS_FORA].find((x) => x.forma === f)?.rotulo ?? f;

/** Entra no faturado: não cancelada, gera financeiro e não é assistência. */
export const faturada = (n: NotaFocco) => !n[7] && n[8] && n[6] !== 'assistencia';

export interface Soma {
  notas: number;
  valor: number;
  custo: number;
  pecas: number;
  core: number;
  pecasCore: number;
}

const ZERO: Soma = { notas: 0, valor: 0, custo: 0, pecas: 0, core: 0, pecasCore: 0 };

export function somar(notas: NotaFocco[]): Soma {
  return notas.reduce(
    (s, n) => ({
      notas: s.notas + 1,
      valor: s.valor + n[9],
      core: s.core + n[10],
      pecas: s.pecas + n[11],
      pecasCore: s.pecasCore + n[12],
      custo: s.custo + n[13],
    }),
    ZERO
  );
}

/** Custo como parte da venda: "custo 28% da venda". `null` sem venda. */
export const pctCusto = (s: Pick<Soma, 'valor' | 'custo'>) =>
  s.valor > 0 ? Math.round((s.custo / s.valor) * 100) : null;

export const somarRecebido = (r: RecebidoFocco[]) => r.reduce((s, x) => s + x[7], 0);

export interface LinhaRepresentante extends Soma {
  codigo: number;
  nome: string;
  recebido: number;
}

/**
 * Faturado e recebido por representante. O recebido é pelo representante do TÍTULO, e um
 * representante pode receber num período em que não faturou: ele entra na lista do mesmo jeito.
 */
export function porRepresentante(
  notas: NotaFocco[],
  recebidos: RecebidoFocco[]
): LinhaRepresentante[] {
  const por = new Map<number, LinhaRepresentante>();
  const linha = (codigo: number, nome: string) => {
    let l = por.get(codigo);
    if (!l) {
      l = { ...ZERO, codigo, nome, recebido: 0 };
      por.set(codigo, l);
    }
    return l;
  };
  for (const n of notas) {
    if (!faturada(n)) continue;
    const l = linha(n[4], n[5]);
    l.notas += 1;
    l.valor += n[9];
    l.core += n[10];
    l.pecas += n[11];
    l.pecasCore += n[12];
    l.custo += n[13];
  }
  for (const r of recebidos) {
    if (!r[6] || r[3] === null) continue;
    linha(r[3], r[4]).recebido += r[7];
  }
  return [...por.values()];
}

// "MICHEL DE AREA LEAO" viraria "Michel De": a partícula não conta como sobrenome.
const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/** "MISTERCLAUDIO SILVA PINHEIRO" → "Misterclaudio Silva". A razão social da Focco fica curta. */
export function nomeCurto(nome: string) {
  const [primeiro, ...resto] = nome.toLowerCase().split(/\s+/).filter(Boolean);
  const sobrenome = resto.find((p) => !PARTICULAS.has(p));
  return [primeiro, sobrenome]
    .filter((p): p is string => Boolean(p))
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

/** "2026-11-03" → "03/11". */
export const diaMes = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
/** "2026-11-03" → "03/11/2026". */
export const dataBr = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/**
 * SSótica e Microbit fecham a venda por MÊS: no período entra cada mês que ele toca, inteiro.
 */
export function mesesDoPeriodo<T extends { mes: string }>(
  meses: T[],
  periodo: { de: string; ate: string }
): T[] {
  const de = periodo.de.slice(0, 7);
  const ate = periodo.ate.slice(0, 7);
  return meses.filter((m) => m.mes.slice(0, 7) >= de && m.mes.slice(0, 7) <= ate);
}
