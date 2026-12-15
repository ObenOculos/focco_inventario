/**
 * Conferir a contagem — as duas conferências que o gerente faz, numa tabela só, e a
 * aprovação no mesmo lugar.
 *
 *   1. Contagem × contagem      — o que tinha na anterior e o que tem agora.
 *   2. + Remessa − Venda        — o que DEVERIA ter (anterior + enviado − vendido −
 *        − Retorno                devolvido ao depósito) e o que tem.
 *
 * Existe porque essas perguntas viviam em telas diferentes (Comparar Inventários e
 * Conferência), cada uma com seus seletores e filtros, e o gerente acabava imprimindo o
 * Excel para cruzar à mão. Aqui o segundo modo é o primeiro com três colunas a mais:
 * trocar de modo não muda a tabela de lugar, só a completa.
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
  Check,
  CheckCircle2,
  Download,
  Info,
  Loader2,
  MoreHorizontal,
  RotateCcw,
  Search,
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
  SelectItem,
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
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { CabecalhoOrdenavel } from '@/components/CabecalhoOrdenavel';
import { alternarOrdem, type Ordenacao } from '@/lib/ordenacao';
import { Pagination } from '@/components/Pagination';
import { TableSkeleton } from '@/components/skeletons/TableSkeleton';
import { StatusInventarioBadge, rotuloStatusInventario } from '@/components/StatusInventarioBadge';
import { MovimentoPecaAPeca } from '@/components/mala/FluxoDaMala';
import { DreDaMala } from '@/components/mala/DreDaMala';
import type { FiltroTipo } from '@/lib/fluxoMala';
import { PerguntaRepresentante } from '@/components/mala/PerguntaRepresentante';
import {
  janelaDepoisDaContagem,
  paramsDaConferencia,
  SEM_NOTAS_DEPOIS,
} from '@/hooks/usePerguntasDasMalas';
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
  type ItemPedidoAberto,
  type MovimentoErp,
  type NotaDoMovimento,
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
import { chavePedido, usePedidosConsideradosQuery } from '@/hooks/usePedidosConsiderados';
import { agruparPedidos, pedidosComoNotas, somarPedidosAosMovimentos } from '@/lib/pedidosAbertos';
import { diaDaNota, juntarPorNota, textoDasNotas } from '@/lib/notasMala';
import { pecas } from '@/lib/reposicaoMala';
import {
  casaComSelecao,
  categoriaDa,
  SELECAO_VAZIA,
  temSelecao,
  type SelecaoCategorias,
} from '@/lib/categoriasProduto';
import { FiltroCategorias } from '@/components/FiltroCategorias';

type Modo = 'contagens' | 'movimento';
/** Os pontos de partida prontos do passo 2. */
type Partida = 'anterior' | 'inicio' | 'venda' | 'contagens' | 'personalizado';
/** A linha com as notas dela por extenso: é o que a busca por número de nota lê. */
type LinhaTela = LinhaExibida & { notas?: string };
type Recorte = 'diferencas' | 'remessa' | 'retorno' | 'tudo';
/** As três leituras do detalhe, em abas (pedido de 14/12/2026: a página estava comprida demais). */
/**
 * As duas leituras da página (pedido do Erick, 15/12/2026): o SINTÉTICO mostra agregados
 * (a conta, por marca, por documento); o ANALÍTICO, linha a linha (cada peça com o que
 * deveria ter e o que contou, ou cada peça de cada nota). Os filtros valem para as duas.
 */
type Leitura = 'sintetico' | 'analitico';
type VisaoAnalitica = 'pecas' | 'movimento';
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
const SEM_NOTAS: NotaDoMovimento[] = [];
const SEM_ABERTOS: ItemPedidoAberto[] = [];
const SEM_CONSIDERADOS: ReadonlySet<string> = new Set();
const CAMPOS_BUSCA: (keyof LinhaTela)[] = ['codigo_auxiliar', 'nome_produto', 'notas'];

const fmt = (n: number) => n.toLocaleString('pt-BR');
const reais = (n: number) =>
  n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const diaCurto = (iso: string) => format(new Date(iso), 'dd/MM');
const diaLongo = (iso: string) => format(new Date(iso), 'dd/MM/yy');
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

const ehAguardando = (status: string | undefined) => status === 'pendente' || status === 'revisao';

