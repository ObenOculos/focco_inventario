import { useQuery } from '@tanstack/react-query';
import {
  chamarErp,
  esperaEntreTentativas,
  repetirSeTransitorio,
  type ErroErp,
} from '@/lib/erpTransport';

/** Estoque das Óticas, das exportações do SSótica que o gateway lê (`oticas.py`). */

export interface LojaOtica {
  codigo: string;
  nome: string;
  /** Quando a exportação desta loja foi tirada. */
  foto: string;
  unidades: number;
  custo: number;
  sem_custo: number;
  negativas: number;
  tem_venda_recente: boolean;
}

export interface SaldoNaLoja {
  saldo: number;
  /** Desde o começo do cadastro: diz se a loja gira o produto, não quanto repor. */
  vendeu: number;
  /** No período de `periodo_venda`; zero e sem sentido quando ele é nulo. */
  venda: number;
  /** R$ a custo do saldo positivo nesta loja. Ausente em gateway anterior a 21/12/2026. */
  custo?: number;
  /** Soma dos cadastros com saldo negativo nesta loja (≤ 0), já dentro de `saldo`. Idem. */
  negativo?: number;
}

export interface ProdutoOtica {
  codigo: string;
  nome: string;
  grupo: string;
  marca: string;
  unidades: number;
  custo: number;
  lojas: Record<string, SaldoNaLoja>;
}

export interface SaldoAConferir {
  loja: string;
  produto: string;
  motivo: 'saldo' | 'custo' | 'negativo';
  saldo: number;
  vendeu: number;
  comprou: number;
  custo: number;
  /** Só em `saldo`: meses (AAAA-MM) em que o produto entrou ou saiu às centenas de uma vez —
   * quando o erro foi digitado. Vazio se foi antes do histórico mensal (12 meses). */
  lancamentos?: { mes: string; entrou: number; saiu: number }[];
}

export interface EstoqueOticas {
  foto: string;
  unidades: number;
  custo: number;
  sem_custo: number;
  grupos: { grupo: string; unidades: number; custo: number }[];
  lojas: LojaOtica[];
  periodo_venda: { de: string; ate: string } | null;
  produtos: ProdutoOtica[];
  a_conferir: SaldoAConferir[];
  /**
   * Venda por mês e loja, das bases BD_VENDA do DRE (`oticas_vendas.py`). `null` quando a
   * pasta da rede não respondeu; ausente em gateway antigo.
   */
  vendas?: VendasOticas | null;
  /**
   * Mês (AAAA-MM) da última venda de cada produto, por loja: `{ codigo da loja: { codigo do
   * produto: mês } }`. Vem da exportação mensal; antes de `ultima_venda_desde` não se sabe.
   * Ausente em gateway anterior a 22/12/2026.
   */
  ultima_venda?: Record<string, Record<string, string>>;
  ultima_venda_desde?: string | null;
}

export interface VendaLojaMes {
  valor: number;
  /** Quantas vendas (atendimentos), não quantas peças. */
  vendas: number;
  /** R$ por grupo de forma de pagamento: "Boleto / crediário", "Cartão"… */
  formas: Record<string, number>;
}

export interface VendasOticas {
  atualizado: string | null;
  /** Arquivos que não deu para ler (os de 2025, por enquanto). */
  falhou: string[];
  meses: { mes: string; lojas: Record<string, VendaLojaMes> }[];
}

export function useOticasEstoqueQuery() {
  return useQuery<EstoqueOticas, ErroErp>({
    queryKey: ['erp', 'oticas', 'estoque'],
    queryFn: () => chamarErp<EstoqueOticas>('oticas-estoque'),
    staleTime: 10 * 60 * 1000,
    retry: repetirSeTransitorio,
    retryDelay: esperaEntreTentativas,
  });
}

/** Fluxo de um recorte das Óticas num mês, em unidades e R$ a custo de hoje. */
export interface FluxoOticas {
  entrou: number;
  saiu: number;
  custo_entrou: number;
  custo_saiu: number;
}

export interface LojaMovimentoOticas extends FluxoOticas {
  /** Nome da loja ("Crateús"), não o código. */
  loja: string;
  ate: string | null;
  grupos: ({ grupo: string } & FluxoOticas)[];
  marcas: ({ marca: string } & FluxoOticas)[];
  sem_custo: number;
  fora_da_soma: { produto: string; entrou: number; saiu: number }[];
}

export interface MovimentoOticas {
  meses: ({
    mes: string;
    parcial: boolean;
    ate: string | null;
    lojas: LojaMovimentoOticas[];
  } & FluxoOticas)[];
  lojas: string[];
}

/** Entrou (compra) e saiu (venda) de cada ótica, mês a mês (`oticas_movimento.py`). */
export function useOticasMovimentoQuery(ligado = true) {
  return useQuery<MovimentoOticas, ErroErp>({
    queryKey: ['erp', 'oticas', 'movimento'],
    queryFn: () => chamarErp<MovimentoOticas>('oticas-movimento'),
    enabled: ligado,
    staleTime: 10 * 60 * 1000,
    retry: repetirSeTransitorio,
    retryDelay: esperaEntreTentativas,
  });
}
