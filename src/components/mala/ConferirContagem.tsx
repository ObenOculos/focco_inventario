/**
 * Conferir a contagem — a resposta primeiro, a conta embaixo, as peças por último:
 *
 *   Resultado ("Faltam 16 · bateu 93%") com Aprovar/Devolver ao lado
 *   A conta (DRE da mala, por marca)
 *   Peças (abre no que falta; cada peça abre a conta e as notas dela numa janela)
 *
 * Versão simples pedida pelo gestor em 15/12/2026: a anterior tinha doze escolhas antes do
 * primeiro número, a mesma diferença em três lugares e duas leituras (sintético/analítico).
 * As premissas (desde, até, vendas, retorno, bonificação) ficam recolhidas em "Mudar a conta".
 *
 * A conta, em qualquer versão:
 *
 *   partida + Remessa − Venda − Retorno = o que DEVERIA ter, contra o que contou.
 *
 * A partida é a mala vazia (1ª venda ou 1ª remessa), o saldo do Ciclone no último acerto
 * de estoque (ver `lib/partidaAcerto`) ou uma contagem anterior. A
 * comparação "só contagem × contagem", sem notas, saiu em 15/12/2026 (pedido do Erick):
 * sem o que entrou e saiu, a diferença entre duas contagens não diz se falta alguma coisa.
 *
 * Existe porque essas perguntas viviam em telas diferentes (Comparar Inventários e
 * Conferência), cada uma com seus seletores e filtros, e o gerente acabava imprimindo o
 * Excel para cruzar à mão.
 *
 * Contagem esperando aprovação: a coluna "Contou" vira campo editável, e o gerente
 * corrige, salva e aprova sem sair. As correções ficam PENDENTES até "Salvar" — trocar de
 * contagem com algo não salvo é bloqueado, para não perder digitação em silêncio.
 *
 * SIMPLES DE PROPÓSITO. Nenhum ajuste de janela, regra ou empresa: valem os padrões que o
 * Comparativo já usa. A conta mora em `reconciliarLinhas` — a mesma do Comparar —, então
 * as duas telas não podem discordar.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import { toast } from 'sonner';
import {
  ArrowRight,
  Check,
  ChevronDown,
  CheckCircle2,
  Download,
  FileCode,
  FileText,
  Info,
  Loader2,
  Send,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { CabecalhoOrdenavel } from '@/components/CabecalhoOrdenavel';
import { alternarOrdem, type Ordenacao } from '@/lib/ordenacao';
import { CaixaDeMarcacao } from '@/components/CaixaDeMarcacao';
import { Pagination } from '@/components/Pagination';
import { TableSkeleton } from '@/components/skeletons/TableSkeleton';
import { StatusInventarioBadge, rotuloStatusInventario } from '@/components/StatusInventarioBadge';
import { DreDaMala, type Documento } from '@/components/mala/DreDaMala';
import { NOME_CICLONE, ROTULO_FLUXO } from '@/lib/fluxoMala';
import { PerguntaRepresentante } from '@/components/mala/PerguntaRepresentante';
import {
  janelaDepoisDaContagem,
  paramsDaConferencia,
  SEM_NOTAS_DEPOIS,
} from '@/hooks/usePerguntasDasMalas';
import {
  bonificacoesDaMala,
  comSaldoDoAcerto,
  notasDeBonificacao,
  paramsDasBonificacoes,
  somarBonificacoes,
} from '@/lib/partidaAcerto';
import { perguntasDaMala } from '@/lib/perguntasMala';
import { usePagination } from '@/hooks/usePagination';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  useComparacaoQuery,
  useFichasProdutosQuery,
  type FichaProduto,
  type InventarioOpcao,
  type LinhaComparacao,
  type LinhaExibida,
} from '@/hooks/useCompararInventariosQuery';
import {
  useErpMovimentosQuery,
  useErpNotasQuery,
  useErpPedidosAbertosQuery,
  useErpPrimeiraRemessaQuery,
  useErpRegrasQuery,
  useErpVendedoresQuery,
  type ItemPedidoAberto,
  type MovimentoErp,
  type NotaDoMovimento,
  type SaldoNoAcerto,
} from '@/hooks/useConsultaErpQuery';
import {
  codigosSoMovimento,
  janelaDeReconciliacao,
  janelaValida,
  reconciliarLinhas,
  remessaAConferir,
  retornoAindaNaMala,
} from '@/lib/reconciliacao';
import { normalizarCodigoErp } from '@/lib/codigoErp';
import { normalizarGrafia } from '@/lib/codigoAuxiliar';
import { chavePedido, usePedidosConsideradosQuery } from '@/hooks/usePedidosConsiderados';
import { agruparPedidos, pedidosComoNotas, somarPedidosAosMovimentos } from '@/lib/pedidosAbertos';
import { notasDeVendaDoOutro, semRemessaDoOutro, somarVendasDeOutro } from '@/lib/vendasDeOutro';
import { montarExtratoMala } from '@/lib/extratoMala';
import { useEnviarExtrato } from '@/hooks/useExtratosMala';
import { imprimirRelatorio } from '@/lib/imprimir';
import { contaDasNotas, diaDaNota, juntarPorNota, textoDasNotas } from '@/lib/notasMala';
import { pecas, pecasEUnidades } from '@/lib/reposicaoMala';
import {
  casaComSelecao,
  SELECAO_VAZIA,
  SEM_CATEGORIA,
  categoriaDa,
  temSelecao,
  valoresDaSelecao,
  type SelecaoCategorias,
} from '@/lib/categoriasProduto';
import { FiltroCategorias } from '@/components/FiltroCategorias';
import { DialogGerarXml } from '@/components/DialogGerarXml';
import { buscarItensContados, itensDaDiferenca, type RecorteXml } from '@/lib/xmlConferencia';

/** Os pontos de partida prontos do passo 2. */
type Partida = 'anterior' | 'inicio' | 'venda' | 'acerto' | 'personalizado';
/** A linha com as notas dela por extenso: é o que a busca por número de nota lê. */
type LinhaTela = LinhaExibida & { notas?: string };
/** Quais peças a lista mostra. Abre em "faltam": o que sumiu é o que custa. */
/**
 * A situação da peça na conta, para o filtro de caixas de marcar. Várias de uma vez
 * (pedido do Erick, 15/12/2026); nenhuma marcada = todas as peças.
 */
type Situacao = 'falta' | 'sobra' | 'bateu' | 'remessa' | 'retorno';
const SITUACAO_PADRAO: readonly Situacao[] = ['falta'];
const ROTULO_SITUACAO: Record<Situacao, string> = {
  falta: 'Falta',
  sobra: 'Sobra',
  bateu: 'Bateu',
  remessa: 'Remessa a conferir',
  retorno: 'Retorno ainda na mala',
};
type CampoPeca =
  | 'produto'
  | 'anterior'
  | 'remessa'
  | 'venda'
  | 'retorno'
  | 'deveria'
  | 'contou'
  | 'diferenca';

const VALOR_PECA: Record<CampoPeca, (l: LinhaExibida) => string | number> = {
  produto: (l) => l.codigo_auxiliar,
  anterior: (l) => l.quantidade_a,
  remessa: (l) => l.remessa,
  venda: (l) => l.venda,
  retorno: (l) => l.retorno,
  deveria: (l) => l.esperado,
  contou: (l) => l.quantidade_b,
  diferenca: (l) => l.diferenca,
};

/** A ordem de leitura do gerente (`ordenar`): faltas, sobras, o que bateu. */
const ORDEM_PADRAO: Ordenacao<CampoPeca | 'padrao'> = { campo: 'padrao', direcao: 'asc' };

/** Diferença começa na maior FALTA (o número mais negativo); o resto, no maior número. */
const INICIO_PECA: Record<CampoPeca, 'asc' | 'desc'> = {
  produto: 'asc',
  anterior: 'desc',
  remessa: 'desc',
  venda: 'desc',
  retorno: 'desc',
  deveria: 'desc',
  contou: 'desc',
  diferenca: 'asc',
};

// Referências estáveis: `?? new Map()` criaria um mapa novo a cada render e faria os
// useMemo de baixo recalcularem sempre.
const SEM_MAPA = new Map<string, MovimentoErp>();
const SEM_FICHAS = new Map<string, FichaProduto>();
const SEM_LINHAS: LinhaComparacao[] = [];
const SEM_EXIBIDAS: LinhaTela[] = [];
const SEM_SALDO: SaldoNoAcerto[] = [];
const SEM_NOTAS: NotaDoMovimento[] = [];
const SEM_MOVIMENTOS: MovimentoErp[] = [];
const SEM_ABERTOS: ItemPedidoAberto[] = [];
const SEM_CONSIDERADOS: ReadonlySet<string> = new Set();
const CAMPOS_BUSCA: (keyof LinhaTela)[] = ['codigo_auxiliar', 'nome_produto', 'notas'];

const fmt = (n: number) => n.toLocaleString('pt-BR');
const reais = (n: number) =>
  n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
/** Com centavos: o espelho tem de bater com a nota, real por real. */
const reaisNota = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/**
 * Data vazia ou pela metade (campo de data sendo digitado no "Personalizado", nota sem
 * data) vira "—": `format` lança RangeError e derrubava a página inteira.
 */
const formatarDia = (iso: string, padrao: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : format(d, padrao);
};
const diaCurto = (iso: string) => formatarDia(iso, 'dd/MM');
const diaLongo = (iso: string) => formatarDia(iso, 'dd/MM/yy');
const diaIso = (iso: string) => format(new Date(iso), 'yyyy-MM-dd');
const comSinal = (n: number) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '0');

/**
 * Faltas primeiro, a maior no topo; depois as sobras, a maior no topo; o que bateu por
 * último. É a ordem em que o gerente lê o papel: o que sumiu é o que custa.
 */
function ordenar(a: LinhaExibida, b: LinhaExibida): number {
  const grupo = (l: LinhaExibida) => (l.diferenca < 0 ? 0 : l.diferenca > 0 ? 1 : 2);
  const ga = grupo(a);
  const gb = grupo(b);
  if (ga !== gb) return ga - gb;
  if (ga === 0) return a.diferenca - b.diferenca;
  if (ga === 1) return b.diferenca - a.diferenca;
  return a.codigo_auxiliar.localeCompare(b.codigo_auxiliar);
}

/**
 * O supabase-js só diz "non-2xx status code"; a mensagem real da Edge Function vem no
 * corpo JSON da resposta.
 */
async function mensagemDaFuncao(error: unknown): Promise<string> {
  const ctx = (error as { context?: { json?: () => Promise<{ error?: string }> } }).context;
  try {
    if (typeof ctx?.json === 'function') {
      const j = await ctx.json();
      if (j?.error) return j.error;
    }
  } catch {
    /* fica a mensagem genérica */
  }
  return error instanceof Error && error.message ? error.message : 'Ocorreu um erro.';
}

/** "FABRIZIO VIEIRA DE OLIVEIRA" → "Fabrizio": o Ciclone guarda o nome em maiúsculas. */
const nomeCurto = (completo: string) => {
  const p = completo.trim().split(/\s+/)[0] ?? '';
  return p.charAt(0).toLocaleUpperCase('pt-BR') + p.slice(1).toLocaleLowerCase('pt-BR');
};

/** As linhas na ordem escolhida no cabeçalho; `padrao` já vem ordenado por `ordenar`. */
function ordenarPor(linhas: LinhaTela[], ordem: Ordenacao<CampoPeca | 'padrao'>): LinhaTela[] {
  if (ordem.campo === 'padrao') return linhas;
  const f = VALOR_PECA[ordem.campo];
  const sinal = ordem.direcao === 'asc' ? 1 : -1;
  return [...linhas].sort((a, b) => {
    const x = f(a);
    const y = f(b);
    return (
      (typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y), 'pt-BR')) * sinal
    );
  });
}

const ehAguardando = (status: string | undefined) => status === 'pendente' || status === 'revisao';

