import { useQuery } from '@tanstack/react-query';
import {
  chamarErp,
  esperaEntreTentativas,
  repetirSeTransitorio,
  type ErroErp,
  type RespostaErp,
} from '@/lib/erpTransport';

export interface VendedorErp {
  codigo: number;
  nome: string;
  /** 'A' ativo, 'I' inativo — situação do cadastro no Ciclone. */
  situacao: string;
}

/**
 * Linha de pedido/nota vinda do Ciclone. O gateway devolve 45 colunas; aqui estão
 * tipadas as que a tela usa. As demais chegam no objeto e são ignoradas.
 */
export interface PedidoErp {
  empresa: number;
  numero_pedido: number | null;
  numero_nota: number | null;
  serie_nota: string | null;
  /** ISO-8601. Data do movimento da nota (ou da emissão, conforme `base_data`). */
  nota_movimento: string | null;
  /** ISO-8601. Emissão do PEDIDO — pode cair em mês diferente da nota. */
  pedido_emissao: string | null;
  cliente_nome: string | null;
  cliente_estado: string | null;
  vendedor_nome: string | null;
  resp_cliente_nome: string | null;
  produto_cod: number | null;
  codigo_auxiliar: string | null;
  produto_desc: string | null;
  marca: string | null;
  cor_cod: string | number | null;
  tamanho_cod: string | number | null;
  quantidade: number;
  preco_atacado: number;
  valor_liquido: number;
  cfop: string | number | null;
  cfop_desc: string | null;
  operacao_cod: number | null;
  operacao_desc: string | null;
  tipo_pedido_cod: number | null;
  tipo_pedido_desc: string | null;
  /** Nome de quem digitou o pedido no ERP. Vazio quando a nota não veio de pedido. */
  criou_pedido: string | null;
  /** 'VENDA' | 'REMESSA' | 'RETORNO DE REMESSA' (nota de entrada) | outros — vem do CFOP. */
  classif_operacao: string | null;
  classif_pedido: string | null;
  situacao_nota: string | null;
  /**
   * Código de uma letra da situação da nota — `'C'` é cancelada.
   *
   * É por ele que se filtra, nunca pelo `situacao_nota`: aquele é o rótulo legível
   * ("Cancelada") e existe para ser lido, não comparado. A própria `regras.py` usa o
   * código ao decidir que nota cancelada não gera divergência.
   */
  nota_situacao_cod: string | null;
  situacao_produto: string | null;
  /** `'A'`/`'I'` do CADASTRO do produto; vazio quando o produto não tem par no cadastro. */
  produto_situacao_cod: string | null;
  /** Texto do sinal de auditoria (S1/S2) quando há; vazio quando não há. */
  divergencia: string | null;
  papel_vendedor: string | null;
  /**
   * A linha é do vendedor consultado? Remessa é de quem recebe; o resto é de quem é o
   * vendedor da nota (a regra da mala). `null` sem vendedor na consulta; ausente no gateway
   * anterior a 23/12/2026. Só `false` separa: nunca testar por "falso ou vazio".
   */
  do_vendedor?: boolean | null;
  /** Texto livre digitado por gente — por isso tem escopo de busca separado. */
  obs_pedido: string | null;
}

export interface ParametrosPedidos {
  de: string;
  ate: string;
  vendedores?: number[];
  /** Empresas (filiais). Omitido = as duas, pelo padrão do gateway. */
  empresas?: number[];
  base_data?: 'movimento' | 'emissao';
}

/**
 * Escolha de empresa nas telas. `ambas` vira `undefined` na chamada, deixando o
 * padrão do gateway (`EMPRESAS_PADRAO`) valer — se ele mudar um dia, as telas
 * acompanham sem edição.
 */
export type EscolhaEmpresa = 'ambas' | '1' | '2';

export function empresasDaEscolha(e: EscolhaEmpresa): number[] | undefined {
  return e === 'ambas' ? undefined : [Number(e)];
}

/**
 * Vendas e remessas somadas por produto, no intervalo entre dois inventários.
 * `key` é o código auxiliar já normalizado pelo gateway — é por ele que se casa
 * com o inventário, nunca pelo `codigo_auxiliar` cru.
 */
