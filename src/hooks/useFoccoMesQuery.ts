import { useQuery } from '@tanstack/react-query';
import {
  chamarErp,
  ErroErp,
  esperaEntreTentativas,
  repetirSeTransitorio,
} from '@/lib/erpTransport';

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

/** Onde a peça está: depósito de cada empresa e as malas das duas juntas. */
export type LugarFocco = 'focco01' | 'focco02' | 'malas';

/** Uma marca (coleção no Ciclone) no mês: saldo por lugar no início e no fim, e o motivo. */
export interface MarcaMesFocco {
  marca: string;
  inicio: Partial<Record<LugarFocco, number>>;
  fim: Partial<Record<LugarFocco, number>>;
  entradas: MotivoEstoque[];
  saidas: MotivoEstoque[];
}

export interface MesFocco {
  /** Primeiro dia do mês, AAAA-MM-DD. */
  mes: string;
  faturado: number;
  /** Dinheiro que entrou no mês (baixas de título em dinheiro, PIX, boleto…). */
  recebido: number;
  /** O recebido por representante do título (código → R$). */
  recebido_vendedores: Record<string, number>;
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
  /** A mesma conta por marca. Ausente em resposta de gateway antigo. */
  marcas?: MarcaMesFocco[];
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

/**
 * Uma nota de venda, em tupla porque são centenas por mês. Peças e custo vêm zerados no
 * bloco 50%: ele repete as peças da nota que completa (ver `erp-gateway/focco_mes.py`).
 */
export type NotaFocco = [
  id: string,
  numero: string,
  data: string,
  cliente: string,
  vendedor: number,
  nomeVendedor: string,
  forma: FormaFaturamento,
  cancelada: boolean,
  financeiro: boolean,
  valor: number,
  valorCore: number,
  pecas: number,
  pecasCore: number,
  custo: number,
];

/** Um título recebido. `dinheiro` falso = renegociação, desconto, perda, taxa… */
export type RecebidoFocco = [
  data: string,
  titulo: string,
  cliente: string,
  vendedor: number | null,
  nomeVendedor: string,
  forma: string,
  dinheiro: boolean,
  valor: number,
];

export interface PeriodoFocco {
  de: string;
  ate: string;
  notas: NotaFocco[];
  recebidos: RecebidoFocco[];
}

export function useFoccoPeriodoQuery(de: string, ate: string) {
  return useQuery<PeriodoFocco, ErroErp>({
    queryKey: ['erp', 'focco', 'periodo', de, ate],
    queryFn: () => chamarErp<PeriodoFocco>('focco-periodo', { de, ate }),
    staleTime: 10 * 60 * 1000,
    retry: repetirSeTransitorio,
    retryDelay: esperaEntreTentativas,
    // Trocar de período mantém o anterior na tela até o novo chegar, em vez de piscar.
    placeholderData: (anterior) => anterior,
  });
}
