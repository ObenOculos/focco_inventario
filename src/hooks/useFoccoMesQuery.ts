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
/** Na lista de notas do período a assistência também vem, marcada, para ficar fora da venda. */
export type FormaNota = FormaFaturamento | 'assistencia';

export interface VendedorFaturado {
  codigo: number;
  nome: string;
  total: number;
  core: number;
  pecas_core: number;
  /** Óculos vendidos (o bloco 50% não repete as peças da nota). */
  pecas?: number;
}

/** O que foi para a mala de um cadastro no mês, e voltou dela, pelo kardex. */
export interface MalaMesFocco {
  codigo: number;
  remessa: number;
  retorno: number;
  /** Movimento que só mexeu na mala, com sinal (os "retornos" de agosto que a aumentaram). */
  ajuste: number;
}

export interface MotivoEstoque {
  motivo: string;
  pecas: number;
  /** Acerto de inventário: nenhuma nota fiscal por trás do movimento. */
  sem_nota: boolean;
  /** Em R$, a custo de depósito. Ausente em resposta de gateway antigo. */
  valor?: number;
  /** Em R$, a preço de tabela do cadastro. */
  venda?: number;
}

/** Onde a peça está: depósito de cada empresa e as malas das duas juntas. */
export type LugarFocco = 'focco01' | 'focco02' | 'malas';

/** Uma marca (coleção no Ciclone) no mês: saldo por lugar no início e no fim, e o motivo. */
/** Uma faixa de idade × marca. `ano` é "2024"… ou "sem_compra" (entrou sem nota de compra). */
export interface IdadeFocco {
  ano: string;
  marca: string;
  /** Peças = códigos auxiliares (referência + cor), cada uma num ano só. */
  pecas: number;
  /** Unidades = quantidade. */
  unidades: number;
  /** R$ das unidades pelo custo do cadastro e pelo preço de tabela. */
  custo: number;
  venda: number;
  /** Unidades compradas naquele ano, inclusive as que já saíram. Ausente em gateway antigo. */
  comprado?: number;
}

/** O saldo de hoje de uma marca. `sem_cor` = linhas de grade sem cor (código geral). */
export interface SaldoHojeMarca {
  marca: string;
  sem_cor: boolean;
  /** Peças = códigos auxiliares (referência + cor) com saldo; 0 na linha sem cor. */
  pecas: number;
  /** Unidades: o positivo e o negativo de cada linha de grade à parte, e o líquido. */
  positivo: number;
  negativo: number;
  liquido: number;
  /** R$ do líquido, pelo custo e pelo preço de tabela do cadastro. */
  custo: number;
  venda: number;
}

export interface MarcaMesFocco {
  marca: string;
  inicio: Partial<Record<LugarFocco, number>>;
  fim: Partial<Record<LugarFocco, number>>;
  /** Os mesmos saldos em R$, a custo de depósito. */
  inicio_valor?: Partial<Record<LugarFocco, number>>;
  fim_valor?: Partial<Record<LugarFocco, number>>;
  /** Os mesmos saldos a preço de tabela do cadastro. */
  inicio_venda?: Partial<Record<LugarFocco, number>>;
  fim_venda?: Partial<Record<LugarFocco, number>>;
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
  malas?: MalaMesFocco[];
  /**
   * Entrou e saiu por marca × lugar × motivo (Fábio, 22/12/2026: "por unidade e mala").
   * Aqui a remessa aparece dos DOIS lados (sai do depósito, entra na mala), para cada lugar
   * fechar sozinho; no total da empresa os dois lados se anulam. Ausente em gateway antigo.
   */
  fluxo?: FluxoFocco[];
}

/** marca, lugar, motivo, unidades que entraram, que saíram, R$ entrou, R$ saiu (a custo). */
export type FluxoFocco = [
  marca: string,
  lugar: string,
  motivo: string,
  entrou: number,
  saiu: number,
  valorEntrou: number,
  valorSaiu: number,
];

export interface FoccoMes {
  de: string;
  ate: string;
  saldo_hoje: number;
  /** Hoje, por marca: o líquido e quanto dele é saldo negativo (produto a produto). */
  hoje_marcas?: SaldoHojeMarca[];
  /** O estoque de hoje pelo ano em que a peça entrou (ver `idade` no gateway). */
  idade?: IdadeFocco[];
  /** Nome de cada cadastro que aparece em `malas` (código → nome). */
  nomes_malas?: Record<string, string>;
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
  forma: FormaNota,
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

/**
 * Um item de nota de venda, por referência + cor (ponto 5 do Fábio, 22/12/2026). A nota vem
 * pelo `id` da `NotaFocco`; data, vendedor e cliente estão lá. No bloco 50% unidades e custo
 * vêm zerados, pela mesma regra das peças da nota.
 */
export type ItemVendaFocco = [
  nota: string,
  referencia: string,
  cor: string,
  nome: string,
  marca: string,
  tipo: string,
  unidades: number,
  valor: number,
  custo: number,
];

export interface PeriodoFocco {
  de: string;
  ate: string;
  notas: NotaFocco[];
  /** Ausente quando o gateway ainda é o anterior a 22/12/2026. */
  itens?: ItemVendaFocco[];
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