export interface MovimentoErp {
  key: string;
  codigo_auxiliar: string;
  nome: string;
  remessa: number;
  venda: number;
  /**
   * Voltou da mala para o depósito, com a nota mexendo nos dois saldos. Opcional porque o
   * gateway anterior a 2026-12-10 não o devolve.
   */
  retorno?: number;
  /** Só na ficha da mala, com "Descontar bonificações" marcado (`lib/partidaAcerto`). */
  bonificacao?: number;
}

export interface ParametrosMovimentos {
  /** Código do vendedor no Ciclone. Só um — a reconciliação é por vendedor. */
  vendedor: number;
  de: string;
  ate: string;
  /** Empresas (filiais). Omitido = as duas, pelo padrão do gateway. */
  empresas?: number[];
  /** Tipos de pedido que saem da mala. Omitido = padrão de `movimentos.py`. */
  tipos_venda?: number[];
  /** Tipos de pedido que entram na mala. Omitido = padrão de `movimentos.py`. */
  tipos_remessa?: number[];
  /** Operações fiscais consideradas. Omitido = todas. */
  operacoes?: number[];
  /**
   * Qual data delimita o período: a do movimento da nota (padrão, igual ao
   * `comparativo.py`) ou a de emissão do pedido. Muda quais notas entram na
   * janela quando pedido e nota caem em meses diferentes.
   */
  base_data?: 'movimento' | 'emissao';
  /**
   * Soma à venda também a feita POR OUTRO a cliente da carteira do representante.
   * Desligado = só o vendedor da nota, a regra da mala.
   */
  venda_carteira?: boolean;
}

export interface ItemCodigo {
  codigo: number;
  descricao: string;
}

/** Vocabulário e padrões das regras de conciliação, vindos do Ciclone. */
export interface RegrasErp {
  tipos_pedido: ItemCodigo[];
  operacoes: ItemCodigo[];
  padroes: {
    tipos_remessa: number[];
    tipos_venda: number[];
    /** Vêm DESMARCADAS: não movimentam estoque físico. */
    operacoes_sem_movimento_estoque: number[];
  };
}

/**
 * O transporte (chamada, leitura do corpo de erro, política de repetição) mora em
 * `lib/erpTransport.ts` desde que o Panorama passou a usar o mesmo caminho. Os
 * re-exports abaixo existem para as telas que já importavam daqui — o ponto de
 * entrada delas não muda por causa de uma reorganização interna.
 */
export { ErroErp, TENTATIVAS_ERP } from '@/lib/erpTransport';

/**
 * Tipos de pedido, operações fiscais e os padrões de conciliação.
 *
 * Muda praticamente nunca (é cadastro do ERP) e é preciso para montar os
 * checkboxes das regras, então vale um `staleTime` longo.
 */
export function useErpRegrasQuery(habilitado = true) {
  return useQuery<RegrasErp, ErroErp>({
    queryKey: ['erp', 'regras'],
    queryFn: () => chamarErp<RegrasErp>('regras'),
    enabled: habilitado,
    staleTime: 60 * 60 * 1000,
    retry: repetirSeTransitorio,
    retryDelay: esperaEntreTentativas,
  });
}

/** Vendedores cadastrados no Ciclone — alimenta o seletor da consulta. */
export function useErpVendedoresQuery(habilitado = true) {
  return useQuery<VendedorErp[], ErroErp>({
    queryKey: ['erp', 'vendedores'],
    queryFn: async () => {
      const r = await chamarErp<RespostaErp<VendedorErp>>('vendedores');
      return r.dados;
    },
    enabled: habilitado,
    // A lista muda raramente e cada consulta atravessa VPN + túnel; não vale
    // repetir a cada foco de janela.
    staleTime: 30 * 60 * 1000,
    retry: repetirSeTransitorio,
    retryDelay: esperaEntreTentativas,
  });
}

/**
 * Pedidos e notas do período. `parametros` nulo mantém a consulta parada — é assim
 * que a tela só vai ao ERP quando o usuário pede, em vez de a cada tecla nos filtros.
 */
