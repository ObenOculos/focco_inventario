import type { ItemPedidoAberto, MovimentoErp, NotaDoMovimento } from '@/hooks/useConsultaErpQuery';

/**
 * Vendas de OUTRO vendedor somadas à mala deste (Erick, 23/12/2026).
 *
 * Quando alguém sai e um colega segue vendendo com a mesma mala, sem nota de remessa, a
 * venda sai no código do colega e a conta acusa falta. Caso que originou: Diego saiu, o
 * Fabrizio vendeu 196 unidades da mala dele, e a falta líquida de 217 caiu para 21.
 *
 * Só a VENDA do outro entra. A remessa e o retorno dele são de outra mala: somá-los
 * misturaria dois estoques.
 */

/** Soma a venda do outro por produto. Produto que só ele vendeu vira linha nova. */
export function somarVendasDeOutro(
  movimentos: readonly MovimentoErp[],
  doOutro: readonly MovimentoErp[]
): MovimentoErp[] {
  const por = new Map<string, MovimentoErp>(movimentos.map((m) => [m.key, { ...m }]));
  for (const o of doOutro) {
    if (!o.venda) continue;
    const m = por.get(o.key);
    if (m) m.venda += o.venda;
    else por.set(o.key, { ...o, remessa: 0, retorno: 0 });
  }
  return [...por.values()];
}

/** As notas de venda do outro, marcadas com o nome dele para a planilha dizer de quem são. */
export const notasDeVendaDoOutro = (
  notas: readonly NotaDoMovimento[],
  nome: string
): NotaDoMovimento[] =>
  notas.filter((n) => n.tipo === 'venda').map((n) => ({ ...n, deOutro: nome }));

/** Pedido em aberto do outro: a venda conta como a dele; a remessa é da mala do outro. */
export const semRemessaDoOutro = (
  itens: readonly ItemPedidoAberto[],
  outro: number | null
): ItemPedidoAberto[] =>
  itens.filter((i) => !(outro !== null && i.tipo === 'remessa' && i.representante_cod === outro));
