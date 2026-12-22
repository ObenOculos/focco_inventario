import { useQuery } from '@tanstack/react-query';
import {
  chamarErp,
  ErroErp,
  esperaEntreTentativas,
  repetirSeTransitorio,
} from '@/lib/erpTransport';

/** Óculos da Focco por referência e cor, e o extrato de cada uma (ver `erp-gateway/focco.py`). */

/** Uma cor, em tupla porque são milhares. `malas` soma as duas lojas. */
export type CorFocco = [
  cor: string,
  tamanho: string,
  loja1: number,
  loja2: number,
  malas: number,
  vendeu30: number,
];

export interface PecaFocco {
  codigo: string;
  descricao: string;
  marca: string;
  tipo: string;
  vendeu30: number;
  cores: CorFocco[];
  /** Em quantas malas a referência está. */
  malas: number;
  /** Dia do cadastro (o mais antigo entre as empresas). Ausente em gateway antigo. */
  cadastro?: string | null;
  /**
   * Última venda de cada cor por vendedor da nota: [cor, vendedor, 'AAAA-MM-DD']. A venda do
   * representante baixa do depósito no Ciclone; "vendeu nesta mala" = ele é o vendedor da nota.
   * Vendedor 0 = nota sem vendedor. Ausente em gateway antigo.
   */
  vendas?: [cor: string, vendedor: number, dia: string][];
}

export interface MovimentoFocco {
  quando: string;
  motivo: string;
  pessoa: string;
  nota: string;
  cores: [cor: string, quantidade: number][];
  deposito: number;
  mala: number;
  /** Mercadoria de outros que passou pela casa: não muda o saldo do depósito nem o da mala. */
  de_terceiro: number;
  saldo_deposito: number;
  saldo_mala: number;
  /** A nota foi cancelada: aparece aqui e de novo na linha que a desfaz. */
  cancelada: boolean;
}

export interface ExtratoFocco extends PecaFocco {
  loja: number;
  de: string;
  deposito: number;
  nas_malas: number;
  inicial_deposito: number;
  inicial_mala: number;
  por_mala: { codigo: number; nome: string; quantidade: number }[];
  movimentos: MovimentoFocco[];
}

const OPCOES = {
  staleTime: 10 * 60 * 1000,
  retry: repetirSeTransitorio,
  retryDelay: esperaEntreTentativas,
};

export function useFoccoPecasQuery() {
  return useQuery<
    { dias_de_venda: number; pecas: PecaFocco[]; vendas_desde?: string | null },
    ErroErp
  >({
    queryKey: ['erp', 'focco', 'pecas'],
    queryFn: () => chamarErp('focco-pecas'),
    ...OPCOES,
  });
}

export function useFoccoExtratoQuery(produto: string, de: string, loja: number) {
  return useQuery<ExtratoFocco, ErroErp>({
    queryKey: ['erp', 'focco', 'extrato', produto, de, loja],
    queryFn: () => chamarErp<ExtratoFocco>('focco-extrato', { produto, de, loja }),
    enabled: produto !== '',
    ...OPCOES,
  });
}