export function ConferirContagem({
  codigo,
  nome,
  telefone,
  contagens,
  inventarioInicial,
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
  /** Depois de aprovar: a página oferece o próximo passo, repor. */
  onAprovada: () => void;
  /** Avisa a página que a contagem à mostra mudou (ela destaca na lista e guarda no link). */
  onContagem: (id: string) => void;
}) {
  const isMobile = useIsMobile();
  const queryClient = useQueryClient();

  const [idAtual, setIdAtual] = useState('');
  const [idAnterior, setIdAnterior] = useState('');
  // Abre em remessa/venda: a pergunta do dia a dia é "quanto deveria ter e quanto tem".
  const [modo, setModo] = useState<Modo>('movimento');
  /** Recorte por Marca › Tipo › Subtipo › Grupo — as mesmas colunas da planilha. */
  const [selecao, setSelecao] = useState<SelecaoCategorias>(SELECAO_VAZIA);
  const marca = selecao.marca;
  const [recorte, setRecorte] = useState<Recorte>('diferencas');
  const [busca, setBusca] = useState('');
  /** Correções ainda não gravadas: código → quantidade. */
  const [edicoes, setEdicoes] = useState<Record<string, number>>({});
  const [gravando, setGravando] = useState<null | 'salvar' | 'aprovar' | 'devolver' | 'reverter'>(
    null
  );
  const [devolvendo, setDevolvendo] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [revertendo, setRevertendo] = useState(false);
  /** `null` = a escolha automática: analítico quando há contagem esperando aprovação. */
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const [visaoAnalitica, setVisaoAnalitica] = useState<VisaoAnalitica>('pecas');
  const [tipoFluxo, setTipoFluxo] = useState<FiltroTipo>('todos');
  const detalheRef = useRef<HTMLDivElement>(null);
  /** `padrao` = a ordem de leitura do gerente (`ordenar`): faltas, sobras, o que bateu. */
  const [ordem, setOrdem] = useState<Ordenacao<CampoPeca | 'padrao'>>(ORDEM_PADRAO);

  // Abre na contagem pedida pelo link, senão na que espera aprovação, senão na mais
  // recente — e compara com a imediatamente anterior, o par que o gerente quer quase sempre.
  useEffect(() => {
    if (contagens.length === 0 || idAtual) return;
    const atual =
      contagens.find((c) => c.id === inventarioInicial) ??
      contagens.find((c) => ehAguardando(c.status)) ??
      contagens[0];
    setIdAtual(atual.id);
    setIdAnterior(contagens.find((c) => c.data_inventario < atual.data_inventario)?.id ?? '');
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
    setIdAnterior(contagens.find((c) => c.data_inventario < nova.data_inventario)?.id ?? '');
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
    const nova = contagens.find((c) => c.id === id);
    setIdAnterior(
      nova ? (contagens.find((c) => c.data_inventario < nova.data_inventario)?.id ?? '') : ''
    );
  };

  // `null` no lado A é o modo "primeiro inventário" da RPC: tudo parte de zero.
  const comparacao = useComparacaoQuery(partidaVazia ? null : idAnterior || null, idAtual || null);
  const linhas = comparacao.data ?? SEM_LINHAS;

  // ── Remessa e venda do ERP (só no segundo modo) ────────────────────────────
  const comMovimento = modo === 'movimento' && temBase && !!atual;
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
  const primeiraVenda =
    (vendaCarteira ? consultaPrimeira.data?.vendaCarteira : consultaPrimeira.data?.venda) ?? null;
  /**
   * De qual começo parte a mala vazia. Há quem venda antes de receber remessa (Danilson
   * vendeu em 05/06/26 e recebeu em 18/06/26): partir da remessa esconderia essa venda.
   */
  const [inicioPor, setInicioPor] = useState<'remessa' | 'venda'>('remessa');
  const inicioEscolhido = inicioPor === 'venda' ? primeiraVenda : primeiraRemessa;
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
  const hoje = format(new Date(), 'yyyy-MM-dd');
  /** Período automático: do dia seguinte à contagem de partida até a contagem final (ou hoje). */
  const janelaAuto = useMemo(() => {
    if (!atual) return null;
    const ate = ateHoje ? hoje : diaIso(atual.data_inventario);
    if (anterior) return janelaDeReconciliacao(diaIso(anterior.data_inventario), ate);
    if (partidaVazia)
      // Mala vazia: desde o começo escolhido; sem ele (ERP fora), o ano da contagem.
      return { de: inicioEscolhido ?? `${diaIso(atual.data_inventario).slice(0, 4)}-01-01`, ate };
    return null;
  }, [anterior, atual, partidaVazia, inicioEscolhido, ateHoje, hoje]);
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
    : modo === 'contagens'
      ? idAnterior === contagemAnterior?.id
        ? 'contagens'
        : 'personalizado'
      : partidaVazia && !periodo
        ? inicioPor === 'venda'
          ? 'venda'
          : 'inicio'
        : !!contagemAnterior && idAnterior === contagemAnterior.id && !periodo
          ? 'anterior'
          : 'personalizado';
  const escolherPartida = (p: Partida) => {
    if (totalEdicoes > 0 && p !== 'personalizado') {
      toast.error('Salve ou desfaça as correções antes de trocar o ponto de partida.');
      return;
    }
    setPersonalizar(p === 'personalizado');
    if (p === 'personalizado') return;
    setPeriodo(null);
    setModo(p === 'contagens' ? 'contagens' : 'movimento');
    if (p === 'inicio' || p === 'venda') setInicioPor(p === 'venda' ? 'venda' : 'remessa');
    setIdAnterior(p === 'inicio' || p === 'venda' ? MALA_VAZIA : (contagemAnterior?.id ?? ''));
  };
  const primeiroNome = nome.split(' ')[0];
  const dataLonga = (iso: string) => diaLongo(`${iso}T12:00:00`);
  /** A conta em português, do jeito que o gerente explicaria para o representante. */
  const explicacao = !atual
    ? 'Escolha uma contagem.'
    : modo === 'contagens'
      ? anterior
        ? `Compara, peça a peça, o que ${primeiroNome} contou em ${diaLongo(anterior.data_inventario)} com o que contou em ${diaLongo(atual.data_inventario)}. Sem notas: não entra o que recebeu nem o que vendeu.`
        : 'Escolha a contagem de partida.'
      : periodoInvalido
        ? 'A data inicial precisa ser antes da final.'
        : !janela
          ? 'Escolha de onde a conta parte.'
          : `${
              partidaVazia
                ? `Começa com a mala vazia em ${dataLonga(janela.de)}`
                : `Começa no que ${primeiroNome} contou em ${anterior ? diaLongo(anterior.data_inventario) : ''}`
            }, soma o que recebeu, tira o que vendeu${
              vendaCarteira ? ' (e o que outros venderam a clientes dele)' : ''
            }${
              descontarRetorno ? ' e o que devolveu' : ' (as notas de retorno ficam fora)'
            } até ${dataLonga(janela.ate)}${
              periodo ? ` (notas de ${dataLonga(janela.de)} em diante)` : ''
            } e compara com o que contou em ${diaLongo(atual.data_inventario)}.${
              ateHoje
                ? ` Como vai até hoje, entra também o que mudou depois da contagem: a diferença pode ser só isso.`
                : ''
            }`;

  /** Uma consulta só serve remessa, venda e retorno: aqui as janelas são a mesma. */
  const params = useMemo(() => {
    const p = comMovimento ? paramsDaConferencia(codigo, janela, consultaRegras.data) : null;
    return p && vendaCarteira ? { ...p, venda_carteira: true } : p;
  }, [comMovimento, janela, consultaRegras.data, codigo, vendaCarteira]);

  const consultaMov = useErpMovimentosQuery(params);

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
            vendedores: [params.vendedor],
            tipos_venda: params.tipos_venda,
            tipos_remessa: params.tipos_remessa,
          }
        : null,
    [params]
  );
  const consultaAbertos = useErpPedidosAbertosQuery(paramsAbertos);
  const consultaConsiderados = usePedidosConsideradosQuery();
  const considerados = consultaConsiderados.data ?? SEM_CONSIDERADOS;
  const itensAbertos = useMemo(() => {
    const itens = (paramsAbertos && consultaAbertos.data) || SEM_ABERTOS;
    const ops = params?.operacoes;
    return ops
      ? itens.filter((i) => i.operacao_cod === null || ops.includes(i.operacao_cod))
      : itens;
  }, [paramsAbertos, consultaAbertos.data, params?.operacoes]);
  const pedidosAbertos = useMemo(() => agruparPedidos(itensAbertos), [itensAbertos]);

  const movPorChave = useMemo(
    () =>
      comMovimento && consultaMov.data
        ? new Map(
            somarPedidosAosMovimentos(consultaMov.data, itensAbertos, considerados).map(
              (m) => [m.key, descontarRetorno ? m : { ...m, retorno: 0 }] as const
            )
          )
        : SEM_MAPA,
    [comMovimento, consultaMov.data, itensAbertos, considerados, descontarRetorno]
  );

  /** Não trava a conferência: sem os números das notas, a conta é a mesma. */
  const consultaNotas = useErpNotasQuery(params);
  const notasDoPeriodo = useMemo(() => {
    const todasNotas = (params && consultaNotas.data) || SEM_NOTAS;
    // Retorno fora da conta: as notas dele também saem, senão a lista diria outra coisa.
    const notas = descontarRetorno ? todasNotas : todasNotas.filter((n) => n.tipo !== 'retorno');
    const pedidos = pedidosComoNotas(itensAbertos, considerados);
    return pedidos.length ? [...notas, ...pedidos] : notas;
  }, [params, consultaNotas.data, itensAbertos, considerados, descontarRetorno]);
  const notasPorChave = useMemo(() => {
    const por = new Map<string, NotaDoMovimento[]>();
    for (const n of notasDoPeriodo) por.set(n.key, [...(por.get(n.key) ?? []), n]);
    return new Map([...por].map(([chave, notas]) => [chave, textoDasNotas(notas)] as const));
  }, [notasDoPeriodo]);

  const codigosSemContagem = useMemo(
    () => (movPorChave.size ? codigosSoMovimento(linhas, movPorChave, movPorChave) : []),
    [linhas, movPorChave]
  );
  const consultaFichas = useFichasProdutosQuery(codigosSemContagem);
  const fichas = consultaFichas.data ?? SEM_FICHAS;

  /** Ordem e recorte saem do número GRAVADO: corrigir uma linha não a faz pular de lugar. */
  const todas = useMemo(
    () =>
      reconciliarLinhas(linhas, movPorChave, movPorChave, fichas, movPorChave)
        .map(
          (l): LinhaTela => ({
            ...l,
            notas: notasPorChave.get(normalizarCodigoErp(l.codigo_auxiliar)),
          })
        )
        .sort(ordenar),
    [linhas, movPorChave, fichas, notasPorChave]
  );

  const carregandoMovimento =
    comMovimento &&
    (consultaRegras.isLoading ||
      consultaMov.isLoading ||
      consultaFichas.isLoading ||
      // O pedido marcado muda a conta: aprovar antes de ele chegar aprovaria outro número.
      consultaAbertos.isLoading ||
      consultaConsiderados.isLoading);
  const erroMovimento = comMovimento ? (consultaRegras.error ?? consultaMov.error) : null;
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
   * A mesma conta do resumo, por marca (Oben, Power, Core…). É a pergunta que o gerente
   * faz com o vendedor na frente: "quantas da Oben deveria ter, quantas tem?".
   */
  /** Tipo, subtipo e grupo recortam o quadro por marca também; a marca não (senão ele teria uma linha só). */
  const semMarca = useMemo(
    () => todas.filter((l) => casaComSelecao(l, { ...selecao, marca: null })),
    [todas, selecao]
  );

  const daMarca = useMemo(
    () => (marca ? semMarca.filter((l) => categoriaDa(l, 'marca') === marca) : semMarca),
    [semMarca, marca]
  );
  // ── Resumo (já com as correções, para o gerente ver o efeito antes de salvar) ─
  // Segue os filtros de marca, tipo, subtipo e grupo (pedido do Erick, 15/12/2026): quem
  // filtra Oben quer ver nos cartões a conta da Oben, não a da mala inteira.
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

  const comDiferenca = useMemo(() => daMarca.filter((l) => l.diferenca !== 0).length, [daMarca]);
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
  // Trocar de modo ou de marca pode esvaziar estes recortes: volta às diferenças.
  const recorteAtivo: Recorte =
    (recorte === 'remessa' && remessasAbertas.length === 0) ||
    (recorte === 'retorno' && retornosAbertos.length === 0)
      ? 'diferencas'
      : recorte;
  const visiveis = useMemo(() => {
    const base =
      recorteAtivo === 'remessa'
        ? remessasAbertas
        : recorteAtivo === 'retorno'
          ? retornosAbertos
          : recorteAtivo === 'diferencas'
            ? daMarca.filter((l) => l.diferenca !== 0)
            : daMarca;
    // Filtro "Movimento" da barra: só as peças que tiveram aquele movimento no período.
    return tipoFluxo === 'todos' ? base : base.filter((l) => l[tipoFluxo] !== 0);
  }, [daMarca, recorteAtivo, remessasAbertas, retornosAbertos, tipoFluxo]);
  // Ordena pelo número GRAVADO, como `ordenar`: corrigir uma linha não a faz pular de lugar.
  const ordenadas = useMemo(() => {
    if (ordem.campo === 'padrao') return visiveis;
    const f = VALOR_PECA[ordem.campo];
    const sinal = ordem.direcao === 'asc' ? 1 : -1;
    return [...visiveis].sort((a, b) => {
      const x = f(a);
      const y = f(b);
      return (
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), 'pt-BR')) * sinal
      );
    });
  }, [visiveis, ordem]);
  const onOrdenar = (c: CampoPeca | 'padrao') =>
    setOrdem((o) => (c === 'padrao' ? ORDEM_PADRAO : alternarOrdem(o, c, INICIO_PECA[c])));
  const paginacao = usePagination({
    data: ordenadas,
    itemsPerPage: 50,
    searchTerm: busca,
    searchFields: CAMPOS_BUSCA,
  });

  const rotuloAnterior = anterior
    ? diaCurto(anterior.data_inventario)
    : partidaVazia
      ? 'Início'
      : 'Antes';
  const rotuloAtual = atual ? diaCurto(atual.data_inventario) : 'Agora';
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

  // ── Excel: exatamente o que está na tela, sem paginação ─────────────────────
  const [exportando, setExportando] = useState(false);
  const exportar = async () => {
    if (!atual || paginacao.filteredData.length === 0) {
      toast.error('Não há linhas para exportar.');
      return;
    }
    setExportando(true);
    try {
      const XLSX = await import('xlsx');
      const linhasPlanilha = paginacao.filteredData.map(comEdicao).map((l) => ({
        Código: l.codigo_auxiliar,
        Produto: l.nome_produto,
        Marca: l.marca ?? '',
        Tipo: l.tipo ?? '',
        Subtipo: l.subtipo ?? '',
        Grupo: l.grupo ?? '',
        [`Contagem ${rotuloAnterior}`]: l.quantidade_a,
        ...(movimentoNaTela
          ? {
              '+ Remessa': l.remessa,
              '− Venda': l.venda,
              '− Retorno': l.retorno,
              '= Deveria ter': l.esperado,
              Notas: l.notas ?? '',
            }
          : {}),
        [`Contagem ${rotuloAtual}`]: l.quantidade_b,
        Diferença: l.diferenca,
        'Valor unitário': l.valor_unitario,
        'Diferença R$': l.diferenca * l.valor_unitario,
      }));
      const ws = XLSX.utils.json_to_sheet(linhasPlanilha);
      ws['!cols'] = Object.keys(linhasPlanilha[0]).map((k) => ({
        wch:
          k === 'Produto' || k === 'Notas' ? 40 : k === 'Código' ? 16 : Math.max(10, k.length + 2),
      }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, movimentoNaTela ? 'Deveria x contou' : 'Contagens');
      const sufixo = movimentoNaTela ? 'deveria' : 'contagens';
      const datas = `${diaIso(anterior?.data_inventario ?? atual.data_inventario)}_${diaIso(atual.data_inventario)}`;
      XLSX.writeFile(wb, `mala_${nome}_${datas}_${sufixo}.xlsx`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível gerar o Excel.');
    } finally {
      setExportando(false);
    }
  };

  const ocupado = gravando !== null;
  /** O fluxo segue os mesmos filtros dos cartões: só os documentos das peças à mostra. */
  const notasVisiveis = useMemo(() => {
    const chaves = new Set(daMarca.map((l) => normalizarCodigoErp(l.codigo_auxiliar)));
    return notasDoPeriodo.filter((n) => chaves.has(n.key));
  }, [daMarca, notasDoPeriodo]);
  const quantasNotas = useMemo(() => juntarPorNota(notasVisiveis).length, [notasVisiveis]);
  const temNotas = movimentoNaTela && temBase;
  const leituraAtiva: Leitura = leitura ?? (editavel ? 'analitico' : 'sintetico');
  // Sem documentos (modo contagens), "peça a peça" não tem o que mostrar: volta às peças.
  const visaoAtiva: VisaoAnalitica = temNotas ? visaoAnalitica : 'pecas';
  const filtrosAtivos = temSelecao(selecao) || tipoFluxo !== 'todos' || busca !== '';
  const limparFiltros = () => {
    setSelecao(SELECAO_VAZIA);
    setTipoFluxo('todos');
    setBusca('');
  };
  /** Ir às peças de uma marca ou de um documento: o analítico, já recortado. */
  const verPecas = () => {
    setLeitura('analitico');
    setVisaoAnalitica('pecas');
    requestAnimationFrame(() =>
      detalheRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    );
  };

  return (
    <div className="space-y-6">
      {/* O que comparar, numa faixa só: a contagem (a fita, de onde o gerente escolhe), contra
          o quê e de quando a quando contam as notas. A explicação longa mora no ⓘ. */}
      <Card>
        <CardContent className="space-y-4 p-4 md:p-5">
          {/* Três perguntas lado a lado, cada resposta um cartãozinho que diz o que faz:
              escolher é ler a frase, não decifrar um botão. */}
          <div className="grid gap-4 lg:grid-cols-3 lg:gap-0 lg:divide-x">
            <Coluna numero={1} titulo="Qual contagem conferir" primeira>
              <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                {contagens.map((c) => {
                  const aberta = c.id === idAtual;
                  return (
                    <Opcao
                      key={c.id}
                      marcada={aberta}
                      // Com correção não salva, trocar perderia a digitação em silêncio.
                      desabilitada={totalEdicoes > 0 && !aberta}
                      onClick={() => !aberta && trocarAtual(c.id)}
                      titulo={diaLongo(c.data_inventario)}
                      extra={<StatusInventarioBadge status={c.status} />}
                    />
                  );
                })}
              </div>
              {totalEdicoes > 0 && (
                <p className="text-xs text-warning-strong">
                  Salve ou desfaça as correções para trocar de contagem.
                </p>
              )}
            </Coluna>

            <Coluna numero={2} titulo="Desde quando">
              {contagemAnterior && (
                <Opcao
                  marcada={partida === 'anterior'}
                  onClick={() => escolherPartida('anterior')}
                  titulo="Da contagem anterior"
                  detalhe={`Parte do que contou em ${diaLongo(contagemAnterior.data_inventario)}`}
                />
              )}
              <Opcao
                marcada={partida === 'inicio'}
                onClick={() => escolherPartida('inicio')}
                titulo="Desde a 1ª remessa"
                detalhe={
                  primeiraRemessa
                    ? `Mala vazia em ${dataLonga(primeiraRemessa)}${
                        primeiraVenda && primeiraVenda < primeiraRemessa
                          ? ` · não conta a venda de ${dataLonga(primeiraVenda)}, feita antes`
                          : ''
                      }`
                    : 'Nunca recebeu remessa no Ciclone'
                }
                desabilitada={consultaPrimeira.isSuccess && !primeiraRemessa}
              />
              <Opcao
                marcada={partida === 'venda'}
                onClick={() => escolherPartida('venda')}
                titulo="Desde a 1ª venda"
                detalhe={
                  primeiraVenda
                    ? `Mala vazia em ${dataLonga(primeiraVenda)}${
                        primeiraRemessa && primeiraRemessa < primeiraVenda
                          ? ` · não conta a remessa de ${dataLonga(primeiraRemessa)}, feita antes`
                          : ''
                      }`
                    : 'Nunca vendeu pela mala no Ciclone'
                }
                desabilitada={consultaPrimeira.isSuccess && !primeiraVenda}
              />
              {contagemAnterior && (
                <Opcao
                  marcada={partida === 'contagens'}
                  onClick={() => escolherPartida('contagens')}
                  titulo="Só as duas contagens"
                  detalhe="Uma contagem contra a outra, sem notas"
                />
              )}
              <Opcao
                marcada={partida === 'personalizado'}
                onClick={() => escolherPartida('personalizado')}
                titulo="Personalizar"
                detalhe="Escolher a contagem de partida e as datas"
              />
            </Coluna>

            <Coluna numero={3} titulo="Até quando e o que conta">
              {modo === 'movimento' ? (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Opcao
                      marcada={!ateHoje}
                      onClick={() => setAteHoje(false)}
                      titulo="Até a contagem"
                      detalhe={atual ? diaLongo(atual.data_inventario) : undefined}
                    />
                    <Opcao
                      marcada={ateHoje}
                      onClick={() => setAteHoje(true)}
                      titulo="Até hoje"
                      detalhe="Inclui o que mudou depois"
                    />
                  </div>
                  <p className="pt-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Vendas
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Opcao
                      marcada={!vendaCarteira}
                      onClick={() => setVendaCarteira(false)}
                      titulo="Só as dele"
                      detalhe="Notas em que ele é o vendedor"
                    />
                    <Opcao
                      marcada={vendaCarteira}
                      onClick={() => setVendaCarteira(true)}
                      titulo="Também da carteira"
                      detalhe="Soma a venda de outros a clientes dele"
                    />
                  </div>
                  <p className="pt-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Notas de retorno
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Opcao
                      marcada={descontarRetorno}
                      onClick={() => setDescontarRetorno(true)}
                      titulo="Descontar"
                      detalhe="O que voltou ao depósito sai da mala"
                    />
                    <Opcao
                      marcada={!descontarRetorno}
                      onClick={() => setDescontarRetorno(false)}
                      titulo="Não descontar"
                      detalhe="O retorno fica fora da conta"
                    />
                  </div>
                </>
              ) : (
                <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">
                  Comparando só as contagens: não há notas, nem período.
                </p>
              )}
            </Coluna>
          </div>

          {partida === 'personalizado' && (
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3 rounded-xl bg-muted/50 p-3">
              <Campo rotulo="Comparar">
                <Segmentado<Modo>
                  nome="Forma de comparar"
                  valor={modo}
                  onValor={setModo}
                  opcoes={[
                    { valor: 'movimento', rotulo: 'Com as notas' },
                    { valor: 'contagens', rotulo: 'Só as contagens' },
                  ]}
                />
              </Campo>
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
              {modo === 'movimento' && janela && (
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

          {/* A conta em português, sempre à mostra: o gerente lê o que está sendo comparado
              antes de olhar qualquer número. */}
          <p
            className={`flex items-start gap-2 rounded-xl p-3 text-sm ${
              modo === 'movimento' && periodoInvalido
                ? 'bg-destructive-subtle text-destructive-strong'
                : 'bg-info-subtle text-info-strong'
            }`}
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{explicacao}</span>
          </p>
        </CardContent>
      </Card>

      {comMovimento && pedidosAbertos.length > 0 && (
        <Alert variant="info">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {pedidosAbertos.length === 1 ? 'Há 1 pedido' : `Há ${pedidosAbertos.length} pedidos`}{' '}
              de {nome.split(' ')[0]} sem nota no período (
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

      {/* Aprovação: só aparece quando há o que decidir. */}
      {atual && editavel && (
        <Alert variant="warning">
          <AlertDescription className="space-y-3">
            <div>
              <p className="font-semibold">Esta contagem espera a sua aprovação.</p>
              <p className="text-sm">
                Confira as diferenças. Se o representante errou, corrija o número na coluna{' '}
                <strong>{rotuloAtual}</strong> e aprove.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={aprovar} disabled={ocupado || !pronto}>
                {gravando === 'aprovar' ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                )}
                {totalEdicoes > 0 ? 'Salvar correções e aprovar' : 'Aprovar contagem'}
              </Button>
              {totalEdicoes > 0 && (
                <>
                  <Button variant="outline" onClick={salvar} disabled={ocupado}>
                    {gravando === 'salvar' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Só salvar ({pecas(totalEdicoes)})
                  </Button>
                  <Button variant="ghost" onClick={() => setEdicoes({})} disabled={ocupado}>
                    <Undo2 className="mr-2 h-4 w-4" />
                    Desfazer correções
                  </Button>
                </>
              )}
              <Button
                variant="ghost"
                onClick={() => setDevolvendo(true)}
                disabled={ocupado}
                className="sm:ml-auto"
              >
                <RotateCcw className="mr-2 h-4 w-4" />
                Devolver para recontar
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {modo === 'movimento' && !temBase && (
        <Alert variant="info">
          <AlertDescription>
            Escolha de onde partir a conta: uma contagem anterior ou a mala vazia.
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
            <Button variant="outline" size="sm" onClick={() => consultaMov.refetch()}>
              Tentar de novo
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* Os filtros da página, num lugar só: valem para a conta, o sintético e o analítico. */}
      <Card>
        <CardContent className="space-y-3 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <NumeroPasso>4</NumeroPasso>
            Como ver
            <span className="font-normal text-muted-foreground">
              · Sintético = a conta resumida, linha por linha · Analítico = peça por peça
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Segmentado<Leitura>
              nome="Leitura"
              valor={leituraAtiva}
              onValor={setLeitura}
              opcoes={[
                { valor: 'sintetico', rotulo: 'Sintético' },
                { valor: 'analitico', rotulo: 'Analítico' },
              ]}
            />
            {movimentoNaTela && (
              <Segmentado<FiltroTipo>
                nome="Movimento"
                valor={tipoFluxo}
                onValor={setTipoFluxo}
                opcoes={[
                  { valor: 'todos', rotulo: 'Todos' },
                  { valor: 'remessa', rotulo: 'Remessa' },
                  { valor: 'venda', rotulo: 'Vendida' },
                  { valor: 'retorno', rotulo: 'Retorno' },
                ]}
              />
            )}
            <div className="relative min-w-48 flex-1 lg:max-w-80">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Código, produto, nota ou pedido"
                aria-label="Buscar código, produto, nota ou pedido"
                className="pl-9"
              />
            </div>
            {filtrosAtivos && (
              <Button variant="ghost" size="sm" onClick={limparFiltros}>
                <X className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Limpar filtros
              </Button>
            )}
          </div>
          {/* Marca › Tipo › Subtipo › Grupo, encadeados: escolher OBEN faz o Tipo oferecer
              só o que existe dentro de OBEN. As mesmas colunas da planilha. */}
          <div className="flex flex-wrap items-center gap-2">
            <FiltroCategorias
              linhas={todas}
              selecao={selecao}
              onSelecao={setSelecao}
              comSeparador={false}
              quantidadeDa={(l: LinhaExibida) => l.quantidade_b}
            />
          </div>
        </CardContent>
      </Card>

      {/* A resposta: a frase do período em cima, os quatro números que dizem "a mala está
          certa?" embaixo, num cartão só. */}
      <Card>
        <CardContent className="space-y-4 p-5">
          {temSelecao(selecao) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-info-subtle px-3 py-2 text-sm text-info-strong">
              <span>
                Números só de <strong>{Object.values(selecao).filter(Boolean).join(' · ')}</strong>
              </span>
              <Button variant="ghost" size="sm" onClick={() => setSelecao(SELECAO_VAZIA)}>
                <X className="mr-1.5 h-4 w-4" />
                Ver a mala inteira
              </Button>
            </div>
          )}
          {movimentoNaTela && janela && (
            <p className="text-xs text-muted-foreground">
              {/* Com o ano quando o período cruza a virada: "24/01 a 02/12" de anos diferentes
                  parece um período de onze meses. */}
              Notas de{' '}
              {format(
                new Date(`${janela.de}T12:00:00`),
                janela.de.slice(0, 4) === janela.ate.slice(0, 4) ? 'dd/MM' : 'dd/MM/yy'
              )}{' '}
              a{' '}
              {format(
                new Date(`${janela.ate}T12:00:00`),
                janela.de.slice(0, 4) === janela.ate.slice(0, 4) ? 'dd/MM' : 'dd/MM/yy'
              )}
              . A conta linha por linha está na leitura Sintético, logo abaixo.
            </p>
          )}
          <div className="grid grid-cols-2 gap-x-4 gap-y-5 xl:grid-cols-4">
            <Numero
              rotulo={`Contou ${rotuloAtual}`}
              valor={pronto ? fmt(resumo.contou) : null}
              apoio="unidades"
            />
            <Numero
              rotulo={movimentoNaTela ? 'Deveria ter' : `Tinha ${rotuloAnterior}`}
              valor={pronto ? (temBase ? fmt(resumo.base) : '—') : null}
              apoio={temBase ? 'unidades' : 'sem contagem anterior'}
            />
            <Numero
              rotulo="Diferença"
              valor={pronto ? (temBase ? comSinal(resumo.contou - resumo.base) : '—') : null}
              tom={
                !pronto || !temBase || resumo.contou === resumo.base
                  ? undefined
                  : resumo.contou < resumo.base
                    ? 'falta'
                    : 'sobra'
              }
              apoio={
                temBase
                  ? `faltam ${fmt(resumo.faltam)} · sobram ${fmt(resumo.sobram)} unidades${
                      resumo.valorFalta > 0 ? ` · ${reais(resumo.valorFalta)} em falta` : ''
                    }`
                  : undefined
              }
            />
            <Numero
              rotulo="Bateu"
              valor={
                pronto
                  ? temBase && resumo.produtos > 0
                    ? `${Math.round((resumo.bateu / resumo.produtos) * 100)}%`
                    : '—'
                  : null
              }
              apoio={temBase ? `${fmt(resumo.bateu)} de ${pecas(resumo.produtos)}` : undefined}
            />
          </div>
        </CardContent>
      </Card>

      <PerguntaRepresentante nome={nome} telefone={telefone} perguntas={perguntas} />

      {/* A remessa chegou? Só a comparação com o sistema confirma, nunca a contagem sozinha. */}
      {movimentoNaTela && recebimento.enviada > 0 && (
        <Alert variant={recebimento.aConferir > 0 ? 'warning' : 'success'}>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold tabular-nums">
                {recebimento.aConferir > 0
                  ? `Remessa${marca ? ` ${marca}` : ''}: ${fmt(recebimento.enviada - recebimento.aConferir)} de ${fmt(recebimento.enviada)} unidades confirmadas`
                  : `Remessa${marca ? ` ${marca}` : ''} confirmada: ${fmt(recebimento.enviada)} unidades`}
              </p>
              <p className="text-sm">
                {recebimento.aConferir > 0
                  ? `${fmt(recebimento.aConferir)} a conferir: pode não ter chegado, ter sido vendida sem nota ou contada errado.`
                  : 'A contagem bate com o sistema nas peças enviadas.'}
              </p>
            </div>
            {remessasAbertas.length > 0 && recorteAtivo !== 'remessa' && (
              <Button variant="outline" size="sm" onClick={() => setRecorte('remessa')}>
                Ver {pecas(remessasAbertas.length)}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      {movimentoNaTela && recebimento.devolvida > 0 && (
        <Alert variant={recebimento.aindaNaMala > 0 ? 'warning' : 'success'}>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold tabular-nums">
                {recebimento.aindaNaMala > 0
                  ? `Retorno${marca ? ` ${marca}` : ''}: ${fmt(recebimento.aindaNaMala)} de ${fmt(recebimento.devolvida)} unidades ainda na contagem`
                  : `Retorno${marca ? ` ${marca}` : ''} confirmado: ${fmt(recebimento.devolvida)} unidades`}
              </p>
              <p className="text-sm">
                {recebimento.aindaNaMala > 0
                  ? 'A nota diz que voltaram ao depósito, mas o representante ainda contou.'
                  : 'Voltaram ao depósito e saíram da contagem.'}
              </p>
            </div>
            {retornosAbertos.length > 0 && recorteAtivo !== 'retorno' && (
              <Button variant="outline" size="sm" onClick={() => setRecorte('retorno')}>
                Ver {pecas(retornosAbertos.length)}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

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

      {/* O detalhe, na leitura escolhida na barra de filtros. */}
      <div ref={detalheRef} className="scroll-mt-4 space-y-3">
        {leituraAtiva === 'sintetico' ? (
          <Card>
            <CardContent className="space-y-3 p-5">
              <h2 className="text-lg font-semibold">A conta da mala</h2>
              {!pronto ? (
                <TableSkeleton columns={5} rows={8} />
              ) : !temBase ? (
                <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
                  Escolha a contagem de partida (ou a mala vazia) para montar a conta.
                </p>
              ) : (
                <DreDaMala
                  linhas={daMarca.map(comEdicao)}
                  itens={notasVisiveis}
                  comMovimento={movimentoNaTela}
                  rotuloAnterior={rotuloAnterior}
                  rotuloAtual={rotuloAtual}
                  partidaVazia={partidaVazia}
                  retornoForaDaConta={!descontarRetorno}
                  tipo={tipoFluxo}
                  marcaAtiva={marca}
                  onMarca={(m) =>
                    // Trocar de marca solta tipo/subtipo/grupo que talvez nem existam na nova.
                    setSelecao(marca === m ? SELECAO_VAZIA : { ...SELECAO_VAZIA, marca: m })
                  }
                  onDocumento={(numero) => {
                    setBusca(numero);
                    // O documento pode ser só de peças que bateram: em "Diferenças" viria vazio.
                    setRecorte('tudo');
                    verPecas();
                  }}
                />
              )}
            </CardContent>
          </Card>
        ) : (
          <>
            {temNotas && (
              <Segmentado<VisaoAnalitica>
                nome="Linha por linha"
                valor={visaoAtiva}
                onValor={setVisaoAnalitica}
                opcoes={[
                  {
                    valor: 'pecas',
                    rotulo: `Peças: deveria × contou${pronto ? ` · ${fmt(comDiferenca)} com diferença` : ''}`,
                  },
                  {
                    valor: 'movimento',
                    rotulo: `Notas peça a peça · ${fmt(quantasNotas)} ${quantasNotas === 1 ? 'documento' : 'documentos'}`,
                  },
                ]}
              />
            )}
            {visaoAtiva === 'movimento' ? (
              <Card>
                <CardContent className="p-5">
                  <MovimentoPecaAPeca
                    linhas={daMarca}
                    itens={notasVisiveis}
                    tipo={tipoFluxo}
                    busca={busca}
                    nome={nome}
                    periodo={janela ? `${janela.de}_${janela.ate}` : ''}
                  />
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="space-y-4 p-5">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex flex-wrap items-center gap-2">
                      <Segmentado<Recorte>
                        nome="Linhas exibidas"
                        valor={recorteAtivo}
                        onValor={setRecorte}
                        opcoes={[
                          { valor: 'diferencas', rotulo: `Só diferenças · ${fmt(comDiferenca)}` },
                          ...(movimentoNaTela && remessasAbertas.length > 0
                            ? [
                                {
                                  valor: 'remessa' as const,
                                  rotulo: `Remessa a conferir · ${fmt(remessasAbertas.length)}`,
                                },
                              ]
                            : []),
                          ...(movimentoNaTela && retornosAbertos.length > 0
                            ? [
                                {
                                  valor: 'retorno' as const,
                                  rotulo: `Retorno ainda na mala · ${fmt(retornosAbertos.length)}`,
                                },
                              ]
                            : []),
                          { valor: 'tudo', rotulo: `Tudo · ${fmt(daMarca.length)}` },
                        ]}
                      />
                      {atual && <StatusInventarioBadge status={atual.status} />}
                      {ordem.campo !== 'padrao' && (
                        <Button variant="ghost" size="sm" onClick={() => onOrdenar('padrao')}>
                          <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          Ordem original
                        </Button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        onClick={exportar}
                        disabled={!pronto || exportando || todas.length === 0}
                      >
                        <Download className="mr-1.5 h-4 w-4" />
                        Excel
                      </Button>
                      {atual && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="outline"
                              size="icon"
                              aria-label="Mais ações da contagem"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {atual.status === 'aprovado' && (
                              <DropdownMenuItem onSelect={() => setRevertendo(true)}>
                                <Undo2 className="mr-2 h-4 w-4" />
                                Desfazer aprovação
                              </DropdownMenuItem>
                            )}
                            {/* Juntar contagens em partes e excluir contagem são raros e
                        destrutivos: continuam na tela completa, que já tem as travas. */}
                            <DropdownMenuItem asChild>
                              <Link to={`/conferencia?inventario=${atual.id}`}>
                                Juntar ou excluir contagens
                              </Link>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  </div>

                  {!pronto ? (
                    <div className="space-y-2">
                      {carregandoMovimento && (
                        <p className="text-xs text-muted-foreground">
                          Buscando remessas, vendas e retornos no ERP…
                        </p>
                      )}
                      <TableSkeleton columns={comMovimento ? 9 : 5} rows={8} />
                    </div>
                  ) : paginacao.totalItems === 0 ? (
                    <div className="flex flex-col items-center gap-3 py-10 text-center">
                      <Check className="h-11 w-11 text-muted-foreground/50" />
                      <p className="text-sm text-muted-foreground">
                        {busca
                          ? 'Nada encontrado com essa busca.'
                          : recorteAtivo === 'diferencas'
                            ? 'Nenhuma diferença. Tudo bateu.'
                            : 'Nenhuma peça nesta comparação.'}
                      </p>
                      {busca ? (
                        <Button variant="outline" onClick={() => setBusca('')}>
                          Limpar busca
                        </Button>
                      ) : recorteAtivo === 'diferencas' && todas.length > 0 ? (
                        <Button variant="outline" onClick={() => setRecorte('tudo')}>
                          Ver tudo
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
                          comMovimento={movimentoNaTela}
                          rotuloAnterior={rotuloAnterior}
                          rotuloAtual={rotuloAtual}
                        />
                      ))}
                    </ul>
                  ) : (
                    <div className="overflow-hidden rounded-xl border border-border/80">
                      <table className="w-full text-sm">
                        <thead className="bg-muted/40 text-xs uppercase tracking-wider">
                          <tr>
                            <CabecalhoOrdenavel
                              rotulo="Produto"
                              campo="produto"
                              ordenacao={ordem}
                              onOrdenar={onOrdenar}
                            />
                            <CabecalhoOrdenavel
                              rotulo={rotuloAnterior}
                              campo="anterior"
                              ordenacao={ordem}
                              onOrdenar={onOrdenar}
                              alinhamento="right"
                            />
                            {movimentoNaTela && (
                              <>
                                <CabecalhoOrdenavel
                                  rotulo="+ Remessa"
                                  campo="remessa"
                                  ordenacao={ordem}
                                  onOrdenar={onOrdenar}
                                  alinhamento="right"
                                />
                                <CabecalhoOrdenavel
                                  rotulo="− Venda"
                                  campo="venda"
                                  ordenacao={ordem}
                                  onOrdenar={onOrdenar}
                                  alinhamento="right"
                                />
                                <CabecalhoOrdenavel
                                  rotulo="− Retorno"
                                  campo="retorno"
                                  ordenacao={ordem}
                                  onOrdenar={onOrdenar}
                                  alinhamento="right"
                                />
                                <CabecalhoOrdenavel
                                  rotulo="= Deveria"
                                  campo="deveria"
                                  ordenacao={ordem}
                                  onOrdenar={onOrdenar}
                                  alinhamento="right"
                                />
                              </>
                            )}
                            <CabecalhoOrdenavel
                              rotulo={rotuloAtual}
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
                                  <p className="font-mono text-xs text-muted-foreground">
                                    {l.codigo_auxiliar}
                                  </p>
                                  <p className="line-clamp-1">{l.nome_produto}</p>
                                  {l.notas && (
                                    <p className="text-xs tabular-nums text-muted-foreground">
                                      {l.notas}
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right tabular-nums">
                                  {fmt(l.quantidade_a)}
                                </td>
                                {movimentoNaTela && (
                                  <>
                                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                                      {l.remessa ? `+${fmt(l.remessa)}` : '·'}
                                    </td>
                                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                                      {l.venda ? `−${fmt(l.venda)}` : '·'}
                                    </td>
                                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                                      {l.retorno ? `−${fmt(l.retorno)}` : '·'}
                                    </td>
                                    <td className="px-4 py-3 text-right font-semibold tabular-nums">
                                      {fmt(l.esperado)}
                                    </td>
                                  </>
                                )}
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
            )}
          </>
        )}
      </div>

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

/** O número redondo de cada passo do cartão de cima. */
function NumeroPasso({ children }: { children: React.ReactNode }) {
  return (
    <span
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground"
      aria-hidden="true"
    >
      {children}
    </span>
  );
}

/** Uma pergunta do cartão de cima, em coluna; no celular elas se empilham. */
function Coluna({
  numero,
  titulo,
  primeira,
  children,
}: {
  numero: number;
  titulo: string;
  primeira?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={titulo}
      className={`space-y-2 ${primeira ? 'lg:pr-4' : 'border-t pt-4 lg:border-t-0 lg:px-4 lg:pt-0'}`}
    >
      <p className="flex items-center gap-2 text-sm font-semibold">
        <NumeroPasso>{numero}</NumeroPasso>
        {titulo}
      </p>
      {children}
    </section>
  );
}

/** Uma resposta: título e uma linha do que ela faz, com o círculo de "escolhida". */
function Opcao({
  marcada,
  onClick,
  titulo,
  detalhe,
  extra,
  desabilitada,
}: {
  marcada: boolean;
  onClick: () => void;
  titulo: string;
  detalhe?: string;
  extra?: React.ReactNode;
  desabilitada?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={marcada}
      disabled={desabilitada}
      onClick={onClick}
      className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors disabled:pointer-events-none disabled:opacity-50 ${
        marcada
          ? 'border-primary bg-primary/5'
          : 'border-border/80 hover:border-primary/40 hover:bg-accent/60'
      }`}
    >
      <span
        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
          marcada ? 'border-primary' : 'border-muted-foreground/40'
        }`}
        aria-hidden="true"
      >
        {marcada && <span className="h-2 w-2 rounded-full bg-primary" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold tabular-nums">{titulo}</span>
          {extra}
        </span>
        {detalhe && <span className="block text-xs text-muted-foreground">{detalhe}</span>}
      </span>
    </button>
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

function Numero({
  rotulo,
  valor,
  apoio,
  tom,
}: {
  rotulo: string;
  /** `null` enquanto carrega — vira skeleton, não "…" nem zero. */
  valor: string | null;
  apoio?: string;
  tom?: 'falta' | 'sobra';
}) {
  const cor =
    tom === 'falta' ? 'text-destructive-strong' : tom === 'sobra' ? 'text-warning-strong' : '';
  // Sem moldura própria: os quatro moram juntos no cartão da resposta.
  return (
    <div className="min-w-0">
      <p className="truncate text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {rotulo}
      </p>
      {valor === null ? (
        <div className="mt-2 space-y-2">
          <div className="h-7 w-20 animate-pulse rounded-lg bg-muted" />
          <div className="h-3 w-32 animate-pulse rounded bg-muted" />
        </div>
      ) : (
        <>
          <p className={`mt-1 text-3xl font-extrabold tabular-nums tracking-tight ${cor}`}>
            {valor}
          </p>
          {apoio && <p className="mt-1 text-xs text-muted-foreground">{apoio}</p>}
        </>
      )}
    </div>
  );
}

/** A mesma linha no celular: a conta numa frase, a diferença à direita. */
function CartaoLinha({
  linha: l,
  editada,
  editavel,
  onEditar,
  comMovimento,
  rotuloAnterior,
  rotuloAtual,
}: {
  linha: LinhaTela;
  editada: boolean;
  editavel: boolean;
  onEditar: (v: number) => void;
  comMovimento: boolean;
  rotuloAnterior: string;
  rotuloAtual: string;
}) {
  return (
    <li
      className={`space-y-2 rounded-xl border border-border/80 p-3 ${editada ? 'bg-info-subtle' : ''}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-xs text-muted-foreground">{l.codigo_auxiliar}</p>
          <p className="line-clamp-1 text-sm">{l.nome_produto}</p>
          {l.notas && <p className="text-xs tabular-nums text-muted-foreground">{l.notas}</p>}
          <p className="mt-1 text-xs tabular-nums text-muted-foreground">
            {rotuloAnterior}: {fmt(l.quantidade_a)}
            {comMovimento && (
              <>
                {l.remessa ? ` +${fmt(l.remessa)}` : ''}
                {l.venda ? ` −${fmt(l.venda)}` : ''}
                {l.retorno ? ` −${fmt(l.retorno)} (retorno)` : ''} → deveria {fmt(l.esperado)}
              </>
            )}
            {!editavel && (
              <>
                {' · '}
                {rotuloAtual}:{' '}
                <span className="font-semibold text-foreground">{fmt(l.quantidade_b)}</span>
              </>
            )}
          </p>
        </div>
        <Diferenca valor={l.diferenca} />
      </div>
      {editavel && (
        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
          <span className="text-xs font-semibold text-muted-foreground">Contou {rotuloAtual}</span>
          <CampoContou linha={l} onEditar={onEditar} usarEsperado={comMovimento} />
        </div>
      )}
    </li>
  );
}