export function useErpPedidosQuery(parametros: ParametrosPedidos | null) {
  return useQuery<PedidoErp[], ErroErp>({
    queryKey: ['erp', 'pedidos', parametros],
    queryFn: async () => {
      const r = await chamarErp<RespostaErp<PedidoErp>>('pedidos', {
        ...parametros,
        base_data: parametros?.base_data ?? 'movimento',
      });
      return r.dados;
    },
    enabled: parametros !== null,
    staleTime: 5 * 60 * 1000,
    retry: repetirSeTransitorio,
    retryDelay: esperaEntreTentativas,
  });
}

/**
 * Movimentos do vendedor entre duas datas, para a reconciliação de inventários.
 *
 * Devolve o fato do ERP e nada mais: a conta
 * `esperado = qtd_A + remessa − venda` é feita na tela, junto dos inventários,
 * para existir uma cópia só da fórmula.
 */
export function useErpMovimentosQuery(parametros: ParametrosMovimentos | null) {
  return useQuery<MovimentoErp[], ErroErp>(opcoesMovimentos(parametros));
}

/**
 * As opções da consulta, fora do hook, para a Central do estoque pedir a venda de várias
 * malas com `useQueries` usando a MESMA chave. Assim, abrir a Reposição de uma mala logo
 * depois reaproveita a venda já trazida em vez de ir de novo ao ERP.
 */
export function opcoesMovimentos(parametros: ParametrosMovimentos | null) {
  return {
    queryKey: ['erp', 'movimentos', parametros] as const,
    queryFn: async () => {
      const r = await chamarErp<RespostaErp<MovimentoErp>>('movimentos', {
        ...parametros,
      });
      return r.dados;
    },
    enabled: parametros !== null,
    staleTime: 5 * 60 * 1000,
    retry: repetirSeTransitorio,
    retryDelay: esperaEntreTentativas,
  };
}

/** Uma peça numa nota: o detalhe de cada número do `MovimentoErp`. */
export interface NotaDoMovimento {
  /** A mesma chave do `MovimentoErp`. */
  key: string;
  tipo: 'remessa' | 'venda' | 'retorno' | 'bonificacao';
  /** O número da nota se repete entre as lojas. */
  loja: number;
  nota: string;
  data: string;
  quantidade: number;
  /**
   * Pedido e cliente da nota (15/12/2026). Opcionais: o gateway antigo não os manda, e o
   * retorno (nota de entrada, sem pedido) vem com os dois nulos.
   */
  pedido?: number | null;
  cliente?: string | null;
  /** O cabeçalho do espelho da nota. Nulos no retorno, que vem de outra consulta. */
  cliente_uf?: string | null;
  serie?: string | null;
  operacao?: string | null;
  cfop?: string | null;
  vendedor?: string | null;
  tipo_pedido?: string | null;
  /** Valor líquido do item NA NOTA (`vdnfp_valorliquidoreal`), não o preço de hoje. */
  valor?: number | null;
  /** Nome do outro vendedor cuja venda foi somada a esta mala (`lib/vendasDeOutro`). */
  deOutro?: string;
}

/** Consulta à parte porque só a página da mala mostra o número da nota. */
export function useErpNotasQuery(parametros: ParametrosMovimentos | null) {
  return useQuery<NotaDoMovimento[], ErroErp>({
    queryKey: ['erp', 'movimentos-notas', parametros],
    queryFn: async () => {
      const r = await chamarErp<RespostaErp<NotaDoMovimento>>('movimentos-notas', {
        ...parametros,
      });
      return r.dados;
    },
    enabled: parametros !== null,
    staleTime: 5 * 60 * 1000,
    retry: repetirSeTransitorio,
    retryDelay: esperaEntreTentativas,
  });
}

/**
 * Um item de pedido de mala ainda SEM nota no Ciclone (`/pedidos/abertos`).
 *
 * É o que a conta da mala não enxerga: ela só lê nota. Se o pedido entra na conferência é
 * escolha do gerente, por pedido (`usePedidosConsideradosQuery`).
 */
