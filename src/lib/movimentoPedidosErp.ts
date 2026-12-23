import type { PedidoErp } from '@/hooks/useConsultaErpQuery';

/** O mínimo para classificar: serve à linha da Consulta e ao agregado do Panorama. */
type ComOperacao = Pick<PedidoErp, 'classif_operacao' | 'operacao_desc'>;

/**
 * O que a linha É para quem confere, e não só para o fisco.
 *
 * `classif_operacao` sai do CFOP, e o CFOP x102 cobre três coisas que o Faturamento da Focco
 * já separa (`FORMAS`, em `erp-gateway/focco_mes.py`): venda, assistência e nota sem
 * financeiro. Só pelo CFOP, a assistência entrava na soma de "VENDA" (23/12/2026). A coluna
 * "Classif. (CFOP)" continua mostrando o fiscal; este é o eixo do filtro e do Sintético.
 */
export function movimentoDe(l: ComOperacao): string {
  const fiscal = l.classif_operacao ?? '';
  const operacao = (l.operacao_desc ?? '').toUpperCase();
  if (fiscal === 'VENDA') {
    if (operacao.includes('ASSIST')) return 'ASSISTÊNCIA';
    if (operacao.includes('S/FIN')) return 'VENDA SEM FINANCEIRO';
  }
  // Nas notas de saída a única devolução (x202) é a de COMPRA, ao fornecedor. Só "devolução"
  // lê-se como cliente ou representante devolvendo.
  if (fiscal === 'DEVOLUÇÃO') return 'DEVOLUÇÃO DE COMPRA';
  return fiscal;
}

/**
 * Bloco 50%: a outra parte de uma venda dividida em duas notas, com as MESMAS peças e sem
 * mexer no estoque. O valor soma; as unidades já contam na nota que ele completa. Conferido
 * em 23/12/2026: as 131 notas dessas do semestre têm par, e somá-las inflava a venda em
 * 3.711 unidades.
 */
export const ehBloco50 = (l: Pick<PedidoErp, 'operacao_desc'>) =>
  (l.operacao_desc ?? '').toUpperCase().includes('BLOCO 50');

/**
 * Nota de outro vendedor que a consulta traz porque o cliente é da carteira do consultado, ou
 * porque ele mesmo a recebeu. Caso real: NF 16506, bonificação do Amarildo entregue ao
 * Orlando, aparecia e somava para o Orlando (23/12/2026).
 */
export const ehDeOutro = (l: Pick<PedidoErp, 'do_vendedor'>) => l.do_vendedor === false;

/** Unidades que entram em TOTAL. A linha e a nota continuam mostrando o que está escrito nelas. */
export const unidadesQueContam = (l: PedidoErp) => (ehBloco50(l) ? 0 : Number(l.quantidade) || 0);