export function ConferirContagem({
  codigo,
  nome,
  telefone,
  contagens,
  inventarioInicial,
  xmlInicial,
  onAprovada,
  onContagem,
}: {
  codigo: string;
  nome: string;
  /** Para a pergunta pronta abrir no WhatsApp; `null` sem cadastro. */
  telefone: string | null;
  /** Contagens deste representante, a mais recente primeiro. */
  contagens: InventarioOpcao[];
  /** Abre nesta contagem (link `?inventario=`); sem ela, na que espera aprovação. */
  inventarioInicial: string | null;
  /** Já abre o diálogo do XML neste recorte (link `?xml=`). */
  xmlInicial: RecorteXml | null;
  /** Depois de aprovar: a página oferece o próximo passo, repor. */
  onAprovada: () => void;
  /** Avisa a página que a contagem à mostra mudou (ela destaca na lista e guarda no link). */
  onContagem: (id: string) => void;
}) {
  const isMobile = useIsMobile();
  const queryClient = useQueryClient();

  const [idAtual, setIdAtual] = useState('');
  const [idAnterior, setIdAnterior] = useState('');
  /**
   * Uma marca ou todas. Tipo, subtipo e grupo saíram desta tela na versão simples
   * (15/12/2026): a busca cobre o resto, e a marca é o corte que o gestor usa.
   */
  const [selecao, setSelecao] = useState<SelecaoCategorias>(SELECAO_VAZIA);
  const [situacoes, setSituacoes] = useState<readonly Situacao[]>(SITUACAO_PADRAO);
  /** "Mudar a conta" aberto: as premissas recolhidas por padrão. */
  const [ajustando, setAjustando] = useState(false);
  /** A confirmação do "usar o que deveria ter" em massa, aberta. */
  const [confirmandoMassa, setConfirmandoMassa] = useState(false);
  /** A peça com a janela de detalhe aberta. */
  const [pecaAberta, setPecaAberta] = useState<LinhaTela | null>(null);
  /** A nota aberta no espelho (clique numa nota da conta). */
  const [notaAberta, setNotaAberta] = useState<Documento | null>(null);
  /** A lista de peças recortada numa nota só ("Ver estas peças na lista" do espelho). */
  const [notaFiltro, setNotaFiltro] = useState<Documento | null>(null);
  const [busca, setBusca] = useState('');
  /** Correções ainda não gravadas: código → quantidade. */
  const [edicoes, setEdicoes] = useState<Record<string, number>>({});
  const [gravando, setGravando] = useState<null | 'salvar' | 'aprovar' | 'devolver' | 'reverter'>(
    null
  );
  const [devolvendo, setDevolvendo] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [revertendo, setRevertendo] = useState(false);
  const detalheRef = useRef<HTMLDivElement>(null);
  /** `padrao` = a ordem de leitura do gerente (`ordenar`): faltas, sobras, o que bateu. */
  const [ordem, setOrdem] = useState<Ordenacao<CampoPeca | 'padrao'>>(ORDEM_PADRAO);

  // Abre na contagem pedida pelo link, senão na que espera aprovação, senão na mais
  // recente. O ponto de partida padrão é a CONTAGEM ANTERIOR (pedido do Erick, 15/12/2026,
  // revendo o "Desde a 1ª venda" do mesmo dia); sem contagem anterior, a mala vazia na
  // 1ª venda — o único começo que existe. As outras partidas ficam em "Mudar a conta".
  useEffect(() => {
    if (contagens.length === 0 || idAtual) return;
    const atual =
      contagens.find((c) => c.id === inventarioInicial) ??
      contagens.find((c) => ehAguardando(c.status)) ??
      contagens[0];
    setIdAtual(atual.id);
    setIdAnterior(partidaPadrao(contagens, atual.id));
  }, [contagens, idAtual, inventarioInicial]);

  // Clique na lista de contagens da página (fora daqui): troca a contagem à mostra.
  // Com correção não salva, não troca — perder digitação em silêncio é pior que o clique
  // não fazer nada; o seletor já avisa o motivo.
  useEffect(() => {
    if (!inventarioInicial || !idAtual || inventarioInicial === idAtual) return;
    if (Object.keys(edicoes).length > 0) return;
    const nova = contagens.find((c) => c.id === inventarioInicial);
    if (!nova) return;
    setIdAtual(nova.id);
    setAdicionadas([]);
    setIdAnterior(partidaPadrao(contagens, nova.id));
    setInicioPor('venda');
  }, [inventarioInicial, idAtual, contagens, edicoes]);

  const atual = contagens.find((c) => c.id === idAtual) ?? null;
  const anterior = contagens.find((c) => c.id === idAnterior) ?? null;
  /**
   * "Mala vazia": parte do zero e soma todo o movimento do período — é como a planilha
   * do Python faz ("mala vazia em 01/01"). Serve quando a contagem anterior não é
   * confiável ou para ver o ano inteiro de uma vez.
   */
  const partidaVazia = idAnterior === MALA_VAZIA;
  /** Há de onde partir a conta: uma contagem anterior ou a mala vazia. */
  const temBase = !!anterior || partidaVazia;
  /** Só contagens mais antigas que a atual servem de comparação. */
  const candidatasAnterior = useMemo(
    () => (atual ? contagens.filter((c) => c.data_inventario < atual.data_inventario) : []),
    [contagens, atual]
  );

  const trocarAtual = (id: string) => {
    setIdAtual(id);
    onContagem(id);
    setEdicoes({});
    setAdicionadas([]);
    // Trocar de contagem volta ao padrão: a contagem anterior à nova.
    setIdAnterior(partidaPadrao(contagens, id));
    setInicioPor('venda');
  };

  // `null` no lado A é o modo "primeiro inventário" da RPC: tudo parte de zero.
  const comparacao = useComparacaoQuery(partidaVazia ? null : idAnterior || null, idAtual || null);
  /**
   * Peças que o gerente ADICIONOU à mão ("Adicionar peça"): não estavam em nenhuma das
   * duas contagens nem em nota do período, então não existia linha para corrigir. Entram
   * como uma linha zerada, e a quantidade é uma correção comum em `edicoes` — pendente
   * até "Salvar", que já sabe inserir a linha que não existe (`gravarEdicoes`).
   */
  const [adicionadas, setAdicionadas] = useState<LinhaComparacao[]>([]);
  const linhasGravadas = comparacao.data ?? SEM_LINHAS;
  // Depois de salvar, a peça volta da RPC: a cópia local sai para não haver duas linhas.
  const linhas = useMemo(() => {
    if (adicionadas.length === 0) return linhasGravadas;
    const ja = new Set(linhasGravadas.map((l) => normalizarCodigoErp(l.codigo_auxiliar)));
    const novas = adicionadas.filter((l) => !ja.has(normalizarCodigoErp(l.codigo_auxiliar)));
    return novas.length ? [...linhasGravadas, ...novas] : linhasGravadas;
  }, [linhasGravadas, adicionadas]);
  const codigosAdicionados = useMemo(
    () => new Set(adicionadas.map((l) => l.codigo_auxiliar)),
    [adicionadas]
  );

  // ── Remessa e venda do ERP ─────────────────────────────────────────────────
  // A conta é sempre com as notas: "só as duas contagens" saiu (pedido do Erick, 15/12/2026)
  // — sem remessa e venda, a diferença entre duas contagens não diz se falta alguma coisa.
  const comMovimento = temBase && !!atual;
  const consultaRegras = useErpRegrasQuery(comMovimento);
  const consultaPrimeira = useErpPrimeiraRemessaQuery(Number(codigo) || null);
  /** "Desde a 1ª remessa" e "Desde a 1ª venda": os dois começos do representante. */
  const primeiraRemessa = consultaPrimeira.data?.remessa ?? null;
  /**
   * Venda de OUTRO a cliente da carteira dele. Desligado é a regra da mala (só o vendedor
   * da nota, decisão do Erick em 15/12/2026); ligar serve para quem vendeu com o código de
   * outro antes de ter o seu (Danilson: notas de abril/26 saíram com o código do Rodrigo).
   */
  const [vendaCarteira, setVendaCarteira] = useState(false);
  /**
   * Vendedor cujas vendas também saíram DESTA mala (ver `lib/vendasDeOutro`). Exclui a
   * carteira de propósito: a venda dele a um cliente da carteira contaria duas vezes.
   */
  const [outro, setOutro] = useState<{ codigo: number; nome: string } | null>(null);
  const consultaVendedores = useErpVendedoresQuery(ajustando);
  const outrosVendedores = useMemo(
    () =>
      (consultaVendedores.data ?? [])
        .filter((v) => v.codigo !== Number(codigo))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    [consultaVendedores.data, codigo]
  );
  const escolherVendas = (v: string) => {
    setVendaCarteira(v === 'carteira');
    const achado = outrosVendedores.find((x) => String(x.codigo) === v);
    setOutro(achado ? { codigo: achado.codigo, nome: nomeCurto(achado.nome) } : null);
  };
  const primeiraVenda =
    (vendaCarteira ? consultaPrimeira.data?.vendaCarteira : consultaPrimeira.data?.venda) ?? null;
  /**
   * De qual começo parte a mala vazia. Há quem venda antes de receber remessa (Danilson
   * vendeu em 05/06/26 e recebeu em 18/06/26): partir da remessa esconderia essa venda.
   */
  const [inicioPor, setInicioPor] = useState<'remessa' | 'venda' | 'acerto'>('venda');
  // Sem a data escolhida (nunca vendeu, ou nunca recebeu), a outra: mala vazia no começo
  // que existe é melhor que cair no "1º de janeiro".
  /**
   * O último acerto de estoque, se for antes da contagem. Parte do SALDO daquele dia, e não
   * da mala vazia: usa o mesmo `MALA_VAZIA` (não há contagem de partida) com o saldo por cima.
   */
  const acerto = consultaPrimeira.data?.acerto ?? null;
  const acertoServe = !!acerto && !!atual && acerto.data < diaIso(atual.data_inventario);
  const partidaAcerto = partidaVazia && inicioPor === 'acerto' && acertoServe;
  const saldoDoAcerto = partidaAcerto && acerto ? acerto.saldo : SEM_SALDO;
  const inicioEscolhido =
    inicioPor !== 'remessa'
      ? (primeiraVenda ?? primeiraRemessa)
      : (primeiraRemessa ?? primeiraVenda);
  /**
   * "Até hoje": as notas depois da contagem também entram. Serve para ver o que a mala
   * deveria ter AGORA; a contagem continua sendo a do dia dela.
   */
  const [ateHoje, setAteHoje] = useState(false);
  /**
   * Notas de retorno na conta. O padrão é descontar (decisão do Erick, 10/12/2026); tirar
   * serve para comparar com a conta antiga, de quando a nota de retorno não existia.
   */
  const [descontarRetorno, setDescontarRetorno] = useState(true);
  /** Bonificação na conta, em linha própria. Desmarcado de propósito: ver `lib/partidaAcerto`. */
  const [descontarBonificacao, setDescontarBonificacao] = useState(false);
  const hoje = format(new Date(), 'yyyy-MM-dd');
  /** Período automático: do dia seguinte à contagem de partida até a contagem final (ou hoje). */
  const janelaAuto = useMemo(() => {
    if (!atual) return null;
    const ate = ateHoje ? hoje : diaIso(atual.data_inventario);
    if (anterior) return janelaDeReconciliacao(diaIso(anterior.data_inventario), ate);
    // O saldo já é o do fim do dia do acerto: as notas daquele dia estão dentro dele.
    if (partidaAcerto && acerto) return janelaDeReconciliacao(acerto.data, ate);
    if (partidaVazia)
      // Mala vazia: desde o começo escolhido; sem ele (ERP fora), o ano da contagem.
      return { de: inicioEscolhido ?? `${diaIso(atual.data_inventario).slice(0, 4)}-01-01`, ate };
    return null;
  }, [anterior, atual, partidaVazia, partidaAcerto, acerto, inicioEscolhido, ateHoje, hoje]);
  /** Período digitado pelo gerente; `null` = o automático. Volta a ele ao trocar de contagem. */
  const [periodo, setPeriodo] = useState<{ de: string; ate: string } | null>(null);
  useEffect(() => setPeriodo(null), [idAnterior, idAtual, ateHoje]);
  const janela = periodo ?? janelaAuto;
  const periodoInvalido = !!periodo && !janelaValida(periodo);

  // ── Passo 2, "Desde quando": botões prontos sobre o mesmo estado de antes ─────
  /** A contagem imediatamente anterior à conferida: o ponto de partida de sempre. */
  const contagemAnterior = candidatasAnterior[0] ?? null;
  /** "Personalizar" aberto à mão: mostra as datas mesmo que batam com um botão pronto. */
  const [personalizar, setPersonalizar] = useState(false);
  const partida: Partida = personalizar
    ? 'personalizado'
    : partidaVazia && !periodo
      ? partidaAcerto
        ? 'acerto'
        : inicioPor === 'remessa'
          ? 'inicio'
          : 'venda'
      : !!contagemAnterior && idAnterior === contagemAnterior.id && !periodo
        ? 'anterior'
        : 'personalizado';
  const escolherPartida = (p: Partida) => {
    if (totalEdicoes > 0 && p !== 'personalizado') {
      toast.error('Salve ou desfaça as correções antes de trocar o ponto de partida.');
      return;
    }
    setPersonalizar(p === 'personalizado');
    if (p === 'personalizado') {
      // O saldo do acerto só vale com as notas a partir dele: com datas à mão, a conta volta
      // para a mala vazia em vez de somar o saldo a um período que não é o seu.
      if (inicioPor === 'acerto') setInicioPor('venda');
      return;
    }
    setPeriodo(null);
    if (p === 'anterior') {
      setIdAnterior(contagemAnterior?.id ?? '');
      return;
    }
    setInicioPor(p === 'inicio' ? 'remessa' : p);
    setIdAnterior(MALA_VAZIA);
  };
  const primeiroNome = nome.split(' ')[0];
  const dataLonga = (iso: string) => diaLongo(`${iso}T12:00:00`);
  /** A conta em português, do jeito que o gerente explicaria para o representante. */
  const explicacao = !atual
    ? 'Escolha uma contagem.'
    : periodoInvalido
      ? 'A data inicial precisa ser antes da final.'
      : !janela
        ? 'Escolha de onde a conta parte.'
        : `${
            partidaAcerto && acerto
              ? `Começa no que o Ciclone tinha na mala em ${dataLonga(acerto.data)}, dia do último acerto de estoque`
              : partidaVazia
                ? `Começa com a mala vazia em ${dataLonga(janela.de)}`
                : `Começa no que ${primeiroNome} contou em ${anterior ? diaLongo(anterior.data_inventario) : ''}`
          }, soma o que recebeu, tira o que vendeu${
            vendaCarteira
              ? ' (e o que outros venderam a clientes dele)'
              : outro
                ? ` (e o que ${outro.nome} vendeu)`
                : ''
          }${
            descontarRetorno ? ' e o que devolveu' : ' (as notas de retorno ficam fora)'
          }${descontarBonificacao ? ', tira também o que deu em bonificação' : ''} até ${dataLonga(janela.ate)}${
            periodo ? ` (notas de ${dataLonga(janela.de)} em diante)` : ''
          } e compara com o que contou em ${diaLongo(atual.data_inventario)}.${
            ateHoje
              ? ` Como vai até hoje, entra também o que mudou depois da contagem: a diferença pode ser só isso.`
              : ''
          }`;

  /** Uma consulta só serve remessa, venda e retorno: aqui as janelas são a mesma. */
  const params = useMemo(() => {
    const p = comMovimento ? paramsDaConferencia(codigo, janela, consultaRegras.data) : null;
    if (!p) return p;
    return {
      ...p,
      // O saldo do acerto segue a data da NOTA. Pela data do pedido, a remessa pedida antes
      // do acerto e faturada depois não estaria nem no saldo nem no período.
      ...(partidaAcerto ? { base_data: 'movimento' as const } : {}),
      ...(vendaCarteira ? { venda_carteira: true } : {}),
    };
  }, [comMovimento, janela, consultaRegras.data, codigo, vendaCarteira, partidaAcerto]);

  const consultaMov = useErpMovimentosQuery(params);
  /** As mesmas regras e datas, para o outro vendedor. Dele só a venda entra na conta. */
  const paramsOutro = useMemo(
    () => (params && outro ? { ...params, vendedor: outro.codigo } : null),
    [params, outro]
  );
  const consultaMovOutro = useErpMovimentosQuery(paramsOutro);
  const vendasDoOutro = (paramsOutro && consultaMovOutro.data) || SEM_MOVIMENTOS;
  const paramsBonificacao = useMemo(
    () => (params && descontarBonificacao ? paramsDasBonificacoes(params) : null),
    [params, descontarBonificacao]
  );
  const consultaBonificacao = useErpMovimentosQuery(paramsBonificacao);
  const bonificacoes = useMemo(
    () =>
      paramsBonificacao && consultaBonificacao.data
        ? bonificacoesDaMala(
            consultaBonificacao.data,
            linhas,
            saldoDoAcerto,
            consultaMov.data ?? SEM_MOVIMENTOS
          )
        : SEM_MOVIMENTOS,
    [paramsBonificacao, consultaBonificacao.data, linhas, saldoDoAcerto, consultaMov.data]
  );
  /** Venda do outro por produto: a planilha a mostra em coluna separada. */
  const vendaOutroPorChave = useMemo(
    () => new Map(vendasDoOutro.map((m) => [m.key, m.venda] as const)),
    [vendasDoOutro]
  );

  /**
   * Pedidos de mala SEM nota no mesmo período (pela emissão, como as notas aqui). Só os
   * marcados em "Pedidos em aberto" entram na conta; os outros aparecem num aviso.
   */
  const paramsAbertos = useMemo(
    () =>
      params
        ? {
            de: params.de,
            ate: params.ate,
            vendedores: outro ? [params.vendedor, outro.codigo] : [params.vendedor],
            tipos_venda: params.tipos_venda,
            tipos_remessa: params.tipos_remessa,
          }
        : null,
    [params, outro]
  );
  const consultaAbertos = useErpPedidosAbertosQuery(paramsAbertos);
  const consultaConsiderados = usePedidosConsideradosQuery();
  const considerados = consultaConsiderados.data ?? SEM_CONSIDERADOS;
  const itensAbertos = useMemo(() => {
    const itens = semRemessaDoOutro(
      (paramsAbertos && consultaAbertos.data) || SEM_ABERTOS,
      outro?.codigo ?? null
    );
    const ops = params?.operacoes;
    return ops
      ? itens.filter((i) => i.operacao_cod === null || ops.includes(i.operacao_cod))
      : itens;
  }, [paramsAbertos, consultaAbertos.data, params?.operacoes, outro]);
  const pedidosAbertos = useMemo(() => agruparPedidos(itensAbertos), [itensAbertos]);

  const movPorChave = useMemo(
    () =>
      comMovimento && consultaMov.data
        ? new Map(
            somarBonificacoes(
              somarPedidosAosMovimentos(
                somarVendasDeOutro(consultaMov.data, vendasDoOutro),
                itensAbertos,
                considerados
              ),
              bonificacoes
            ).map((m) => [m.key, descontarRetorno ? m : { ...m, retorno: 0 }] as const)
          )
        : SEM_MAPA,
    [
      comMovimento,
      consultaMov.data,
      vendasDoOutro,
      itensAbertos,
      considerados,
      bonificacoes,
      descontarRetorno,
    ]
  );

  /** Não trava a conferência: sem os números das notas, a conta é a mesma. */
  const consultaNotas = useErpNotasQuery(params);
  const consultaNotasOutro = useErpNotasQuery(paramsOutro);
  const consultaNotasBonificacao = useErpNotasQuery(paramsBonificacao);
  /**
   * A conta e a lista de notas são consultas separadas ao ERP. Enquanto uma ainda busca, as
   * duas não batem mesmo, e o aviso de "não fecham" apareceria sem haver erro nenhum.
   */
  const consultasDaConta = [
    consultaMov,
    consultaMovOutro,
    consultaBonificacao,
    consultaAbertos,
    consultaNotas,
    consultaNotasOutro,
    consultaNotasBonificacao,
  ];
  const situacaoNotas = consultasDaConta.some((c) => c.isFetching)
    ? 'buscando'
    : consultaNotas.isError || consultaNotasOutro.isError || consultaNotasBonificacao.isError
      ? 'falhou'
      : 'pronta';
  /** Tudo junto: buscar só as notas as deixaria mais novas que a conta. */
  const buscarNotasDeNovo = () => {
    // `refetch` ignora o `enabled`: a consulta sem parâmetros iria ao ERP com vendedor nenhum.
    if (params) void Promise.all([consultaMov.refetch(), consultaNotas.refetch()]);
    if (paramsOutro) void Promise.all([consultaMovOutro.refetch(), consultaNotasOutro.refetch()]);
    if (paramsBonificacao)
      void Promise.all([consultaBonificacao.refetch(), consultaNotasBonificacao.refetch()]);
    if (paramsAbertos) void consultaAbertos.refetch();
  };
  const notasDoPeriodo = useMemo(() => {
    const todasNotas = (params && consultaNotas.data) || SEM_NOTAS;
    // Retorno fora da conta: as notas dele também saem, senão a lista diria outra coisa.
    const notas = descontarRetorno ? todasNotas : todasNotas.filter((n) => n.tipo !== 'retorno');
    const pedidos = pedidosComoNotas(itensAbertos, considerados);
    const doOutro =
      outro && paramsOutro && consultaNotasOutro.data
        ? notasDeVendaDoOutro(consultaNotasOutro.data, outro.nome)
        : SEM_NOTAS;
    const bonificadas =
      paramsBonificacao && consultaNotasBonificacao.data
        ? notasDeBonificacao(consultaNotasBonificacao.data, bonificacoes)
        : SEM_NOTAS;
    return pedidos.length || doOutro.length || bonificadas.length
      ? [...notas, ...doOutro, ...bonificadas, ...pedidos]
      : notas;
  }, [
    params,
    consultaNotas.data,
    outro,
    paramsOutro,
    consultaNotasOutro.data,
    paramsBonificacao,
    consultaNotasBonificacao.data,
    bonificacoes,
    itensAbertos,
    considerados,
    descontarRetorno,
  ]);
  const notasPorChave = useMemo(() => {
    const por = new Map<string, NotaDoMovimento[]>();
    for (const n of notasDoPeriodo) por.set(n.key, [...(por.get(n.key) ?? []), n]);
    return new Map([...por].map(([chave, notas]) => [chave, textoDasNotas(notas)] as const));
  }, [notasDoPeriodo]);

  const codigosSemContagem = useMemo(() => {
    const doMovimento = movPorChave.size
      ? codigosSoMovimento(linhas, movPorChave, movPorChave)
      : [];
    if (saldoDoAcerto.length === 0) return doMovimento;
    // A peça que só está no saldo do acerto também precisa de preço e marca.
    const contadas = new Set(linhas.map((l) => normalizarCodigoErp(l.codigo_auxiliar)));
    const doSaldo = saldoDoAcerto.filter((s) => !contadas.has(s.key) && !movPorChave.has(s.key));
    return [...doMovimento, ...doSaldo.map((s) => s.codigo_auxiliar)].sort();
  }, [linhas, movPorChave, saldoDoAcerto]);
  const consultaFichas = useFichasProdutosQuery(codigosSemContagem);
  const fichas = consultaFichas.data ?? SEM_FICHAS;

  /**
   * Item sem categoria que ninguém contou: código genérico de nota antiga (2021, "OCULOS DE
   * SOL"), que não dá mais para ligar a um óculos. Fora da conta por padrão (Erick,
   * 28/12/2026). O que foi CONTADO sem categoria fica sempre: a peça existe, só falta cadastro.
   */
  const [contarSemCategoria, setContarSemCategoria] = useState(false);
  // Só com o cadastro lido: se a busca falhar, tudo pareceria sem categoria e sumiria.
  const cadastroLido = !!consultaFichas.data;

  /** Ordem e recorte saem do número GRAVADO: corrigir uma linha não a faz pular de lugar. */
  const reconciliadas = useMemo(
    () =>
      reconciliarLinhas(
        saldoDoAcerto.length ? comSaldoDoAcerto(linhas, saldoDoAcerto, fichas) : linhas,
        movPorChave,
        movPorChave,
        fichas,
        movPorChave
      )
        .map(
          (l): LinhaTela => ({
            ...l,
            notas: notasPorChave.get(normalizarCodigoErp(l.codigo_auxiliar)),
          })
        )
        .sort(ordenar),
    [linhas, saldoDoAcerto, movPorChave, fichas, notasPorChave]
  );
  const semCategoria = useMemo(
    () =>
      new Set(
        cadastroLido
          ? reconciliadas
              .filter(
                (l) =>
                  !l.presente_em_a &&
                  !l.presente_em_b &&
                  !codigosAdicionados.has(l.codigo_auxiliar) &&
                  categoriaDa(l, 'marca') === SEM_CATEGORIA
              )
              .map((l) => normalizarCodigoErp(l.codigo_auxiliar))
          : []
      ),
    [reconciliadas, codigosAdicionados, cadastroLido]
  );
  const todas = useMemo(
    () =>
      contarSemCategoria || semCategoria.size === 0
        ? reconciliadas
        : reconciliadas.filter((l) => !semCategoria.has(normalizarCodigoErp(l.codigo_auxiliar))),
    [reconciliadas, semCategoria, contarSemCategoria]
  );

  const carregandoMovimento =
    comMovimento &&
    (consultaRegras.isLoading ||
      consultaMov.isLoading ||
      consultaMovOutro.isLoading ||
      consultaBonificacao.isLoading ||
      consultaFichas.isLoading ||
      // O pedido marcado muda a conta: aprovar antes de ele chegar aprovaria outro número.
      consultaAbertos.isLoading ||
      consultaConsiderados.isLoading);
  const erroMovimento = comMovimento
    ? (consultaRegras.error ??
      consultaMov.error ??
      consultaMovOutro.error ??
      consultaBonificacao.error)
    : null;
  // Data inválida no meio da digitação: sem isto a tela mostraria "deveria = tinha",
  // como se não houvesse remessa nem venda.
  const pronto =
    !comparacao.isLoading &&
    !carregandoMovimento &&
    !erroMovimento &&
    !(comMovimento && periodoInvalido);

  const editavel = ehAguardando(atual?.status);
  const totalEdicoes = Object.keys(edicoes).length;

  /** A linha como fica com a correção digitada. */
  const comEdicao = (l: LinhaTela): LinhaTela => {
    const e = edicoes[l.codigo_auxiliar];
    return e === undefined ? l : { ...l, quantidade_b: e, diferenca: e - l.esperado };
  };

  /**
   * Marca › Tipo › Subtipo › Grupo, várias de cada (as caixas do `FiltroCategorias`). O
   * resultado e a conta seguem o recorte: quem marca OBEN quer a conta da OBEN.
   */
  const daMarca = useMemo(
    () => (temSelecao(selecao) ? todas.filter((l) => casaComSelecao(l, selecao)) : todas),
    [todas, selecao]
  );
  // ── Resumo (já com as correções, para o gerente ver o efeito antes de salvar) ─
  // Segue o filtro de marca (pedido do Erick, 15/12/2026): quem filtra Oben quer ver no
  // resultado a conta da Oben, não a da mala inteira.
  const resumo = useMemo(() => {
    let contou = 0;
    let base = 0;
    let faltam = 0;
    let sobram = 0;
    let valorFalta = 0;
    let bateu = 0;
    let remessa = 0;
    let venda = 0;
    let retorno = 0;
    let tinha = 0;
    const pecasCom = { tinha: 0, remessa: 0, venda: 0, retorno: 0 };
    for (const original of daMarca) {
      remessa += original.remessa;
      venda += original.venda;
      retorno += original.retorno;
      tinha += original.quantidade_a;
      if (original.quantidade_a) pecasCom.tinha += 1;
      if (original.remessa) pecasCom.remessa += 1;
      if (original.venda) pecasCom.venda += 1;
      if (original.retorno) pecasCom.retorno += 1;
      const e = edicoes[original.codigo_auxiliar];
      const qtd = e ?? original.quantidade_b;
      const dif = qtd - original.esperado;
      contou += qtd;
      base += original.esperado;
      if (dif < 0) {
        faltam -= dif;
        valorFalta -= dif * original.valor_unitario;
      } else if (dif > 0) sobram += dif;
      else bateu += 1;
    }
    return {
      contou,
      base,
      faltam,
      sobram,
      valorFalta,
      bateu,
      remessa,
      venda,
      retorno,
      tinha,
      pecasCom,
      produtos: daMarca.length,
    };
  }, [daMarca, edicoes]);

  /**
   * Remessa em aberto: só com contagem de partida. Na mala vazia a conta ignora o que já
   * havia na mala, e a falta de uma peça não diria nada sobre a remessa dela.
   */
  const comRemessa = comMovimento && !!anterior;
  const remessasAbertas = useMemo(
    () =>
      comRemessa
        ? daMarca.filter((l) => remessaAConferir(l.remessa, l.esperado, l.quantidade_b) > 0)
        : SEM_EXIBIDAS,
    [comRemessa, daMarca]
  );
  /** Devolvidas em nota que a contagem ainda tem. */
  const retornosAbertos = useMemo(
    () =>
      comRemessa
        ? daMarca.filter((l) => retornoAindaNaMala(l.retorno, l.esperado, l.quantidade_b) > 0)
        : SEM_EXIBIDAS,
    [comRemessa, daMarca]
  );
  /** Unidades enviadas e quantas a contagem ainda não confirma, já com as correções. */
  const recebimento = useMemo(() => {
    let enviada = 0;
    let aConferir = 0;
    let devolvida = 0;
    let aindaNaMala = 0;
    if (comRemessa)
      for (const l of daMarca) {
        enviada += Math.max(0, l.remessa);
        const contou = edicoes[l.codigo_auxiliar] ?? l.quantidade_b;
        aConferir += remessaAConferir(l.remessa, l.esperado, contou);
        devolvida += l.retorno;
        aindaNaMala += retornoAindaNaMala(l.retorno, l.esperado, contou);
      }
    return { enviada, aConferir, devolvida, aindaNaMala };
  }, [comRemessa, daMarca, edicoes]);
  /** Situação marcada que não existe nesta conta (remessa/retorno sem nada) não conta. */
  const situacoesAtivas = situacoes.filter(
    (x) =>
      (x !== 'remessa' || remessasAbertas.length > 0) &&
      (x !== 'retorno' || retornosAbertos.length > 0)
  );
  /** A peça está nesta situação? Pelo número GRAVADO, como a ordem: digitar não a tira da lista. */
  const casaSituacao = (l: LinhaExibida, x: Situacao) =>
    x === 'falta'
      ? l.diferenca < 0
      : x === 'sobra'
        ? l.diferenca > 0
        : x === 'bateu'
          ? l.diferenca === 0
          : x === 'remessa'
            ? remessaAConferir(l.remessa, l.esperado, l.quantidade_b) > 0
            : retornoAindaNaMala(l.retorno, l.esperado, l.quantidade_b) > 0;
  const casaSituacoes = (l: LinhaExibida) =>
    situacoesAtivas.length === 0 || situacoesAtivas.some((x) => casaSituacao(l, x));
  /** Os itens de uma nota: as linhas do mesmo documento em `notasDoPeriodo`. */
  const itensDa = (doc: Documento) =>
    notasDoPeriodo.filter(
      (n) =>
        n.tipo === doc.tipo && n.loja === doc.loja && n.nota === doc.nota && n.data === doc.data
    );
  /** As peças da nota do filtro; `null` sem filtro. Pela chave, e não pela busca: "1542" acharia a 15424. */
  const chavesDaNota = useMemo(
    () => (notaFiltro ? new Set(itensDa(notaFiltro).map((n) => n.key)) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `itensDa` só lê `notasDoPeriodo`
    [notaFiltro, notasDoPeriodo]
  );
  const casaNota = (l: LinhaExibida) =>
    !chavesDaNota || chavesDaNota.has(normalizarCodigoErp(l.codigo_auxiliar));
  /**
   * Peças E unidades de cada situação, com o mesmo recorte de marca e nota da lista. As
   * unidades são as da conta lá em cima ("Faltam 45"): só peças ("44") parecia não bater.
   */
  const porSituacao = useMemo(() => {
    const r = Object.fromEntries(
      (Object.keys(ROTULO_SITUACAO) as Situacao[]).map((x) => [x, { pecas: 0, unidades: 0 }])
    ) as Record<Situacao, { pecas: number; unidades: number }>;
    for (const l of daMarca) {
      if (!casaNota(l)) continue;
      const dif = l.diferenca;
      if (dif < 0) {
        r.falta.pecas += 1;
        r.falta.unidades -= dif;
      } else if (dif > 0) {
        r.sobra.pecas += 1;
        r.sobra.unidades += dif;
      } else {
        r.bateu.pecas += 1;
        r.bateu.unidades += l.quantidade_b;
      }
      const rem = remessaAConferir(l.remessa, l.esperado, l.quantidade_b);
      if (rem > 0) {
        r.remessa.pecas += 1;
        r.remessa.unidades += rem;
      }
      const ret = retornoAindaNaMala(l.retorno, l.esperado, l.quantidade_b);
      if (ret > 0) {
        r.retorno.pecas += 1;
        r.retorno.unidades += ret;
      }
    }
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `casaNota` só lê `chavesDaNota`
  }, [daMarca, chavesDaNota]);
  /** As situações oferecidas: remessa e retorno só quando há o que conferir. */
  const situacoesOferecidas: Situacao[] = [
    'falta',
    'sobra',
    'bateu',
    ...(comMovimento && pronto && remessasAbertas.length > 0 ? (['remessa'] as const) : []),
    ...(comMovimento && pronto && retornosAbertos.length > 0 ? (['retorno'] as const) : []),
  ];
  // A peça adicionada à mão fura o filtro de situação e de nota: gravada ela "bateu"
  // (zero contra zero), e o padrão "Falta" a esconderia no instante em que foi adicionada.
  const visiveis = useMemo(
    () =>
      daMarca.filter(
        (l) => codigosAdicionados.has(l.codigo_auxiliar) || (casaNota(l) && casaSituacoes(l))
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- predicados puros sobre o estado abaixo
    [daMarca, situacoesAtivas.join(), chavesDaNota, codigosAdicionados]
  );
  /**
   * As linhas que o filtro de categoria enxerga: já na situação e na nota, mas antes da
   * própria categoria — senão o menu de Marca ofereceria marcas sem nenhuma falta.
   */
  const naSituacao = useMemo(
    () => todas.filter((l) => casaNota(l) && casaSituacoes(l)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- predicados puros sobre o estado abaixo
    [todas, situacoesAtivas.join(), chavesDaNota]
  );
  // Ordena pelo número GRAVADO, como `ordenar`: corrigir uma linha não a faz pular de lugar.
  const ordenadas = useMemo(() => ordenarPor(visiveis, ordem), [visiveis, ordem]);
  const onOrdenar = (c: CampoPeca | 'padrao') =>
    setOrdem((o) => (c === 'padrao' ? ORDEM_PADRAO : alternarOrdem(o, c, INICIO_PECA[c])));
  const paginacao = usePagination({
    data: ordenadas,
    itemsPerPage: 50,
    searchTerm: busca,
    searchFields: CAMPOS_BUSCA,
  });

  /** A linha de total da lista: o que está à mostra, já com busca e correções. */
  const somaLista = useMemo(() => {
    let faltam = 0;
    let sobram = 0;
    let pecasFaltam = 0;
    let pecasSobram = 0;
    let valor = 0;
    for (const original of paginacao.filteredData) {
      const qtd = edicoes[original.codigo_auxiliar] ?? original.quantidade_b;
      const dif = qtd - original.esperado;
      if (dif < 0) {
        faltam -= dif;
        pecasFaltam += 1;
        valor -= dif * original.valor_unitario;
      } else if (dif > 0) {
        sobram += dif;
        pecasSobram += 1;
      }
    }
    return {
      pecas: paginacao.filteredData.length,
      faltam,
      sobram,
      pecasFaltam,
      pecasSobram,
      valor,
    };
  }, [paginacao.filteredData, edicoes]);
  /**
   * O "usar N" de cada linha, de uma vez, nas peças à mostra (todas as páginas, com busca,
   * situação, nota e categoria). Fica de fora o que o gerente já decidiu à mão: a peça com
   * número digitado e a peça adicionada — o +1 dela voltaria a zero, desfazendo o bipe.
   * Falta e sobra vêm separadas porque significam coisas opostas: aceitar a falta afirma
   * que a peça está na mala, e é aí que um sumiço de verdade pode ser escondido.
   */
  const emMassa = useMemo(() => {
    const linhas: { codigo: string; alvo: number }[] = [];
    const falta = { pecas: 0, unidades: 0, valor: 0 };
    const sobra = { pecas: 0, unidades: 0 };
    for (const l of paginacao.filteredData) {
      if (edicoes[l.codigo_auxiliar] !== undefined) continue;
      if (codigosAdicionados.has(l.codigo_auxiliar)) continue;
      const alvo = Math.max(0, l.esperado);
      const dif = l.quantidade_b - alvo;
      if (dif === 0) continue;
      linhas.push({ codigo: l.codigo_auxiliar, alvo });
      if (dif < 0) {
        falta.pecas += 1;
        falta.unidades -= dif;
        falta.valor -= dif * l.valor_unitario;
      } else {
        sobra.pecas += 1;
        sobra.unidades += dif;
      }
    }
    return { linhas, falta, sobra };
  }, [paginacao.filteredData, edicoes, codigosAdicionados]);
  const aplicarEmMassa = () => {
    const antes = edicoes;
    const n = emMassa.linhas.length;
    setEdicoes((prev) => {
      const novo = { ...prev };
      for (const { codigo, alvo } of emMassa.linhas) novo[codigo] = alvo;
      return novo;
    });
    setConfirmandoMassa(false);
    // Desfaz só este lote: o "Desfazer correções" de cima levaria junto o que foi digitado.
    toast.success(`${pecas(n)} corrigidas. Salve para gravar.`, {
      action: { label: 'Desfazer', onClick: () => setEdicoes(antes) },
    });
  };

  const situacaoPadrao =
    situacoesAtivas.length === SITUACAO_PADRAO.length &&
    SITUACAO_PADRAO.every((x) => situacoesAtivas.includes(x));
  const filtroMexido = temSelecao(selecao) || busca !== '' || !situacaoPadrao || !!notaFiltro;
  const limparFiltros = () => {
    setSelecao(SELECAO_VAZIA);
    setNotaFiltro(null);
    setBusca('');
    setSituacoes(SITUACAO_PADRAO);
  };

  const rotuloAnterior = anterior
    ? diaCurto(anterior.data_inventario)
    : partidaAcerto && acerto
      ? diaLongo(`${acerto.data}T12:00:00`)
      : partidaVazia
        ? 'Início'
        : 'Antes';
  const rotuloAtual = atual ? diaCurto(atual.data_inventario) : 'Agora';
  /** PDF para o representante conferir sozinho: a mala inteira, sem o recorte de marca. */
  const enviarExtrato = useEnviarExtrato();
  const montarExtrato = () =>
    montarExtratoMala({
      nome,
      de: janela.de,
      ate: janela.ate,
      partida: anterior
        ? `contagem de ${rotuloAnterior}`
        : partidaAcerto
          ? `saldo do Ciclone em ${rotuloAnterior}`
          : `mala vazia em ${diaCurto(`${janela.de}T12:00:00`)}`,
      chegada: atual ? `contagem de ${rotuloAtual}` : 'hoje',
      linhas: todas.map(comEdicao),
      // As mesmas peças da conta: a nota do item sem categoria deixaria a lista maior que ela.
      notas: contarSemCategoria
        ? notasDoPeriodo
        : notasDoPeriodo.filter((n) => !semCategoria.has(n.key)),
      pedidos: pedidosAbertos,
      considerados,
    });
  const gerarExtrato = () => {
    if (!imprimirRelatorio(montarExtrato()))
      toast.error('O navegador bloqueou a janela do extrato. Libere pop-ups para este site.');
  };
  /** Grava o extrato para o vendedor abrir no Histórico do app dele (ponto 4 do Fábio). */
  const enviarAoVendedor = () =>
    enviarExtrato.mutate(
      { codigoVendedor: codigo, de: janela.de, ate: janela.ate, relatorio: montarExtrato() },
      {
        onSuccess: () => toast.success(`Extrato enviado. ${nome} vê no Histórico do app.`),
        onError: (e) =>
          toast.error(`Não consegui enviar o extrato: ${e instanceof Error ? e.message : e}`),
      }
    );
  const movimentoNaTela = comMovimento && pronto;
  /** A mala inteira, sem o recorte de marca: a pergunta vai ao representante, não à marca. */
  const perguntasIniciais = useMemo(
    () => (comRemessa && pronto ? perguntasDaMala(todas, rotuloAtual, { edicoes }) : []),
    [comRemessa, pronto, todas, rotuloAtual, edicoes]
  );
  /**
   * O que saiu em nota depois da contagem, até hoje. Não entra na conta, mas muda a
   * leitura dela: a peça devolvida antes de a nota ser feita aparece aqui como falta.
   */
  const temProvisoria = perguntasIniciais.some((p) => p.provisoria);
  const janelaDepois = comRemessa && pronto && janela ? janelaDepoisDaContagem(janela.ate) : null;
  const consultaDepois = useErpMovimentosQuery(
    paramsDaConferencia(codigo, janelaDepois, consultaRegras.data)
  );
  const retornoDepois = (janelaDepois ? (consultaDepois.data ?? []) : []).reduce(
    (soma, m) => soma + (m.retorno ?? 0),
    0
  );
  const consultaNotasDepois = useErpNotasQuery(
    retornoDepois > 0 ? paramsDaConferencia(codigo, janelaDepois, consultaRegras.data) : null
  );
  const notasRetornoDepois = juntarPorNota(
    (consultaNotasDepois.data ?? SEM_NOTAS).filter((n) => n.tipo === 'retorno')
  );
  // `janelaDepois` é objeto novo a cada render; o que importa ao memo é existir ou não.
  const semJanelaDepois = !janelaDepois;
  const perguntas = useMemo(() => {
    if (!temProvisoria) return perguntasIniciais;
    const notasDepois = semJanelaDepois
      ? SEM_NOTAS_DEPOIS
      : consultaDepois.data && new Map(consultaDepois.data.map((m) => [m.key, m] as const));
    return notasDepois
      ? perguntasDaMala(todas, rotuloAtual, { edicoes, notasDepois })
      : perguntasIniciais.filter((p) => !p.provisoria);
  }, [
    temProvisoria,
    perguntasIniciais,
    semJanelaDepois,
    consultaDepois.data,
    todas,
    rotuloAtual,
    edicoes,
  ]);
  const editar = (l: LinhaExibida, valor: number) => {
    const qtd = Math.max(0, Math.floor(Number.isFinite(valor) ? valor : 0));
    setEdicoes((prev) => {
      const novo = { ...prev };
      // Voltar ao número gravado desfaz a correção: não sobra "alteração" fantasma.
      if (qtd === l.quantidade_b) delete novo[l.codigo_auxiliar];
      else novo[l.codigo_auxiliar] = qtd;
      return novo;
    });
  };

  /**
   * "Adicionar peça": bipe ou código digitado. Mesmo caminho do bipe do vendedor
   * (`Inventario.tsx`): aplica `codigos_correcao` e só aceita código do cadastro.
   * Peça que já está na lista ganha +1 na correção, como um bipe a mais; peça nova entra
   * zerada e com 1 digitado. Nada é gravado aqui — fica pendente até "Salvar".
   */
  const adicionarPeca = async (digitado: string) => {
    const lido = normalizarGrafia(digitado);
    if (!lido) return;
    const { data: correcao } = await supabase
      .from('codigos_correcao')
      .select('cod_auxiliar_correto')
      .eq('cod_errado', lido)
      .maybeSingle();
    const codigo = correcao ? normalizarGrafia(correcao.cod_auxiliar_correto) : lido;
    if (correcao) toast.info(`Código corrigido: ${lido} → ${codigo}`);

    const chave = normalizarCodigoErp(codigo);
    const existente = todas.find((l) => normalizarCodigoErp(l.codigo_auxiliar) === chave);
    if (existente) {
      const nova = (edicoes[existente.codigo_auxiliar] ?? existente.quantidade_b) + 1;
      editar(existente, nova);
      setBusca(existente.codigo_auxiliar);
      toast.success(`${existente.codigo_auxiliar} já estava na lista: agora ${nova}.`);
      return;
    }

    // Sem `maybeSingle`: o mesmo código existe nas duas empresas. Fica o maior valor,
    // o mesmo desempate de `useFichasProdutosQuery`.
    const { data: achados, error } = await supabase
      .from('produtos')
      .select('codigo_auxiliar, nome_produto, valor_produto, marca, tipo, subtipo, grupo')
      .eq('codigo_auxiliar', codigo);
    if (error) {
      toast.error('Não foi possível buscar o produto', { description: error.message });
      return;
    }
    const produto = [...(achados ?? [])].sort(
      (a, b) => (Number(b.valor_produto) || 0) - (Number(a.valor_produto) || 0)
    )[0];
    if (!produto) {
      toast.error(`${codigo} não está no cadastro de produtos.`);
      return;
    }
    setAdicionadas((prev) => [
      ...prev,
      {
        codigo_auxiliar: produto.codigo_auxiliar,
        nome_produto: produto.nome_produto,
        valor_unitario: Number(produto.valor_produto) || 0,
        quantidade_a: 0,
        quantidade_b: 0,
        diferenca: 0,
        presente_em_a: false,
        presente_em_b: false,
        marca: produto.marca,
        tipo: produto.tipo,
        subtipo: produto.subtipo,
        grupo: produto.grupo,
      },
    ]);
    setEdicoes((prev) => ({ ...prev, [produto.codigo_auxiliar]: 1 }));
    setBusca(produto.codigo_auxiliar);
    toast.success(`${produto.codigo_auxiliar} adicionada com 1 unidade. Salve para gravar.`);
  };

  const desfazerCorrecoes = () => {
    setEdicoes({});
    setAdicionadas([]);
  };

  const invalidarContagens = () => {
    void queryClient.invalidateQueries({ queryKey: ['comparacao-inventarios'] });
    void queryClient.invalidateQueries({ queryKey: ['itens-inventario'] });
    void queryClient.invalidateQueries({ queryKey: ['panorama', 'estoque-inventariado'] });
    void queryClient.invalidateQueries({ queryKey: ['inventariosPendentes'] });
  };
  const invalidarStatus = () => {
    invalidarContagens();
    void queryClient.invalidateQueries({ queryKey: ['inventarios-opcoes'] });
    void queryClient.invalidateQueries({ queryKey: ['inventarios-aguardando'] });
    void queryClient.invalidateQueries({ queryKey: ['inventarios'] });
    void queryClient.invalidateQueries({ queryKey: ['inventarios-xml'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['vendedores'] });
  };

  /**
   * Grava as correções. Produto que não estava na contagem (só apareceu pelo movimento)
   * não tem linha para atualizar: entra como linha nova, e só se a quantidade for maior
   * que zero — inserir zero não muda nada.
   */
  const gravarEdicoes = async () => {
    const porCodigo = new Map(todas.map((l) => [l.codigo_auxiliar, l]));
    await Promise.all(
      Object.entries(edicoes).map(async ([cod, qtd]) => {
        const { data, error } = await supabase
          .from('itens_inventario')
          .update({ quantidade_fisica: qtd })
          .eq('inventario_id', idAtual)
          .eq('codigo_auxiliar', cod)
          .select('id');
        if (error) throw error;
        if ((data?.length ?? 0) > 0 || qtd === 0) return;
        const { error: erroInsert } = await supabase.from('itens_inventario').insert({
          inventario_id: idAtual,
          codigo_auxiliar: cod,
          nome_produto: porCodigo.get(cod)?.nome_produto ?? cod,
          quantidade_fisica: qtd,
        });
        if (erroInsert) throw erroInsert;
      })
    );
  };

  const salvar = async () => {
    setGravando('salvar');
    try {
      await gravarEdicoes();
      toast.success(`Correção salva: ${pecas(totalEdicoes)}.`);
      setEdicoes({});
      invalidarContagens();
    } catch (e) {
      toast.error('Não foi possível salvar as correções', {
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setGravando(null);
    }
  };

  const aprovar = async () => {
    if (!atual) return;
    setGravando('aprovar');
    try {
      if (totalEdicoes > 0) await gravarEdicoes();
      const { error } = await supabase.functions.invoke('aprovar-e-ajustar-inventario', {
        body: { inventario_id: atual.id },
      });
      if (error) throw new Error(await mensagemDaFuncao(error));
      setEdicoes({});
      invalidarStatus();
      toast.success('Contagem aprovada.', {
        description: 'Próximo passo: repor a mala pela venda do mês.',
        action: { label: 'Repor a mala', onClick: onAprovada },
      });
    } catch (e) {
      toast.error('Não foi possível aprovar', {
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setGravando(null);
    }
  };

  const devolver = async () => {
    if (!atual || !motivo.trim()) return;
    setGravando('devolver');
    try {
      const { error } = await supabase
        .from('inventarios')
        .update({ status: 'revisao', observacoes_gerente: motivo.trim() })
        .eq('id', atual.id);
      if (error) throw error;
      invalidarStatus();
      setDevolvendo(false);
      setMotivo('');
      toast.info('Contagem devolvida ao representante.');
    } catch (e) {
      toast.error('Não foi possível devolver', {
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setGravando(null);
    }
  };

  const reverter = async () => {
    if (!atual) return;
    setGravando('reverter');
    try {
      const { error } = await supabase.functions.invoke('reverter-aprovacao-inventario', {
        body: { inventario_id: atual.id },
      });
      if (error) throw new Error(await mensagemDaFuncao(error));
      invalidarStatus();
      setRevertendo(false);
      toast.success('Aprovação desfeita. A contagem voltou a esperar aprovação.');
    } catch (e) {
      toast.error('Não foi possível desfazer', {
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setGravando(null);
    }
  };

  // ── Excel: a conta inteira, com os filtros de categoria, nota e busca da tela ──
  // A SITUAÇÃO não recorta (23/12/2026): a tela abre em "Falta", e a planilha saía só com
  // as faltas, sem as sobras que as explicam. Lá a coluna Situação tem o próprio filtro.
  const [exportando, setExportando] = useState(false);
  const exportar = async () => {
    const termo = busca.toLowerCase();
    const linhasDoExcel = ordenarPor(daMarca, ordem)
      .filter(
        (l) =>
          casaNota(l) &&
          (!termo ||
            CAMPOS_BUSCA.some((c) =>
              String(l[c] ?? '')
                .toLowerCase()
                .includes(termo)
            ))
      )
      .map(comEdicao);
    if (!atual || linhasDoExcel.length === 0) {
      toast.error('Não há linhas para exportar.');
      return;
    }
    setExportando(true);
    try {
      // O mesmo desenho do Comparar Inventários (bandas por origem, filtro, cabeçalho
      // congelado, TOTAL com SUBTOTAL que respeita o filtro) — um só exportador formatado.
      const { exportarComparativoExcel } = await import('@/lib/exportarComparativoExcel');
      const br = (iso: string) => iso.split('-').reverse().join('/');
      const dataA = anterior ? br(diaIso(anterior.data_inventario)) : janela ? br(janela.de) : '';
      const dataB = br(diaIso(atual.data_inventario));
      const recorte = [
        temSelecao(selecao) ? valoresDaSelecao(selecao).join(' · ') : null,
        notaFiltro ? tituloDocumento(notaFiltro) : null,
        busca ? `busca "${busca}"` : null,
      ].filter(Boolean);
      const sufixo = movimentoNaTela ? 'deveria' : 'contagens';
      const datas = `${diaIso(anterior?.data_inventario ?? atual.data_inventario)}_${diaIso(atual.data_inventario)}`;
      const notasDaChave = new Map<string, NotaDoMovimento[]>();
      for (const n of notasDoPeriodo)
        notasDaChave.set(n.key, [...(notasDaChave.get(n.key) ?? []), n]);
      const soma = (f: (l: LinhaTela) => number) => linhasDoExcel.reduce((t, l) => t + f(l), 0);
      const difTotal = soma((l) => l.diferenca);
      await exportarComparativoExcel({
        linhas: linhasDoExcel.map((l) => ({
          codigo_auxiliar: l.codigo_auxiliar,
          nome_produto: l.nome_produto,
          marca: l.marca ?? SEM_CATEGORIA,
          tipo: l.tipo ?? SEM_CATEGORIA,
          subtipo: l.subtipo ?? SEM_CATEGORIA,
          grupo: l.grupo ?? SEM_CATEGORIA,
          valor_unitario: l.valor_unitario,
          quantidade_a: l.quantidade_a,
          remessa: l.remessa,
          venda: l.venda - (vendaOutroPorChave.get(normalizarCodigoErp(l.codigo_auxiliar)) ?? 0),
          venda_outro: vendaOutroPorChave.get(normalizarCodigoErp(l.codigo_auxiliar)) ?? 0,
          retorno: l.retorno,
          bonificacao: l.bonificacao,
          esperado: l.esperado,
          quantidade_b: l.quantidade_b,
          diferenca: l.diferenca,
          notas: contaDasNotas(notasDaChave.get(normalizarCodigoErp(l.codigo_auxiliar)) ?? []),
        })),
        rotuloA: dataA,
        rotuloB: dataB,
        tituloBandaA: anterior
          ? `Contagem ${dataA}`
          : partidaAcerto
            ? `Saldo do Ciclone em ${rotuloAnterior}`
            : `Mala vazia em ${dataA}`,
        tituloBandaB:
          totalEdicoes > 0 ? `Contagem ${dataB} (com correções não salvas)` : `Contagem ${dataB}`,
        comMovimentos: movimentoNaTela,
        comRemessas: true,
        comVendas: true,
        comRetorno: descontarRetorno,
        comBonificacao: descontarBonificacao,
        comVendaDeOutro: !!outro,
        semInicio: partidaVazia && !partidaAcerto,
        comNotas: true,
        janelaRemessa: janela,
        janelaVenda: janela,
        titulos: {
          codigo_auxiliar: 'Código',
          nome_produto: 'Produto',
          quantidade_a: anterior || partidaAcerto ? 'Tinha' : 'Início',
          remessa: `+ ${ROTULO_FLUXO.remessa}`,
          venda: `− ${ROTULO_FLUXO.venda}${outro ? ` ${primeiroNome}` : ''}`,
          venda_outro: `− ${ROTULO_FLUXO.venda} ${outro?.nome ?? ''}`,
          retorno: `− ${ROTULO_FLUXO.retorno}`,
          bonificacao: `− ${ROTULO_FLUXO.bonificacao}`,
          esperado: '= Deveria ter',
          quantidade_b: 'Contou',
          diferenca: 'Diferença',
          valor_unitario: 'Valor unit.',
          difValor: 'Diferença R$',
        },
        titulo: `Mala de ${nome} — conferência da contagem de ${dataB}`,
        resumo:
          `Deveria ter ${fmt(soma((l) => l.esperado))}, contou ${fmt(soma((l) => l.quantidade_b))}. ` +
          `Faltam ${fmt(soma((l) => Math.max(0, -l.diferenca)))} e sobram ${fmt(
            soma((l) => Math.max(0, l.diferenca))
          )}: diferença de ${comSinal(difTotal)}.`,
        subtitulo: [
          explicacao,
          recorte.length ? `Recorte: ${recorte.join(' · ')}` : 'Todas as peças',
          `Gerado em ${format(new Date(), 'dd/MM/yyyy HH:mm')}`,
        ].join('   |   '),
        nomeAba: movimentoNaTela ? 'Deveria x contou' : 'Contagens',
        nomeArquivo: `mala_${nome}_${datas}_${sufixo}.xlsx`,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível gerar o Excel.');
    } finally {
      setExportando(false);
    }
  };

  // ── XML: a contagem, só as faltas ou só as sobras ──
  const [xmlAberto, setXmlAberto] = useState<RecorteXml | null>(xmlInicial);
  /** Segue o filtro de categoria, como o Resultado: os números do arquivo são os da tela. */
  const itensDoXml = async (recorte: RecorteXml) => {
    if (recorte !== 'contagem') return itensDaDiferenca(daMarca, recorte);
    const contados = await buscarItensContados(idAtual);
    if (!temSelecao(selecao)) return contados;
    const chaves = new Set(daMarca.map((l) => normalizarCodigoErp(l.codigo_auxiliar)));
    return contados.filter((i) => chaves.has(normalizarCodigoErp(i.codigo_auxiliar)));
  };
  // Enquanto a 1ª venda não chega, a mala vazia parte de 1º de janeiro: falta e sobra
  // sairiam de um período que não é o da conta.
  const situacaoXml =
    erroMovimento || comparacao.error || periodoInvalido
      ? 'indisponivel'
      : !pronto || (partidaVazia && consultaPrimeira.isLoading)
        ? 'carregando'
        : movimentoNaTela
          ? 'pronta'
          : 'indisponivel';

  const ocupado = gravando !== null;
  /** O fluxo segue os mesmos filtros dos cartões: só os documentos das peças à mostra. */
  const notasVisiveis = useMemo(() => {
    const chaves = new Set(daMarca.map((l) => normalizarCodigoErp(l.codigo_auxiliar)));
    return notasDoPeriodo.filter((n) => chaves.has(n.key));
  }, [daMarca, notasDoPeriodo]);
  /** As notas da peça aberta na janela, na ordem em que aconteceram. */
  const notasDaPeca = useMemo(() => {
    if (!pecaAberta) return SEM_NOTAS;
    const chave = normalizarCodigoErp(pecaAberta.codigo_auxiliar);
    return notasDoPeriodo
      .filter((n) => n.key === chave)
      .sort((a, b) => a.data.localeCompare(b.data));
  }, [pecaAberta, notasDoPeriodo]);
  /** As peças da conta pela chave do ERP: o espelho da nota acha nome e marca aqui. */
  const todasPorChave = useMemo(
    () => new Map(todas.map((l) => [normalizarCodigoErp(l.codigo_auxiliar), l] as const)),
    [todas]
  );
  /** Ir à lista de peças (do espelho da nota), já recortada. */
  const irParaPecas = () =>
    requestAnimationFrame(() =>
      detalheRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    );

  /** O saldo da mala: contou − deveria. É o número grande do resultado. */
  const saldo = resumo.contou - resumo.base;
  const pctBateu = resumo.produtos > 0 ? Math.round((resumo.bateu / resumo.produtos) * 100) : 0;
  /**
   * A conta em etiquetas curtas. Desde e até sempre; vendas e retorno só quando fogem do
   * padrão, em amarelo: é o que o gestor precisa notar antes de confiar no número.
   */
  const etiquetasConta: { texto: string; mudada: boolean }[] = [
    {
      texto: anterior
        ? `Desde a contagem de ${diaLongo(anterior.data_inventario)}`
        : partidaAcerto
          ? `Desde o acerto de ${rotuloAnterior}`
          : partidaVazia && janela
            ? `Desde a mala vazia em ${dataLonga(janela.de)}`
            : 'Sem ponto de partida',
      // Fora do padrão = qualquer partida que não seja a contagem anterior (ou, sem ela,
      // a mala vazia na 1ª venda).
      mudada: partida !== (contagemAnterior ? 'anterior' : 'venda'),
    },
    {
      texto: ateHoje
        ? 'Até hoje'
        : atual
          ? `Até ${diaLongo(atual.data_inventario)}`
          : 'Até a contagem',
      mudada: ateHoje,
    },
    ...(periodo && janela
      ? [{ texto: `Notas de ${dataLonga(janela.de)} a ${dataLonga(janela.ate)}`, mudada: true }]
      : []),
    ...(vendaCarteira ? [{ texto: 'Com venda da carteira', mudada: true }] : []),
    ...(outro ? [{ texto: `Com as vendas de ${outro.nome}`, mudada: true }] : []),
    ...(!descontarRetorno ? [{ texto: 'Retorno fora da conta', mudada: true }] : []),
    ...(contarSemCategoria && semCategoria.size > 0
      ? [{ texto: 'Com itens sem categoria', mudada: true }]
      : []),
    ...(descontarBonificacao ? [{ texto: 'Descontando bonificações', mudada: true }] : []),
  ];

  return (
    <div className="space-y-6">
      {/* ── Qual contagem e qual conta ──────────────────────────────────────────
          A contagem num seletor e a conta em etiquetas de uma linha. As escolhas de
          período, venda e retorno ficam recolhidas em "Mudar a conta": o gestor pediu a
          resposta primeiro (15/12/2026); doze botões antes do primeiro número era o que
          deixava a tela "complicada". */}
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={idAtual}
                onValueChange={(id) => id !== idAtual && trocarAtual(id)}
                // Com correção não salva, trocar perderia a digitação em silêncio.
                disabled={totalEdicoes > 0}
              >
                <SelectTrigger className="w-full sm:w-72" aria-label="Contagem a conferir">
                  <SelectValue placeholder="Escolher contagem" />
                </SelectTrigger>
                <SelectContent>
                  {contagens.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {/* O status vai junto da data: no seletor fechado a contagem escolhida
                          já mostra se espera aprovação, sem um selo solto ao lado. */}
                      <span className="flex items-center gap-2">
                        <span className="tabular-nums">
                          Contagem de {diaLongo(c.data_inventario)}
                        </span>
                        <StatusInventarioBadge status={c.status} />
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {etiquetasConta.map((e) => (
                <span
                  key={e.texto}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium tabular-nums ${
                    e.mudada ? 'bg-warning-subtle text-warning-strong' : 'bg-muted text-foreground'
                  }`}
                >
                  {e.texto}
                </span>
              ))}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setAjustando((v) => !v)}
                aria-expanded={ajustando}
              >
                <SlidersHorizontal className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Mudar a conta
              </Button>
            </div>
          </div>
          {totalEdicoes > 0 && (
            <p className="text-xs text-warning-strong">
              Salve ou desfaça as correções para trocar de contagem.
            </p>
          )}

          {ajustando && (
            <div className="space-y-3 rounded-xl bg-muted/50 p-3">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Campo rotulo="Desde">
                  <Select value={partida} onValueChange={(v) => escolherPartida(v as Partida)}>
                    <SelectTrigger aria-label="Desde quando">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {contagemAnterior && (
                        <SelectItem value="anterior">
                          Contagem anterior ({diaLongo(contagemAnterior.data_inventario)})
                        </SelectItem>
                      )}
                      <SelectItem
                        value="venda"
                        disabled={consultaPrimeira.isSuccess && !primeiraVenda}
                      >
                        Mala vazia na 1ª venda
                        {primeiraVenda ? ` (${dataLonga(primeiraVenda)})` : ''}
                      </SelectItem>
                      <SelectItem
                        value="inicio"
                        disabled={consultaPrimeira.isSuccess && !primeiraRemessa}
                      >
                        Mala vazia na 1ª remessa
                        {primeiraRemessa ? ` (${dataLonga(primeiraRemessa)})` : ''}
                      </SelectItem>
                      {acertoServe && acerto && (
                        <SelectItem value="acerto">
                          Último acerto de estoque ({dataLonga(acerto.data)})
                        </SelectItem>
                      )}
                      <SelectItem value="personalizado">Outra contagem ou datas…</SelectItem>
                    </SelectContent>
                  </Select>
                </Campo>
                <Campo rotulo="Até">
                  <Select
                    value={ateHoje ? 'hoje' : 'contagem'}
                    onValueChange={(v) => setAteHoje(v === 'hoje')}
                  >
                    <SelectTrigger aria-label="Até quando">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="contagem">
                        O dia da contagem{atual ? ` (${diaLongo(atual.data_inventario)})` : ''}
                      </SelectItem>
                      <SelectItem value="hoje">Hoje</SelectItem>
                    </SelectContent>
                  </Select>
                </Campo>
                <Campo rotulo="Vendas">
                  <Select
                    value={outro ? String(outro.codigo) : vendaCarteira ? 'carteira' : 'dele'}
                    onValueChange={escolherVendas}
                  >
                    <SelectTrigger aria-label="Quais vendas">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="dele">Só as dele</SelectItem>
                      <SelectItem value="carteira">Também da carteira</SelectItem>
                      {/* Para quem seguiu vendendo com esta mala sem nota de remessa. */}
                      {outrosVendedores.length > 0 && (
                        <SelectGroup>
                          <SelectLabel>Somar também as vendas de</SelectLabel>
                          {outrosVendedores.map((v) => (
                            <SelectItem key={v.codigo} value={String(v.codigo)}>
                              {v.nome} ({v.codigo}){v.situacao === 'I' ? ', inativo' : ''}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      )}
                    </SelectContent>
                  </Select>
                </Campo>
                <Campo rotulo="Notas de retorno">
                  <Select
                    value={descontarRetorno ? 'sim' : 'nao'}
                    onValueChange={(v) => setDescontarRetorno(v === 'sim')}
                  >
                    <SelectTrigger aria-label="Notas de retorno">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sim">Descontar</SelectItem>
                      <SelectItem value="nao">Não descontar</SelectItem>
                    </SelectContent>
                  </Select>
                </Campo>
              </div>

              <div className="flex flex-wrap gap-x-8 gap-y-3">
                <CaixaDeMarcacao
                  marcado={descontarBonificacao}
                  onMarcado={setDescontarBonificacao}
                  descricao="Tira o que saiu de graça para o cliente, só de peças que passaram pela mala. Marque se saíram da mala, e não do depósito."
                >
                  Descontar bonificações
                </CaixaDeMarcacao>
                {pronto && semCategoria.size > 0 && (
                  <CaixaDeMarcacao
                    marcado={contarSemCategoria}
                    onMarcado={setContarSemCategoria}
                    descricao={`${pecas(semCategoria.size)} de notas antigas, com código que não identifica o óculos.`}
                  >
                    Contar itens sem categoria
                  </CaixaDeMarcacao>
                )}
              </div>

              {partida === 'personalizado' && (
                <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
                  <Campo rotulo="Partindo da contagem de">
                    <SeletorContagem
                      valor={idAnterior}
                      opcoes={candidatasAnterior}
                      onValor={setIdAnterior}
                      rotulo="Contagem de partida"
                      desabilitado={totalEdicoes > 0}
                      comMalaVazia
                    />
                  </Campo>
                  {janela && (
                    <Campo rotulo="Notas de">
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          type="date"
                          aria-label="Período: de"
                          value={janela.de}
                          onChange={(e) => setPeriodo({ de: e.target.value, ate: janela.ate })}
                          className="w-40 tabular-nums"
                        />
                        <span className="text-sm text-muted-foreground">até</span>
                        <Input
                          type="date"
                          aria-label="Período: até"
                          value={janela.ate}
                          onChange={(e) => setPeriodo({ de: janela.de, ate: e.target.value })}
                          className="w-40 tabular-nums"
                        />
                        {periodo && (
                          <Button variant="ghost" onClick={() => setPeriodo(null)}>
                            <RotateCcw className="mr-1.5 h-4 w-4" />
                            Datas automáticas
                          </Button>
                        )}
                      </div>
                    </Campo>
                  )}
                </div>
              )}

              {/* A conta em português: mora aqui, e não solta na página, porque só quem
                  mexe nas premissas precisa ler o que elas fazem. */}
              <p
                className={`flex items-start gap-2 rounded-xl p-3 text-sm ${
                  periodoInvalido
                    ? 'bg-destructive-subtle text-destructive-strong'
                    : 'bg-info-subtle text-info-strong'
                }`}
              >
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{explicacao}</span>
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {comMovimento && pedidosAbertos.length > 0 && (
        <Alert variant="info">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {pedidosAbertos.length === 1 ? 'Há 1 pedido' : `Há ${pedidosAbertos.length} pedidos`}{' '}
              de {primeiroNome} sem nota no período (
              {pedidosAbertos
                .map(
                  (p) =>
                    `${p.tipo === 'remessa' ? 'remessa' : 'venda'} ${p.pedido}${
                      considerados.has(chavePedido(p.empresa, p.pedido)) ? ', contando' : ''
                    }`
                )
                .join(' · ')}
              ). Só conta na conferência o pedido marcado.
            </span>
            <Button variant="outline" size="sm" asChild>
              <Link to="/pedidos-abertos">Pedidos em aberto</Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {comMovimento && consultaAbertos.isError && (
        <Alert variant="warning">
          <AlertDescription>
            Não deu para ler os pedidos sem nota agora. A conta abaixo usa só as notas.
          </AlertDescription>
        </Alert>
      )}

      {comparacao.error && (
        <Alert variant="destructive">
          <AlertDescription>
            Não foi possível carregar as contagens: {comparacao.error.message}
          </AlertDescription>
        </Alert>
      )}

      {erroMovimento && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>Não foi possível buscar remessas e vendas no ERP: {erroMovimento.message}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (consultaRegras.isError) void consultaRegras.refetch();
                if (consultaMov.isError) void consultaMov.refetch();
                if (consultaMovOutro.isError) void consultaMovOutro.refetch();
                if (consultaBonificacao.isError) void consultaBonificacao.refetch();
              }}
            >
              Tentar de novo
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* ── O resultado e a decisão ─────────────────────────────────────────────
          A pergunta "a mala está certa?" respondida num número só, e o botão de aprovar
          ao lado dele: quem lê o resultado decide ali mesmo. */}
      <Card>
        <CardContent className="flex flex-col gap-6 p-5 lg:flex-row lg:items-center lg:gap-10">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Resultado
              {temSelecao(selecao) ? ` · ${valoresDaSelecao(selecao).join(' · ')}` : ''}
            </p>
            {!pronto ? (
              <div className="mt-2 space-y-2">
                <div className="h-10 w-48 animate-pulse rounded-lg bg-muted" />
                <div className="h-4 w-56 animate-pulse rounded bg-muted" />
              </div>
            ) : !temBase ? (
              <p className="mt-1 text-4xl font-extrabold tracking-tight text-muted-foreground">—</p>
            ) : (
              <>
                <p
                  className={`mt-1 text-4xl font-extrabold tabular-nums tracking-tight ${
                    saldo < 0
                      ? 'text-destructive-strong'
                      : saldo > 0
                        ? 'text-warning-strong'
                        : 'text-success-strong'
                  }`}
                >
                  {saldo < 0
                    ? `Faltam ${fmt(-saldo)}`
                    : saldo > 0
                      ? `Sobram ${fmt(saldo)}`
                      : 'Bateu tudo'}
                </p>
                <p className="mt-1 text-sm tabular-nums text-muted-foreground">
                  {saldo !== 0 && 'unidades · '}contou {fmt(resumo.contou)}, deveria ter{' '}
                  {fmt(resumo.base)}
                  {resumo.valorFalta > 0 && (
                    <>
                      {' · '}
                      <strong className="text-foreground">{reais(resumo.valorFalta)}</strong> em
                      falta
                    </>
                  )}
                </p>
              </>
            )}
          </div>

          <div className="min-w-0 lg:w-56">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Bateu
            </p>
            {!pronto ? (
              <div className="mt-2 h-10 w-24 animate-pulse rounded-lg bg-muted" />
            ) : (
              <>
                <p className="mt-1 text-4xl font-extrabold tabular-nums tracking-tight">
                  {temBase && resumo.produtos > 0 ? `${pctBateu}%` : '—'}
                </p>
                {temBase && resumo.produtos > 0 && (
                  <>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-destructive-subtle">
                      <div className="h-full bg-success" style={{ width: `${pctBateu}%` }} />
                    </div>
                    <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                      {fmt(resumo.bateu)} de {pecas(resumo.produtos)}
                    </p>
                  </>
                )}
              </>
            )}
          </div>

          <div className="flex flex-col gap-2 lg:w-64">
            {atual && editavel ? (
              <>
                <Button onClick={aprovar} disabled={ocupado || !pronto}>
                  {gravando === 'aprovar' ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="mr-2 h-4 w-4" />
                  )}
                  {totalEdicoes > 0 ? 'Salvar correções e aprovar' : 'Aprovar contagem'}
                </Button>
                {totalEdicoes > 0 && (
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      className="flex-1"
                      onClick={salvar}
                      disabled={ocupado}
                    >
                      {gravando === 'salvar' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Só salvar ({totalEdicoes})
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={desfazerCorrecoes}
                      disabled={ocupado}
                      aria-label="Desfazer correções"
                      title="Desfazer correções"
                    >
                      <Undo2 className="h-4 w-4" />
                    </Button>
                  </div>
                )}
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => setDevolvendo(true)}
                    disabled={ocupado}
                  >
                    <RotateCcw className="mr-2 h-4 w-4" />
                    Devolver para recontar
                  </Button>
                  <MaisAcoes atual={atual} onDesfazer={() => setRevertendo(true)} />
                </div>
              </>
            ) : atual ? (
              <div className="flex gap-2">
                {atual.status === 'aprovado' ? (
                  <Button className="flex-1" onClick={onAprovada}>
                    Repor a mala
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                ) : (
                  <span className="flex-1" />
                )}
                <MaisAcoes atual={atual} onDesfazer={() => setRevertendo(true)} />
              </div>
            ) : null}
            {atual && (
              <Button
                variant="outline"
                onClick={() => setXmlAberto('contagem')}
                // O XML sai do que está gravado: com correção pendente, sairia outro número.
                disabled={ocupado || totalEdicoes > 0}
                title={totalEdicoes > 0 ? 'Salve ou desfaça as correções antes' : undefined}
              >
                <FileCode className="mr-2 h-4 w-4" />
                Gerar XML
              </Button>
            )}
            {pronto && temBase && comMovimento && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" className="flex-1" onClick={gerarExtrato}>
                  <FileText className="mr-2 h-4 w-4" />
                  Extrato para o vendedor
                </Button>
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={enviarAoVendedor}
                  disabled={enviarExtrato.isPending}
                >
                  {enviarExtrato.isPending ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="mr-2 h-4 w-4" />
                  )}
                  Enviar ao app do vendedor
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {xmlAberto && atual && (
        <DialogGerarXml
          codigoVendedor={codigo}
          nomeVendedor={nome}
          dataInventario={atual.data_inventario}
          status={atual.status}
          recorteInicial={xmlAberto}
          itensDe={itensDoXml}
          periodo={
            janela && !periodoInvalido
              ? `${dataLonga(janela.de)} a ${dataLonga(janela.ate)}${
                  partidaAcerto ? `, partindo do saldo do Ciclone em ${rotuloAnterior}` : ''
                }`
              : undefined
          }
          // Sempre dito, mesmo sem vendedor somado: a falta de aviso não provaria nada.
          vendas={`${nome} (${codigo})${
            outro
              ? ` e ${outro.nome} (${outro.codigo})`
              : vendaCarteira
                ? ' e as de outros vendedores a clientes dele'
                : ''
          }${descontarBonificacao ? ', mais as bonificacoes' : ''}`}
          filtro={temSelecao(selecao) ? valoresDaSelecao(selecao).join(', ') : undefined}
          situacaoConta={situacaoXml}
          onFechar={() => setXmlAberto(null)}
        />
      )}

      <PerguntaRepresentante nome={nome} telefone={telefone} perguntas={perguntas} />

      {retornoDepois > 0 && (
        <Alert variant="info">
          <AlertDescription>
            <p className="font-semibold tabular-nums">
              Retorno depois da contagem: {fmt(retornoDepois)}{' '}
              {retornoDepois === 1 ? 'unidade' : 'unidades'}
            </p>
            <p className="text-sm">
              A nota saiu depois de {rotuloAtual} e entra na próxima conferência. Se a peça voltou
              antes da nota, ela aparece aqui como falta.
            </p>
            {notasRetornoDepois.length > 0 && (
              <p className="text-sm tabular-nums">
                {notasRetornoDepois.length === 1 ? 'Nota' : 'Notas'}:{' '}
                {notasRetornoDepois
                  .map(
                    (n) =>
                      `${n.nota} (${diaDaNota(n.data)}, loja ${n.loja}, ${fmt(n.quantidade)} un)`
                  )
                  .join(' · ')}
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}

      {/* ── A conta ─────────────────────────────────────────────────────────────
          A DRE da mala: Recebeu − Vendeu − Devolveu = Deveria ter, contra o que contou,
          com uma coluna por marca. Clicar na marca filtra a página; numa nota, as peças. */}
      <Card>
        <CardContent className="space-y-3 p-5">
          <h2 className="text-lg font-semibold">A conta</h2>
          {!pronto ? (
            <TableSkeleton columns={5} rows={7} />
          ) : !temBase ? (
            <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
              Escolha em "Mudar a conta" de onde ela parte: uma contagem anterior ou a mala vazia.
            </p>
          ) : (
            <DreDaMala
              linhas={daMarca.map(comEdicao)}
              itens={notasVisiveis}
              situacaoNotas={situacaoNotas}
              onBuscarNotas={buscarNotasDeNovo}
              comMovimento={movimentoNaTela}
              rotuloPartida={
                partidaAcerto
                  ? `Tinha no Ciclone em ${rotuloAnterior}`
                  : partidaVazia
                    ? 'Mala vazia no início'
                    : `Tinha em ${rotuloAnterior}`
              }
              rotuloAtual={rotuloAtual}
              retornoForaDaConta={!descontarRetorno}
              comBonificacao={descontarBonificacao}
              tipo="todos"
              marcasAtivas={selecao.marca ?? []}
              onMarca={(m) => {
                // Clicar na coluna liga ou desliga aquela marca, como a caixa do filtro.
                const atuais = selecao.marca ?? [];
                const novas = atuais.includes(m) ? atuais.filter((x) => x !== m) : [...atuais, m];
                setSelecao({ ...SELECAO_VAZIA, marca: novas.length ? novas : null });
              }}
              onDocumento={setNotaAberta}
            />
          )}
        </CardContent>
      </Card>

      {/* ── As peças ────────────────────────────────────────────────────────────
          Abre no que falta, que é o que custa. Só as colunas que decidem (deveria, contou,
          diferença); a conta de cada peça e as notas dela abrem numa janela. */}
      <div ref={detalheRef} className="scroll-mt-4">
        <Card>
          <CardContent className="space-y-4 p-5">
            {/* Três camadas, sempre na mesma ordem: o QUÊ (aba), de QUAL marca, e a linha
                que diz o que está à mostra. Busca e Excel ficam com o título, fora do caminho. */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-lg font-semibold">Peças</h2>
              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:w-64 sm:flex-none">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Código, peça ou nota"
                    aria-label="Buscar código, peça ou nota"
                    className="pl-9"
                  />
                </div>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={exportar}
                  disabled={!pronto || exportando || todas.length === 0}
                  aria-label="Baixar em Excel"
                  title="Baixar em Excel"
                >
                  {exportando ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                </Button>
              </div>
            </div>

            {editavel && <AdicionarPeca onAdicionar={adicionarPeca} desativado={ocupado} />}

            <div className="space-y-2.5">
              {/* Dois menus de caixas de marcar, lado a lado: a SITUAÇÃO da peça na conta
                  e a CATEGORIA do produto (Marca › Tipo › Subtipo › Grupo, encadeados). */}
              <div className="flex flex-wrap items-center gap-2">
                <FiltroSituacao
                  oferecidas={situacoesOferecidas}
                  marcadas={situacoesAtivas}
                  contagem={pronto ? porSituacao : null}
                  onMarcadas={setSituacoes}
                />
                <FiltroCategorias
                  linhas={naSituacao}
                  selecao={selecao}
                  onSelecao={setSelecao}
                  comSeparador={false}
                />
              </div>

              {pronto && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/50 px-3 py-2 text-sm tabular-nums">
                  <span>
                    <strong>{pecas(somaLista.pecas)}</strong>
                    {temSelecao(selecao) && (
                      <span className="text-muted-foreground">
                        {' '}
                        de {valoresDaSelecao(selecao).join(' · ')}
                      </span>
                    )}
                    {notaFiltro && (
                      <span className="text-muted-foreground">
                        {' '}
                        da {tituloDocumento(notaFiltro).toLowerCase()}
                      </span>
                    )}
                    {busca && <span className="text-muted-foreground"> com "{busca}"</span>}
                    {/* Sempre "N pçs | M und": o número de peças sozinho ao lado das
                        unidades da conta parecia não bater (Erick, 15/12/2026). */}
                    {somaLista.faltam > 0 && (
                      <span className="text-destructive-strong">
                        {' · '}faltam {fmt(somaLista.pecasFaltam)} pçs | {fmt(somaLista.faltam)} und
                      </span>
                    )}
                    {somaLista.sobram > 0 && (
                      <span className="text-warning-strong">
                        {' · '}sobram {fmt(somaLista.pecasSobram)} pçs | {fmt(somaLista.sobram)} und
                      </span>
                    )}
                    {somaLista.faltam > 0 && somaLista.sobram > 0 && (
                      // O saldo é o número da linha "Diferença" da conta: é por ele que se vê
                      // que a lista e a conta batem.
                      <span className="font-semibold">
                        {' · '}saldo {comSinal(somaLista.sobram - somaLista.faltam)} und
                      </span>
                    )}
                    {somaLista.valor > 0 && (
                      <span className="text-muted-foreground">
                        {' · '}
                        {reais(somaLista.valor)} em falta
                      </span>
                    )}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {filtroMexido && (
                      <Button variant="ghost" size="sm" onClick={limparFiltros}>
                        <X className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        Limpar filtros
                      </Button>
                    )}
                    {/* Só com movimento na tela: sem ele, "deveria ter" é só a contagem
                        anterior, e copiá-la em massa apagaria a contagem nova. */}
                    {editavel && movimentoNaTela && emMassa.linhas.length > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setConfirmandoMassa(true)}
                        disabled={ocupado}
                      >
                        <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        Usar o que deveria ter ({fmt(emMassa.linhas.length)})
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {!pronto ? (
              <div className="space-y-2">
                {carregandoMovimento && (
                  <p className="text-xs text-muted-foreground">
                    Buscando remessas, vendas e retornos no ERP…
                  </p>
                )}
                <TableSkeleton columns={4} rows={8} />
              </div>
            ) : paginacao.totalItems === 0 ? (
              <div className="flex flex-col items-center gap-3 py-10 text-center">
                <Check className="h-11 w-11 text-muted-foreground/50" />
                <p className="text-sm text-muted-foreground">
                  {busca
                    ? 'Nada encontrado com essa busca.'
                    : situacoesAtivas.length > 0
                      ? `Nenhuma peça em: ${situacoesAtivas.map((x) => ROTULO_SITUACAO[x].toLowerCase()).join(', ')}.`
                      : 'Nenhuma peça nesta conta.'}
                </p>
                {busca ? (
                  <Button variant="outline" onClick={() => setBusca('')}>
                    Limpar busca
                  </Button>
                ) : situacoesAtivas.length > 0 && todas.length > 0 ? (
                  <Button variant="outline" onClick={() => setSituacoes([])}>
                    Ver todas
                  </Button>
                ) : null}
              </div>
            ) : isMobile ? (
              <ul className="space-y-2">
                {paginacao.paginatedData.map((original) => (
                  <CartaoLinha
                    key={original.codigo_auxiliar}
                    linha={comEdicao(original)}
                    editada={edicoes[original.codigo_auxiliar] !== undefined}
                    editavel={editavel}
                    onEditar={(v) => editar(original, v)}
                    onAbrir={() => setPecaAberta(original)}
                    comMovimento={movimentoNaTela}
                  />
                ))}
              </ul>
            ) : (
              <div className="overflow-hidden rounded-xl border border-border/80">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs uppercase tracking-wider">
                    <tr>
                      <CabecalhoOrdenavel
                        rotulo="Peça"
                        campo="produto"
                        ordenacao={ordem}
                        onOrdenar={onOrdenar}
                      />
                      <CabecalhoOrdenavel
                        rotulo={movimentoNaTela ? 'Deveria ter' : `Tinha ${rotuloAnterior}`}
                        campo="deveria"
                        ordenacao={ordem}
                        onOrdenar={onOrdenar}
                        alinhamento="right"
                      />
                      <CabecalhoOrdenavel
                        rotulo={`Contou ${rotuloAtual}`}
                        campo="contou"
                        ordenacao={ordem}
                        onOrdenar={onOrdenar}
                        alinhamento="right"
                      />
                      <CabecalhoOrdenavel
                        rotulo="Diferença"
                        campo="diferenca"
                        ordenacao={ordem}
                        onOrdenar={onOrdenar}
                        alinhamento="right"
                      />
                    </tr>
                  </thead>
                  <tbody>
                    {paginacao.paginatedData.map((original) => {
                      const l = comEdicao(original);
                      const editada = edicoes[l.codigo_auxiliar] !== undefined;
                      return (
                        <tr
                          key={l.codigo_auxiliar}
                          className={`border-t border-border/60 ${
                            editada ? 'bg-info-subtle' : 'hover:bg-muted/30'
                          }`}
                        >
                          <td className="px-4 py-3">
                            <BotaoPeca linha={l} onAbrir={() => setPecaAberta(original)} />
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums">
                            {fmt(l.esperado)}
                          </td>
                          <td className="px-4 py-2 text-right">
                            {editavel ? (
                              <CampoContou
                                linha={l}
                                onEditar={(v) => editar(original, v)}
                                usarEsperado={movimentoNaTela}
                              />
                            ) : (
                              <span className="font-semibold tabular-nums">
                                {fmt(l.quantidade_b)}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Diferenca valor={l.diferenca} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {pronto && paginacao.totalItems > 0 && (
              <Pagination
                currentPage={paginacao.currentPage}
                totalPages={paginacao.totalPages}
                itemsPerPage={paginacao.itemsPerPage}
                totalItems={paginacao.totalItems}
                startIndex={paginacao.startIndex}
                endIndex={paginacao.endIndex}
                onPageChange={paginacao.onPageChange}
                onItemsPerPageChange={paginacao.onItemsPerPageChange}
                unidade="peças"
              />
            )}
          </CardContent>
        </Card>
      </div>

      {/* O espelho da nota clicada na conta: cabeçalho e itens, como o gestor vê no Ciclone.
          Janela, e não outra página; "Ver estas peças na lista" leva ao fim da página com a
          lista recortada na nota. */}
      <Dialog open={!!notaAberta} onOpenChange={(v) => !v && setNotaAberta(null)}>
        <DialogContent className="max-w-3xl sm:max-w-3xl">
          {notaAberta && (
            <EspelhoNota
              doc={notaAberta}
              itens={itensDa(notaAberta)}
              linhaDe={(key) => todasPorChave.get(key)}
              onVerNaLista={() => {
                setNotaFiltro(notaAberta);
                setBusca('');
                setSelecao(SELECAO_VAZIA);
                // A nota pode ser só de peças que bateram: em "Falta" viria vazia.
                setSituacoes([]);
                setNotaAberta(null);
                irParaPecas();
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* A peça aberta: a conta dela linha por linha e as notas que a mexeram. Janela, e não
          outra página, para o gestor não perder o lugar na lista. */}
      <Dialog open={!!pecaAberta} onOpenChange={(v) => !v && setPecaAberta(null)}>
        <DialogContent className="max-w-lg">
          {pecaAberta && (
            <DetalhePeca
              linha={comEdicao(pecaAberta)}
              notas={notasDaPeca}
              comMovimento={movimentoNaTela}
              rotuloAnterior={
                partidaAcerto
                  ? `Tinha no Ciclone em ${rotuloAnterior}`
                  : partidaVazia
                    ? 'Mala vazia'
                    : `Contou ${rotuloAnterior}`
              }
              rotuloAtual={rotuloAtual}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={confirmandoMassa} onOpenChange={setConfirmandoMassa}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Usar o que deveria ter nas peças à mostra?</DialogTitle>
            <DialogDescription>
              O "Contou" de {pecas(emMassa.linhas.length)} vira o "Deveria ter". Peça que você já
              corrigiu à mão fica como está. Nada é gravado até salvar.
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-2 text-sm tabular-nums">
            {emMassa.falta.pecas > 0 && (
              <li className="rounded-xl bg-destructive-subtle p-3">
                <p className="font-semibold text-destructive-strong">
                  Aceitar a falta: {pecasEUnidades(emMassa.falta.pecas, emMassa.falta.unidades)}
                </p>
                <p className="text-muted-foreground">
                  {reais(emMassa.falta.valor)} deixam de aparecer como falta. Faça isso só se a peça
                  está mesmo na mala e não foi bipada.
                </p>
              </li>
            )}
            {emMassa.sobra.pecas > 0 && (
              <li className="rounded-xl bg-warning-subtle p-3">
                <p className="font-semibold text-warning-strong">
                  Tirar a sobra: {pecasEUnidades(emMassa.sobra.pecas, emMassa.sobra.unidades)}
                </p>
                <p className="text-muted-foreground">
                  A contagem baixa para o que a conta diz que a mala tem.
                </p>
              </li>
            )}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmandoMassa(false)}>
              Cancelar
            </Button>
            <Button onClick={aplicarEmMassa}>Corrigir {pecas(emMassa.linhas.length)}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={devolvendo} onOpenChange={(v) => !ocupado && setDevolvendo(v)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Devolver para recontar</DialogTitle>
            <DialogDescription>
              {nome} vai ver este recado no app e poderá corrigir a contagem.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="Ex.: confira os modelos da marca X, faltaram várias peças."
            aria-label="O que o representante precisa recontar"
            rows={4}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setDevolvendo(false)} disabled={ocupado}>
              Cancelar
            </Button>
            <Button onClick={devolver} disabled={ocupado || !motivo.trim()}>
              {gravando === 'devolver' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Devolver
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={revertendo} onOpenChange={(v) => !ocupado && setRevertendo(v)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Desfazer a aprovação?</DialogTitle>
            <DialogDescription>
              A contagem de {atual ? diaLongo(atual.data_inventario) : ''} volta a esperar
              aprovação. Nada é apagado; dá para aprovar de novo depois.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevertendo(false)} disabled={ocupado}>
              Cancelar
            </Button>
            <Button onClick={reverter} disabled={ocupado}>
              {gravando === 'reverter' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Desfazer aprovação
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const MALA_VAZIA = '__mala_vazia__';

/**
 * Campo de bipe da conferência. O leitor físico emula teclado e manda Enter no fim
 * (os vendedores e a loja usam um), então o formulário é a captura principal: bipou,
 * entrou, o campo limpa e continua focado para o próximo.
 */
function AdicionarPeca({
  onAdicionar,
  desativado,
}: {
  onAdicionar: (codigo: string) => Promise<void>;
  desativado: boolean;
}) {
  const [codigo, setCodigo] = useState('');
  const [buscando, setBuscando] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    const lido = codigo.trim();
    if (!lido || buscando) return;
    setBuscando(true);
    try {
      await onAdicionar(lido);
      setCodigo('');
    } finally {
      setBuscando(false);
      campo.current?.focus();
    }
  };
  return (
    <form
      onSubmit={enviar}
      className="flex flex-col gap-2 rounded-xl bg-muted/50 p-3 sm:flex-row sm:items-center"
    >
      <label htmlFor="adicionar-peca" className="text-sm font-medium sm:w-36">
        Adicionar peça
      </label>
      <div className="flex flex-1 gap-2">
        <Input
          id="adicionar-peca"
          ref={campo}
          value={codigo}
          onChange={(e) => setCodigo(e.target.value)}
          placeholder="Bipe ou digite o código"
          autoComplete="off"
          disabled={desativado}
          className="flex-1"
        />
        <Button type="submit" variant="outline" disabled={desativado || buscando || !codigo.trim()}>
          {buscando ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
          )}
          Adicionar
        </Button>
      </div>
    </form>
  );
}

/**
 * Ponto de partida padrão da conferência: a contagem imediatamente anterior à conferida
 * (a lista vem da mais recente para a mais antiga, como em `candidatasAnterior`). Sem
 * nenhuma anterior, a mala vazia — que cai na 1ª venda por causa do `inicioPor`.
 */
function partidaPadrao(
  contagens: readonly { id: string; data_inventario: string }[],
  idAtual: string
): string {
  const atual = contagens.find((c) => c.id === idAtual);
  if (!atual) return MALA_VAZIA;
  return contagens.find((c) => c.data_inventario < atual.data_inventario)?.id ?? MALA_VAZIA;
}

/** "Nota fiscal 15424", "Nota de entrada 1132", "Pedido 3021 (sem nota)". */
function tituloDocumento(doc: Documento): string {
  if (doc.nota.startsWith('Ped.')) return `Pedido ${doc.nota.replace(/^Ped\.\s*/, '')} (sem nota)`;
  return doc.tipo === 'retorno' ? `Nota de entrada ${doc.nota}` : `Nota fiscal ${doc.nota}`;
}

/**
 * O espelho da nota: o cabeçalho que o gestor confere no Ciclone (pedido, cliente, operação)
 * e os itens com quantidade e valor DA NOTA. Campo que o gateway não mandou some, não vira
 * traço: o retorno (nota de entrada) não tem pedido nem valor.
 */
function EspelhoNota({
  doc,
  itens,
  linhaDe,
  onVerNaLista,
}: {
  doc: Documento;
  itens: readonly NotaDoMovimento[];
  linhaDe: (key: string) => LinhaTela | undefined;
  onVerNaLista: () => void;
}) {
  const c = doc.cabecalho;
  const linhas = [...itens].sort(
    (a, b) => b.quantidade - a.quantidade || a.key.localeCompare(b.key)
  );
  const temValor = linhas.some((n) => n.valor != null);
  const totalQtd = linhas.reduce((s, n) => s + n.quantidade, 0);
  const totalValor = linhas.reduce((s, n) => s + (n.valor ?? 0), 0);
  const campos: [string, string | null | undefined][] = [
    ['Pedido', doc.pedido != null && !doc.nota.startsWith('Ped.') ? String(doc.pedido) : null],
    ['Tipo de pedido', c.tipo_pedido],
    ['Cliente', doc.cliente ? `${doc.cliente}${c.cliente_uf ? ` · ${c.cliente_uf}` : ''}` : null],
    ['Vendedor', c.vendedor],
    ['Data', diaLongo(`${doc.data}T12:00:00`)],
    ['Loja', String(doc.loja)],
    ['Operação', c.operacao],
    ['CFOP', c.cfop],
  ];
  return (
    <>
      <DialogHeader>
        <DialogTitle className="pr-6 tabular-nums">
          {tituloDocumento(doc)}
          {c.serie ? (
            <span className="font-normal text-muted-foreground"> · série {c.serie}</span>
          ) : null}
        </DialogTitle>
        <DialogDescription title={NOME_CICLONE[doc.tipo]}>
          {ROTULO_FLUXO[doc.tipo]}
        </DialogDescription>
      </DialogHeader>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-border/80 p-4 text-sm sm:grid-cols-3">
        {campos
          .filter(([, v]) => v)
          .map(([rotulo, valor]) => (
            <div key={rotulo} className="min-w-0">
              <dt className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {rotulo}
              </dt>
              <dd className="mt-0.5 break-words tabular-nums" title={valor ?? undefined}>
                {valor}
              </dd>
            </div>
          ))}
      </dl>

      <div className="max-h-[45vh] overflow-auto rounded-xl border border-border/80">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-muted text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-semibold">Item</th>
              <th className="px-3 py-2 text-right font-semibold">Qtd</th>
              {temValor && <th className="px-3 py-2 text-right font-semibold">Valor</th>}
            </tr>
          </thead>
          <tbody>
            {linhas.map((n) => {
              const l = linhaDe(n.key);
              return (
                <tr key={n.key} className="border-t border-border/60">
                  <td className="px-3 py-2">
                    <span className="block font-mono text-xs text-muted-foreground">
                      {l?.codigo_auxiliar ?? n.key}
                      {l?.marca ? ` · ${l.marca}` : ''}
                    </span>
                    <span className="line-clamp-1">{l?.nome_produto ?? '—'}</span>
                  </td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">
                    {fmt(n.quantidade)}
                  </td>
                  {temValor && (
                    <td className="px-3 py-2 text-right tabular-nums">
                      {n.valor != null ? reaisNota(n.valor) : ''}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border bg-muted/40 font-semibold">
              <td className="px-3 py-2">Total · {pecas(linhas.length)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{fmt(totalQtd)}</td>
              {temValor && (
                <td className="px-3 py-2 text-right tabular-nums">{reaisNota(totalValor)}</td>
              )}
            </tr>
          </tfoot>
        </table>
      </div>

      <DialogFooter>
        <Button onClick={onVerNaLista}>
          Ver estas peças na lista
          <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * A situação da peça na conta, em caixas de marcar: o mesmo desenho do `FiltroCategorias`
 * para os dois menus lerem como um par. Cada opção diz peças E unidades — as unidades são
 * as da conta lá em cima, e é por elas que o gestor confere que os números batem.
 */
function FiltroSituacao({
  oferecidas,
  marcadas,
  contagem,
  onMarcadas,
}: {
  oferecidas: readonly Situacao[];
  marcadas: readonly Situacao[];
  /** `null` enquanto a conta carrega: número sem conta pronta seria mentira. */
  contagem: Record<Situacao, { pecas: number; unidades: number }> | null;
  onMarcadas: (s: readonly Situacao[]) => void;
}) {
  const resumo =
    marcadas.length === 0
      ? 'Todas'
      : marcadas.length <= 2
        ? marcadas.map((x) => ROTULO_SITUACAO[x]).join(', ')
        : `${marcadas.length} marcadas`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          aria-label={`Situação: ${resumo}`}
          className="w-full justify-between font-normal sm:w-56 border-primary/60"
        >
          <span className="truncate">
            <span className="text-muted-foreground">Situação: </span>
            {resumo}
          </span>
          <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuItem onSelect={() => onMarcadas([])}>Todas as peças</DropdownMenuItem>
        <DropdownMenuSeparator />
        {oferecidas.map((x) => (
          <DropdownMenuCheckboxItem
            key={x}
            checked={marcadas.includes(x)}
            // Sem isto o menu fecha a cada caixa marcada.
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(ligado) =>
              onMarcadas(ligado ? [...marcadas, x] : marcadas.filter((m) => m !== x))
            }
          >
            <span className="min-w-0 truncate">{ROTULO_SITUACAO[x]}</span>
            {contagem && (
              <span className="ml-auto pl-3 tabular-nums text-muted-foreground">
                {fmt(contagem[x].pecas)} pçs | {fmt(contagem[x].unidades)} und
              </span>
            )}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Ações raras da contagem, fora do caminho: desfazer aprovação, juntar ou excluir. */
function MaisAcoes({ atual, onDesfazer }: { atual: InventarioOpcao; onDesfazer: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" aria-label="Mais ações da contagem">
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {atual.status === 'aprovado' && (
          <DropdownMenuItem onSelect={onDesfazer}>
            <Undo2 className="mr-2 h-4 w-4" />
            Desfazer aprovação
          </DropdownMenuItem>
        )}
        {/* Juntar contagens em partes e excluir contagem são raros e destrutivos:
            continuam na tela completa, que já tem as travas. */}
        <DropdownMenuItem asChild>
          <Link to={`/conferencia?inventario=${atual.id}`}>Juntar ou excluir contagens</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Campo({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {rotulo}
      </p>
      {children}
    </div>
  );
}

function SeletorContagem({
  valor,
  opcoes,
  onValor,
  rotulo,
  desabilitado,
  comMalaVazia,
}: {
  valor: string;
  opcoes: InventarioOpcao[];
  onValor: (id: string) => void;
  rotulo: string;
  desabilitado?: boolean;
  /** Oferece "Mala vazia" como ponto de partida, no fim da lista. */
  comMalaVazia?: boolean;
}) {
  return (
    <Select value={valor} onValueChange={onValor} disabled={desabilitado}>
      <SelectTrigger
        className="md:w-64"
        aria-label={rotulo}
        title={desabilitado ? 'Salve ou desfaça as correções antes de trocar' : undefined}
      >
        <SelectValue placeholder="Escolher" />
      </SelectTrigger>
      <SelectContent>
        {opcoes.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {diaLongo(o.data_inventario)} · {rotuloStatusInventario(o.status)}
          </SelectItem>
        ))}
        {comMalaVazia && <SelectItem value={MALA_VAZIA}>Mala vazia (começa do zero)</SelectItem>}
      </SelectContent>
    </Select>
  );
}

/** Código e nome da peça; o clique abre a conta dela. */
function BotaoPeca({ linha: l, onAbrir }: { linha: LinhaTela; onAbrir: () => void }) {
  return (
    <button
      type="button"
      onClick={onAbrir}
      className="block max-w-full text-left hover:text-primary"
      aria-label={`Ver a conta e as notas de ${l.codigo_auxiliar}`}
    >
      <span className="block font-mono text-xs text-muted-foreground">
        {l.codigo_auxiliar}
        {l.marca ? ` · ${l.marca}` : ''}
      </span>
      <span className="line-clamp-1 underline-offset-2 hover:underline">{l.nome_produto}</span>
    </button>
  );
}

/** A janela da peça: a conta dela, do jeito que o gerente faria no papel, e as notas. */
function DetalhePeca({
  linha: l,
  notas,
  comMovimento,
  rotuloAnterior,
  rotuloAtual,
}: {
  linha: LinhaTela;
  notas: readonly NotaDoMovimento[];
  comMovimento: boolean;
  rotuloAnterior: string;
  rotuloAtual: string;
}) {
  const passos: {
    sinal: string;
    rotulo: string;
    valor: number;
    forte?: boolean;
    dica?: string;
  }[] = [
    { sinal: '', rotulo: rotuloAnterior, valor: l.quantidade_a },
    ...(comMovimento
      ? [
          {
            sinal: '+',
            rotulo: ROTULO_FLUXO.remessa,
            valor: l.remessa,
            dica: NOME_CICLONE.remessa,
          },
          { sinal: '−', rotulo: ROTULO_FLUXO.venda, valor: l.venda, dica: NOME_CICLONE.venda },
          {
            sinal: '−',
            rotulo: ROTULO_FLUXO.retorno,
            valor: l.retorno,
            dica: NOME_CICLONE.retorno,
          },
          ...(l.bonificacao
            ? [
                {
                  sinal: '−',
                  rotulo: ROTULO_FLUXO.bonificacao,
                  valor: l.bonificacao,
                  dica: NOME_CICLONE.bonificacao,
                },
              ]
            : []),
          { sinal: '=', rotulo: 'Deveria ter', valor: l.esperado, forte: true },
        ]
      : []),
    { sinal: '', rotulo: `Contou ${rotuloAtual}`, valor: l.quantidade_b, forte: true },
  ];
  return (
    <>
      <DialogHeader>
        <DialogTitle className="pr-6">{l.nome_produto}</DialogTitle>
        <DialogDescription className="font-mono">
          {l.codigo_auxiliar}
          {l.marca ? ` · ${l.marca}` : ''}
        </DialogDescription>
      </DialogHeader>
      <table className="w-full text-sm">
        <tbody>
          {passos.map((p) => (
            <tr key={p.rotulo} className="border-b border-border/60">
              <td className="w-8 py-2 font-mono text-muted-foreground">{p.sinal}</td>
              <td className={`py-2 ${p.forte ? 'font-semibold' : ''}`} title={p.dica}>
                {p.rotulo}
              </td>
              <td className={`py-2 text-right tabular-nums ${p.forte ? 'font-semibold' : ''}`}>
                {fmt(p.valor)}
              </td>
            </tr>
          ))}
          <tr>
            <td className="w-8 py-2" />
            <td className="py-2 font-semibold">Diferença</td>
            <td className="py-2 text-right">
              <Diferenca valor={l.diferenca} />
            </td>
          </tr>
        </tbody>
      </table>
      {comMovimento && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Notas no período
          </p>
          {notas.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma nota mexeu nesta peça.</p>
          ) : (
            <ul className="max-h-64 divide-y divide-border/60 overflow-y-auto rounded-xl border border-border/80 text-sm">
              {notas.map((n) => (
                <li
                  key={`${n.tipo}-${n.loja}-${n.nota}`}
                  className="flex items-center justify-between gap-3 px-3 py-2"
                >
                  <span className="min-w-0">
                    <span className="font-medium" title={NOME_CICLONE[n.tipo]}>
                      {ROTULO_FLUXO[n.tipo]}
                    </span>{' '}
                    <span className="tabular-nums text-muted-foreground">
                      · {n.nota.startsWith('Ped.') ? n.nota : `Nota ${n.nota}`} ·{' '}
                      {diaDaNota(n.data)}
                    </span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums">
                    {n.tipo === 'remessa' ? '+' : '−'}
                    {fmt(n.quantidade)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

/**
 * O número contado, editável. Com remessa e venda na tela, a linha com diferença ganha
 * o atalho "usar N": o que deveria ter vira a contagem — é a correção mais comum quando
 * o representante só esqueceu de bipar.
 */
function CampoContou({
  linha: l,
  onEditar,
  usarEsperado,
}: {
  linha: LinhaExibida;
  onEditar: (v: number) => void;
  usarEsperado: boolean;
}) {
  const alvo = Math.max(0, l.esperado);
  return (
    <div className="flex items-center justify-end gap-1.5">
      {usarEsperado && l.diferenca !== 0 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onEditar(alvo)}
          aria-label={`Corrigir ${l.codigo_auxiliar} para ${alvo}, o que deveria ter`}
          title="Usar o que deveria ter"
          className="tabular-nums text-muted-foreground"
        >
          usar {fmt(alvo)}
        </Button>
      )}
      <Input
        type="number"
        min={0}
        step={1}
        inputMode="numeric"
        aria-label={`Quantidade contada de ${l.codigo_auxiliar}`}
        value={l.quantidade_b}
        // Seleciona ao focar: digitar por cima do número é o gesto natural; sem isso o
        // "0" ficava na frente e "5" virava "05".
        onFocus={(e) => e.target.select()}
        onChange={(e) => onEditar(e.target.value === '' ? 0 : Number(e.target.value))}
        className="w-20 text-right font-semibold tabular-nums"
      />
    </div>
  );
}

function Diferenca({ valor }: { valor: number }) {
  if (valor === 0) {
    return (
      <span className="inline-flex justify-end text-success-strong" aria-label="Bateu">
        <Check className="h-4 w-4" />
      </span>
    );
  }
  return (
    <span
      className={`font-bold tabular-nums ${valor < 0 ? 'text-destructive-strong' : 'text-warning-strong'}`}
    >
      {comSinal(valor)}
    </span>
  );
}

/** A mesma linha no celular: deveria × contou numa frase, a diferença à direita. */
function CartaoLinha({
  linha: l,
  editada,
  editavel,
  onEditar,
  onAbrir,
  comMovimento,
}: {
  linha: LinhaTela;
  editada: boolean;
  editavel: boolean;
  onEditar: (v: number) => void;
  onAbrir: () => void;
  comMovimento: boolean;
}) {
  return (
    <li
      className={`space-y-2 rounded-xl border border-border/80 p-3 ${editada ? 'bg-info-subtle' : ''}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <BotaoPeca linha={l} onAbrir={onAbrir} />
          <p className="mt-1 text-xs tabular-nums text-muted-foreground">
            {comMovimento ? 'Deveria ter' : 'Tinha'} {fmt(l.esperado)}
            {!editavel && (
              <>
                {' · contou '}
                <span className="font-semibold text-foreground">{fmt(l.quantidade_b)}</span>
              </>
            )}
          </p>
        </div>
        <Diferenca valor={l.diferenca} />
      </div>
      {editavel && (
        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
          <span className="text-xs font-semibold text-muted-foreground">Contou</span>
          <CampoContou linha={l} onEditar={onEditar} usarEsperado={comMovimento} />
        </div>
      )}
    </li>
  );
}
