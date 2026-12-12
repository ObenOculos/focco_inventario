import { useQuery } from '@tanstack/react-query';
import { chamarErp, ErroErp, esperaEntreTentativas, repetirSeTransitorio } from '@/lib/erpTransport';

/** O mês da Focco: faturamento e entradas/saídas do estoque (ver `erp-gateway/focco_mes.py`). */

/**
 * Como a venda foi faturada, pela operação do Ciclone.
 * `bloco50` é a outra parte de uma nota fiscal (mesmas peças, sem baixar estoque);
 * `sem_financeiro` não entra no faturado, como na planilha do Fábio.
 */
export type FormaFaturamento = 'nota' | 'bloco50' | 'bloco' | 'sem_financeiro';

export interface VendedorFaturado {
  codigo: number;
  nome: string;
  total: number;
  core: number;
  pecas_core: number;
}

export interface MotivoEstoque {
  motivo: string;
  pecas: number;
  /** Acerto de inventário: nenhuma nota fiscal por trás do movimento. */
  sem_nota: boolean;
}

export interface MesFocco {
  /** Primeiro dia do mês, AAAA-MM-DD. */
  mes: string;
  faturado: number;
  formas: Partial<Record<FormaFaturamento, { valor: number; notas: number }>>;
  canceladas: { valor: number; notas: number };
  assistencia: { valor: number; pecas: number };
  vendedores: VendedorFaturado[];
  /** Óculos faturados, contando uma vez a venda dividida em nota + bloco 50%. */
  pecas_faturadas: number;
  /** Óculos faturados numa operação que não baixa estoque. */
  pecas_sem_baixa: number;
  /** Óculos que saíram do estoque por venda, pelo kardex. */
  pecas_saiu_venda: number;
  saldo_inicial: number;
  saldo_final: number;
  entradas: MotivoEstoque[];
  saidas: MotivoEstoque[];
  remessa: number;
  retorno: number;
  notas_canceladas_estoque: number;
}

export interface FoccoMes {
  de: string;
  ate: string;
  saldo_hoje: number;
  meses: MesFocco[];
}

export function useFoccoMesQuery(meses = 12) {
  return useQuery<FoccoMes, ErroErp>({
    queryKey: ['erp', 'focco', 'mes', meses],
    queryFn: () => chamarErp<FoccoMes>('focco-mes', { meses }),
    staleTime: 10 * 60 * 1000,
    retry: repetirSeTransitorio,
    retryDelay: esperaEntreTentativas,
  });
}
