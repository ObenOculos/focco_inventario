import type { NotaDoMovimento } from '@/hooks/useConsultaErpQuery';

/** Os três movimentos da conta da mala, com os nomes que o gerente usa. */
export type TipoFluxo = NotaDoMovimento['tipo'];
export type FiltroTipo = 'todos' | TipoFluxo;

export const ROTULO_FLUXO: Record<TipoFluxo, string> = {
  remessa: 'Remessa',
  venda: 'Vendida',
  retorno: 'Retorno',
};
