import type { NotaDoMovimento } from '@/hooks/useConsultaErpQuery';

/**
 * Os movimentos da conta da mala, com os nomes do Ciclone encurtados (pedido do
 * Erick, 15/12/2026: "Vendida" não é palavra do ERP; quem confere procura o nome que vê lá).
 */
export type TipoFluxo = NotaDoMovimento['tipo'];
export type FiltroTipo = 'todos' | TipoFluxo;

export const ROTULO_FLUXO: Record<TipoFluxo, string> = {
  remessa: 'Remessa p/ fora',
  venda: 'Venda mala',
  retorno: 'Retorno de remessa',
  bonificacao: 'Bonificação',
};

/**
 * O nome por extenso no Ciclone, para a dica ao passar o mouse. Remessa e venda são tipos
 * de pedido (`vdtpo`: 7; 2 e 14); o retorno é nota de ENTRADA, sem pedido, e se reconhece
 * pelo CFOP x904.
 */
export const NOME_CICLONE: Record<TipoFluxo, string> = {
  remessa: 'Tipo de pedido 7 · REMESSA P/ FORA DO ESTABELECIMENTO',
  venda: 'Tipos de pedido 2 e 14 · PEDIDO DE VENDA - MALA e PEDIDO DE VENDA - CORE',
  retorno: 'Nota de entrada CFOP 1904/2904 · Retorno de remessa p/ venda fora do estabelecimento',
  bonificacao: 'Tipos de pedido 3 e 4 · BONIFICAÇÃO e BONIFICAÇÃO - URGENTE',
};