export interface ItemPedidoAberto {
  empresa: number;
  pedido: number;
  tipo: 'remessa' | 'venda';
  tipo_pedido_cod: number;
  tipo_pedido_desc: string;
  /** ISO-8601. O pedido não tem data de movimento: não movimentou nada ainda. */
  emissao: string;
  operacao_cod: number | null;
  cliente_cod: number | null;
  cliente_nome: string;
  /** Remessa: o destinatário; venda: o responsável pelo cliente. */
  representante_cod: number | null;
  representante_nome: string;
  criou_pedido: string;
  obs_pedido: string;
  /** A mesma chave normalizada do `MovimentoErp`. */
  key: string;
  codigo_auxiliar: string;
  nome: string;
  marca: string;
  quantidade: number;
  valor: number;
  /** A separação do pedido foi conferida no Ciclone: a peça saiu da prateleira. Gateway novo. */
  conferido?: boolean;
  /**
   * A mesma peça (produto + cor) já faturada DEPOIS da emissão, para o mesmo cliente, em
   * outra nota (Fábio, 22/12/2026). Se o pedido conta na mala, essa parte contaria duas vezes.
   */
  faturado_depois?: number;
  /** Números dessas notas, separados por vírgula. */
  notas_depois?: string;
}

/** Quanto do item do pedido ainda não virou nota: o que pode contar sem baixar duas vezes. */
export const semNotaAinda = (i: ItemPedidoAberto) =>
  Math.max(0, i.quantidade - (i.faturado_depois ?? 0));

export interface ParametrosPedidosAbertos {
  /** Emissão do pedido. */
  de: string;
  ate: string;
  vendedores?: number[];
  empresas?: number[];
  tipos_venda?: number[];
  tipos_remessa?: number[];
}

export function useErpPedidosAbertosQuery(parametros: ParametrosPedidosAbertos | null) {
  return useQuery<ItemPedidoAberto[], ErroErp>({
    queryKey: ['erp', 'pedidos-abertos', parametros],
    queryFn: async () => {
      const r = await chamarErp<RespostaErp<ItemPedidoAberto>>('pedidos-abertos', {
        ...parametros,
      });
      return r.dados;
    },
    enabled: parametros !== null,
    staleTime: 5 * 60 * 1000,
    retry: repetirSeTransitorio,
    retryDelay: esperaEntreTentativas,
  });
}

/** Os começos do representante: 1ª remessa recebida e 1ª venda feita (ISO, ou null). */
export interface PrimeirosMovimentos {
  remessa: string | null;
  venda: string | null;
  /** A 1ª venda contando também a de outros a clientes da carteira dele. */
  vendaCarteira: string | null;
  /** O último acerto de estoque; `null` para quem nunca teve (ou gateway antigo). */
  acerto: UltimoAcerto | null;
}

/** O dia do último acerto de estoque e o saldo da mala no Ciclone no fim dele. */
export interface UltimoAcerto {
  data: string;
  saldo: SaldoNoAcerto[];
}

export interface SaldoNoAcerto {
  /** A mesma chave do `MovimentoErp`. */
  key: string;
  codigo_auxiliar: string;
  nome: string;
  /** Pode ser negativa: é o que o Ciclone tinha. */
  quantidade: number;
}

/** A 1ª remessa e a 1ª venda faturadas do representante: os "desde" da conferência. */
export function useErpPrimeiraRemessaQuery(vendedor: number | null) {
  return useQuery<PrimeirosMovimentos, ErroErp>(opcoesPrimeirosMovimentos(vendedor));
}

/** Fora do hook para a Visão geral pedir os começos de várias malas com `useQueries`. */
export function opcoesPrimeirosMovimentos(vendedor: number | null) {
  return {
    // Chave nova: a antiga guardava só a data da remessa, com `staleTime: Infinity`.
    queryKey: ['erp', 'primeiros-movimentos', vendedor] as const,
    queryFn: async (): Promise<PrimeirosMovimentos> => {
      const r = await chamarErp<{
        data: string | null;
        venda?: string | null;
        venda_carteira?: string | null;
        acerto?: UltimoAcerto | null;
      }>('primeira-remessa', { vendedor });
      return {
        remessa: r.data,
        venda: r.venda ?? null,
        vendaCarteira: r.venda_carteira ?? null,
        acerto: r.acerto ?? null,
      };
    },
    enabled: vendedor !== null && Number.isFinite(vendedor),
    // Os começos não mudam: uma consulta por sessão basta.
    staleTime: Infinity,
    retry: repetirSeTransitorio,
    retryDelay: esperaEntreTentativas,
  };
}
