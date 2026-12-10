import { useQuery } from '@tanstack/react-query';
import { chamarErp, ErroErp, esperaEntreTentativas, repetirSeTransitorio } from '@/lib/erpTransport';

/**
 * Estoque da Power, das planilhas do Microbit (ver `erp-gateway/power.py`).
 *
 * Usa o mesmo transporte do Ciclone porque o caminho é o mesmo — Edge Function
 * (exige gerente) → gateway na máquina do escritório —, mas a fonte não é banco:
 * é o Excel mais recente que o robô salvou. Por isso o 404 tem sentido próprio:
 * "ainda não há planilha", que a tela mostra diferente de "fora do ar".
 */

export interface GrupoPower {
  grupo: string;
  unidades: number;
  custo: number;
  unidades_sem_custo: number;
  graus_negativos: number;
  /** Soma dos saldos negativos — número menor que zero. */
  unidades_negativas: number;
}

/**
 * Um grau, em tupla porque são milhares: código, a, b, olho, saldo, vendeu em 30 dias,
 * vendeu no ano, alvo, repor (lentes, já fechando pares). `a` e `b` são esférico e cilíndrico na visão simples, base e adição
 * na multifocal e na bifocal; no bloco só existe `a`, a base.
 */
export type GrauPower = [
  codigo: string,
  a: number,
  b: number | null,
  olho: 'D' | 'E' | null,
  saldo: number,
  vendeu30: number,
  vendeuAno: number,
  alvo: number,
  repor: number,
];

/** Uma linha de lente (ex.: "1.56 FOTO AR"), com todos os graus que têm saldo ou venda. */
export interface LinhaLente {
  codigo: string;
  nome: string;
  grupo: string;
  bloco: boolean;
  /** null = o nome no Microbit não diz. */
  material: string | null;
  tratamento: string | null;
  unidades: number;
  vendeu30: number;
  vendeu_ano: number;
  /** Graus com saldo negativo, vendendo ou não. */
  negativos: number;
  /** Graus que venderam em 30 dias e estão sem saldo. */
  zerados: number;
  /** Graus que venderam e têm menos que o alvo. */
  acabando: number;
  /** Lentes a repor somando os graus; sempre par. */
  repor: number;
  graus: GrauPower[];
}

export interface MesPower {
  /** AAAA-MM */
  mes: string;
  /** null = o relatório do mês não foi tirado; 0 = tirado e vazio. */
  compradas: number | null;
  vendidas: number | null;
}

export interface EstoquePower {
  arquivo: string;
  /** Quando o Microbit gerou a planilha (AAAA-MM-DDTHH:MM). */
  gerado_em: string | null;
  /** Só saldos positivos; os negativos vêm à parte, nunca descontados daqui. */
  unidades: number;
  custo: number;
  unidades_sem_custo: number;
  graus_negativos: number;
  unidades_negativas: number;
  grupos: GrupoPower[];
  /** Só lente: serviço (montagem, surfaçagem) e acerto de inventário ficam fora. */
  meses: MesPower[];
  venda: {
    de: string;
    ate: string;
    /** false = falta o relatório de um dos meses da janela; a venda sai menor que a real. */
    completa: boolean;
    dias_de_estoque: number;
    dias_para_chegar: number;
    graus_ilegiveis: number;
    lentes: LinhaLente[];
  };
}

export interface MovimentoGrau {
  registro: number;
  data: string;
  movimento: string;
  documento: string;
  /** Positivo entra, negativo sai. */
  quantidade: number;
  /** Saldo depois deste movimento. */
  saldo: number;
}

export interface ExtratoGrau {
  codigo: string;
  descricao: string;
  saldo_atual: number;
  saldo_inicial: number;
  /** Primeiro mês coberto pelos relatórios (AAAA-MM). */
  desde: string | null;
  movimentos: MovimentoGrau[];
}

const OPCOES = {
  // A planilha muda no máximo uma vez por dia (quando o robô roda); 10 min como o
  // resto do ERP é folga, não risco de número velho.
  staleTime: 10 * 60 * 1000,
  retry: repetirSeTransitorio,
  retryDelay: esperaEntreTentativas,
};

export function usePowerEstoqueQuery() {
  return useQuery<EstoquePower, ErroErp>({
    queryKey: ['erp', 'power', 'estoque'],
    queryFn: () => chamarErp<EstoquePower>('power-estoque'),
    ...OPCOES,
  });
}

export function usePowerExtratoQuery(codigo: string | null) {
  return useQuery<ExtratoGrau, ErroErp>({
    queryKey: ['erp', 'power', 'grau', codigo],
    queryFn: () => chamarErp<ExtratoGrau>('power-grau', { codigo }),
    enabled: codigo !== null,
    ...OPCOES,
  });
}
