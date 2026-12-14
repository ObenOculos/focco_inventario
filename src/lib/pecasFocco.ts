import type { CorFocco, PecaFocco } from '@/hooks/useFoccoPecasQuery';

/**
 * Situação de cada cor no depósito. Só a Focco 02 conta, porque é a que vende e repõe as
 * malas: a 01 não vende desde maio/2026 e o saldo parado dela esconderia o que falta.
 *
 * O mínimo é a venda de 30 dias, a mesma régua da mala, até o Fábio responder se quer outra.
 */
export type SituacaoCor = 'falta' | 'acabando' | 'negativo' | 'ok' | 'parada';

export function situacaoDaCor([, , , loja2, , vendeu30]: CorFocco): SituacaoCor {
  if (vendeu30 > 0) return loja2 <= 0 ? 'falta' : loja2 < vendeu30 ? 'acabando' : 'ok';
  return loja2 < 0 ? 'negativo' : 'parada';
}

export interface LinhaPeca extends PecaFocco {
  loja1: number;
  loja2: number;
  nasMalas: number;
  /** Cores que venderam em 30 dias e não têm saldo na Focco 02. */
  zeradas: number;
  /** Cores com menos saldo do que a venda de 30 dias. */
  acabando: number;
  /** Cores com saldo negativo na Focco 02, vendendo ou não. */
  negativas: number;
}

export function resumirPeca(p: PecaFocco): LinhaPeca {
  const l: LinhaPeca = {
    ...p,
    loja1: 0,
    loja2: 0,
    nasMalas: 0,
    zeradas: 0,
    acabando: 0,
    negativas: 0,
  };
  for (const c of p.cores) {
    l.loja1 += c[2];
    l.loja2 += c[3];
    l.nasMalas += c[4];
    const s = situacaoDaCor(c);
    if (s === 'falta') l.zeradas += 1;
    if (s === 'acabando') l.acabando += 1;
    if (c[3] < 0) l.negativas += 1;
  }
  return l;
}

export const cores = (n: number) => `${n.toLocaleString('pt-BR')} ${n === 1 ? 'cor' : 'cores'}`;
