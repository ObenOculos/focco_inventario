/**
 * Conferir a contagem — as duas conferências que o gerente faz, numa tabela só, e a
 * aprovação no mesmo lugar.
 *
 *   1. Contagem × contagem      — o que tinha na anterior e o que tem agora.
 *   2. + Remessa − Venda        — o que DEVERIA ter (anterior + enviado − vendido) e o
 *                                 que tem.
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
import { useEffect, useMemo, useState } from 'react';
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
import { Pagination } from '@/components/Pagination';
import { TableSkeleton } from '@/components/skeletons/TableSkeleton';
import { StatusInventarioBadge, rotuloStatusInventario } from '@/components/StatusInventarioBadge';
import { selecaoPadrao } from '@/components/RegrasConciliacaoDialog';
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
  empresasDaEscolha,
  useErpMovimentosQuery,
  useErpRegrasQuery,
  type MovimentoErp,
} from '@/hooks/useConsultaErpQuery';
import {
  codigosSoMovimento,
  janelaDeReconciliacao,
  janelaValida,
  reconciliarLinhas,
} from '@/lib/reconciliacao';
import { pecas } from '@/lib/reposicaoMala';

type Modo = 'contagens' | 'movimento';
type Recorte = 'diferencas' | 'tudo';

// Referências estáveis: `?? new Map()` criaria um mapa novo a cada render e faria os
// useMemo de baixo recalcularem sempre.
const SEM_MAPA = new Map<string, MovimentoErp>();
const SEM_FICHAS = new Map<string, FichaProduto>();
const SEM_LINHAS: LinhaComparacao[] = [];
const CAMPOS_BUSCA: (keyof LinhaExibida)[] = ['codigo_auxiliar', 'nome_produto'];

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
  contagens,
  inventarioInicial,
  onAprovada,
}: {
  codigo: string;
  nome: string;
  /** Contagens deste representante, a mais recente primeiro. */
  contagens: InventarioOpcao[];
  /** Abre nesta contagem (link `?inventario=`); sem ela, na que espera aprovação. */
  inventarioInicial: string | null;
  /** Depois de aprovar: a página oferece o próximo passo, repor. */
  onAprovada: () => void;
}) {
  const isMobile = useIsMobile();
  const queryClient = useQueryClient();

  const [idAtual, setIdAtual] = useState('');
  const [idAnterior, setIdAnterior] = useState('');
  const [modo, setModo] = useState<Modo>('contagens');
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

  const atual = contagens.find((c) => c.id === idAtual) ?? null;
  const anterior = contagens.find((c) => c.id === idAnterior) ?? null;
  /** Só contagens mais antigas que a atual servem de comparação. */
  const candidatasAnterior = useMemo(
    () => (atual ? contagens.filter((c) => c.data_inventario < atual.data_inventario) : []),
    [contagens, atual]
  );

  const trocarAtual = (id: string) => {
    setIdAtual(id);
    setEdicoes({});
    const nova = contagens.find((c) => c.id === id);
    setIdAnterior(
      nova ? (contagens.find((c) => c.data_inventario < nova.data_inventario)?.id ?? '') : ''
    );
  };

  const comparacao = useComparacaoQuery(idAnterior || null, idAtual || null);
  const linhas = comparacao.data ?? SEM_LINHAS;

  // ── Remessa e venda do ERP (só no segundo modo) ────────────────────────────
  const comMovimento = modo === 'movimento' && !!anterior && !!atual;
  const consultaRegras = useErpRegrasQuery(comMovimento);
  const janela = useMemo(
    () =>
      anterior && atual
        ? janelaDeReconciliacao(diaIso(anterior.data_inventario), diaIso(atual.data_inventario))
        : null,
    [anterior, atual]
  );
  const codigoErp = Number(codigo);

  /**
   * Os mesmos padrões da Conferência: regras do gateway sem retoque, as duas empresas,
   * data de EMISSÃO (a do pedido fica mais perto do envio físico que a da nota). Uma
   * consulta só serve remessa e venda, porque aqui as duas janelas são a mesma.
   */
  const params = useMemo(() => {
    if (!comMovimento || !janela || !janelaValida(janela) || !consultaRegras.data) return null;
    if (!Number.isFinite(codigoErp)) return null;
    const p = selecaoPadrao(consultaRegras.data);
    return {
      vendedor: codigoErp,
      de: janela.de,
      ate: janela.ate,
      empresas: empresasDaEscolha('ambas'),
      base_data: 'emissao' as const,
      tipos_venda: p.tiposVenda,
      tipos_remessa: p.tiposRemessa,
      operacoes: p.operacoes,
    };
  }, [comMovimento, janela, consultaRegras.data, codigoErp]);

  const consultaMov = useErpMovimentosQuery(params);
  const movPorChave = useMemo(
    () =>
      comMovimento && consultaMov.data
        ? new Map(consultaMov.data.map((m) => [m.key, m] as const))
        : SEM_MAPA,
    [comMovimento, consultaMov.data]
  );

  const codigosSemContagem = useMemo(
    () => (movPorChave.size ? codigosSoMovimento(linhas, movPorChave, movPorChave) : []),
    [linhas, movPorChave]
  );
  const consultaFichas = useFichasProdutosQuery(codigosSemContagem);
  const fichas = consultaFichas.data ?? SEM_FICHAS;

  /** Ordem e recorte saem do número GRAVADO: corrigir uma linha não a faz pular de lugar. */
  const todas = useMemo(
    () => reconciliarLinhas(linhas, movPorChave, movPorChave, fichas).sort(ordenar),
    [linhas, movPorChave, fichas]
  );

  const carregandoMovimento =
    comMovimento &&
    (consultaRegras.isLoading || consultaMov.isLoading || consultaFichas.isLoading);
  const erroMovimento = comMovimento ? (consultaRegras.error ?? consultaMov.error) : null;
  const pronto = !comparacao.isLoading && !carregandoMovimento && !erroMovimento;

  const editavel = ehAguardando(atual?.status);
  const totalEdicoes = Object.keys(edicoes).length;

  /** A linha como fica com a correção digitada. */
  const comEdicao = (l: LinhaExibida): LinhaExibida => {
    const e = edicoes[l.codigo_auxiliar];
    return e === undefined ? l : { ...l, quantidade_b: e, diferenca: e - l.esperado };
  };

  // ── Resumo (já com as correções, para o gerente ver o efeito antes de salvar) ─
  const resumo = useMemo(() => {
    let contou = 0;
    let base = 0;
    let faltam = 0;
    let sobram = 0;
    let valorFalta = 0;
    let bateu = 0;
    for (const original of todas) {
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
    return { contou, base, faltam, sobram, valorFalta, bateu, produtos: todas.length };
  }, [todas, edicoes]);

  const comDiferenca = useMemo(() => todas.filter((l) => l.diferenca !== 0).length, [todas]);
  const visiveis = useMemo(
    () => (recorte === 'diferencas' ? todas.filter((l) => l.diferenca !== 0) : todas),
    [todas, recorte]
  );
  const paginacao = usePagination({
    data: visiveis,
    itemsPerPage: 50,
    searchTerm: busca,
    searchFields: CAMPOS_BUSCA,
  });

  const rotuloAnterior = anterior ? diaCurto(anterior.data_inventario) : 'Antes';
  const rotuloAtual = atual ? diaCurto(atual.data_inventario) : 'Agora';
  const movimentoNaTela = comMovimento && pronto;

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
          ? { '+ Remessa': l.remessa, '− Venda': l.venda, '= Deveria ter': l.esperado }
          : {}),
        [`Contagem ${rotuloAtual}`]: l.quantidade_b,
        Diferença: l.diferenca,
        'Valor unitário': l.valor_unitario,
        'Diferença R$': l.diferenca * l.valor_unitario,
      }));
      const ws = XLSX.utils.json_to_sheet(linhasPlanilha);
      ws['!cols'] = Object.keys(linhasPlanilha[0]).map((k) => ({
        wch: k === 'Produto' ? 40 : k === 'Código' ? 16 : Math.max(10, k.length + 2),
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

  return (
    <div className="space-y-6">
      {/* O que comparar — duas escolhas, em frase. */}
      <Card>
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <span className="text-sm font-semibold">Contagem de</span>
            <SeletorContagem
              valor={idAtual}
              opcoes={contagens}
              onValor={trocarAtual}
              rotulo="Contagem a conferir"
              desabilitado={totalEdicoes > 0}
            />
            <span className="text-sm font-semibold">comparada com</span>
            {candidatasAnterior.length > 0 ? (
              <SeletorContagem
                valor={idAnterior}
                opcoes={candidatasAnterior}
                onValor={setIdAnterior}
                rotulo="Contagem anterior"
                desabilitado={totalEdicoes > 0}
              />
            ) : (
              <span className="text-sm text-muted-foreground">
                nenhuma — é a primeira contagem desta mala
              </span>
            )}
          </div>

          <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-4">
            <Segmentado<Modo>
              nome="Forma de comparar"
              valor={modo}
              onValor={setModo}
              opcoes={[
                { valor: 'contagens', rotulo: 'Contagem × contagem' },
                { valor: 'movimento', rotulo: '+ Remessa − Venda' },
              ]}
            />
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Info className="h-3.5 w-3.5 shrink-0" />
              {modo === 'movimento' && janela
                ? `Soma o que foi enviado e tira o que foi vendido entre ${format(
                    new Date(`${janela.de}T12:00:00`),
                    'dd/MM'
                  )} e ${format(new Date(`${janela.ate}T12:00:00`), 'dd/MM')}.`
                : 'Compara uma contagem com a outra, peça a peça.'}
            </p>
          </div>
        </CardContent>
      </Card>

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

      {modo === 'movimento' && !anterior && (
        <Alert variant="info">
          <AlertDescription>
            Escolha uma contagem anterior: é dela que parte a conta do que deveria ter.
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

      {/* Os quatro números que respondem "a mala está certa?". */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Numero
          rotulo={`Contou ${rotuloAtual}`}
          valor={pronto ? fmt(resumo.contou) : null}
          apoio="unidades"
        />
        <Numero
          rotulo={movimentoNaTela ? 'Deveria ter' : `Tinha ${rotuloAnterior}`}
          valor={pronto ? (anterior ? fmt(resumo.base) : '—') : null}
          apoio={anterior ? 'unidades' : 'sem contagem anterior'}
        />
        <Numero
          rotulo="Diferença"
          valor={pronto ? (anterior ? comSinal(resumo.contou - resumo.base) : '—') : null}
          tom={
            !pronto || !anterior || resumo.contou === resumo.base
              ? undefined
              : resumo.contou < resumo.base
                ? 'falta'
                : 'sobra'
          }
          apoio={
            anterior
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
              ? anterior && resumo.produtos > 0
                ? `${Math.round((resumo.bateu / resumo.produtos) * 100)}%`
                : '—'
              : null
          }
          apoio={anterior ? `${fmt(resumo.bateu)} de ${pecas(resumo.produtos)}` : undefined}
        />
      </div>

      {/* A tabela. */}
      <Card>
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <Segmentado<Recorte>
                nome="Linhas exibidas"
                valor={recorte}
                onValor={setRecorte}
                opcoes={[
                  { valor: 'diferencas', rotulo: `Só diferenças · ${fmt(comDiferenca)}` },
                  { valor: 'tudo', rotulo: `Tudo · ${fmt(todas.length)}` },
                ]}
              />
              {atual && <StatusInventarioBadge status={atual.status} />}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-1 lg:w-72 lg:flex-none">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Buscar código ou produto"
                  aria-label="Buscar código ou produto"
                  className="pl-9"
                />
              </div>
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
                    <Button variant="outline" size="icon" aria-label="Mais ações da contagem">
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
                <p className="text-xs text-muted-foreground">Buscando remessas e vendas no ERP…</p>
              )}
              <TableSkeleton columns={comMovimento ? 8 : 5} rows={8} />
            </div>
          ) : paginacao.totalItems === 0 ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <Check className="h-11 w-11 text-muted-foreground/50" />
              <p className="text-sm text-muted-foreground">
                {busca
                  ? 'Nada encontrado com essa busca.'
                  : recorte === 'diferencas'
                    ? 'Nenhuma diferença. Tudo bateu.'
                    : 'Nenhuma peça nesta comparação.'}
              </p>
              {busca ? (
                <Button variant="outline" onClick={() => setBusca('')}>
                  Limpar busca
                </Button>
              ) : recorte === 'diferencas' && todas.length > 0 ? (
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
                <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 text-left">Produto</th>
                    <th className="px-4 py-3 text-right">{rotuloAnterior}</th>
                    {movimentoNaTela && (
                      <>
                        <th className="px-4 py-3 text-right">+ Remessa</th>
                        <th className="px-4 py-3 text-right">− Venda</th>
                        <th className="px-4 py-3 text-right">= Deveria</th>
                      </>
                    )}
                    <th className="px-4 py-3 text-right">{rotuloAtual}</th>
                    <th className="px-4 py-3 text-right">Diferença</th>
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
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">{fmt(l.quantidade_a)}</td>
                        {movimentoNaTela && (
                          <>
                            <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                              {l.remessa ? `+${fmt(l.remessa)}` : '·'}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                              {l.venda ? `−${fmt(l.venda)}` : '·'}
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
                            <span className="font-semibold tabular-nums">{fmt(l.quantidade_b)}</span>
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

function SeletorContagem({
  valor,
  opcoes,
  onValor,
  rotulo,
  desabilitado,
}: {
  valor: string;
  opcoes: InventarioOpcao[];
  onValor: (id: string) => void;
  rotulo: string;
  desabilitado?: boolean;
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
  return (
    <Card>
      <CardContent className="p-5">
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
            <p className={`mt-1 text-2xl font-bold tabular-nums ${cor}`}>{valor}</p>
            {apoio && <p className="mt-1 text-xs text-muted-foreground">{apoio}</p>}
          </>
        )}
      </CardContent>
    </Card>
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
  linha: LinhaExibida;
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
          <p className="mt-1 text-xs tabular-nums text-muted-foreground">
            {rotuloAnterior}: {fmt(l.quantidade_a)}
            {comMovimento && (
              <>
                {l.remessa ? ` +${fmt(l.remessa)}` : ''}
                {l.venda ? ` −${fmt(l.venda)}` : ''} → deveria {fmt(l.esperado)}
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
