/**
 * Ficha da mala — as duas conferências que o gerente faz, numa tabela só.
 *
 *   1. Contagem × contagem      — o que tinha na anterior e o que tem agora.
 *   2. + Remessa − Venda        — o que DEVERIA ter (anterior + enviado − vendido) e o
 *                                 que tem.
 *
 * Existe porque essas duas perguntas viviam em telas diferentes (Comparar Inventários e
 * Conferência), cada uma com seus seletores e filtros, e o gerente acabava imprimindo o
 * Excel para cruzar à mão. Aqui o segundo modo é o primeiro com três colunas a mais:
 * trocar de modo não muda a tabela de lugar, só a completa.
 *
 * SIMPLES DE PROPÓSITO. Nenhum ajuste de janela, regra ou empresa: valem os padrões que o
 * Comparativo já usa. Quem precisar afinar parâmetro continua tendo o Comparar
 * Inventários. A conta mora em `reconciliarLinhas` — a mesma do Comparar —, então as
 * duas telas não podem discordar.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import { toast } from 'sonner';
import {
  ArrowLeft,
  Check,
  ClipboardCheck,
  Download,
  Info,
  PackageSearch,
  Search,
} from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { PageLoader } from '@/components/PageLoader';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { Pagination } from '@/components/Pagination';
import { TableSkeleton } from '@/components/skeletons/TableSkeleton';
import { rotuloStatusInventario } from '@/components/StatusInventarioBadge';
import { selecaoPadrao } from '@/components/RegrasConciliacaoDialog';
import { usePagination } from '@/hooks/usePagination';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  useComparacaoQuery,
  useFichasProdutosQuery,
  useInventariosOpcoesQuery,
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

export default function FichaMala() {
  const { codigo = '' } = useParams<{ codigo: string }>();
  const [searchParams] = useSearchParams();
  const isMobile = useIsMobile();

  const { data: opcoes = [], isLoading: carregandoOpcoes } = useInventariosOpcoesQuery();

  /** Contagens deste representante, a mais recente primeiro (a consulta já vem assim). */
  const contagens = useMemo(
    () => opcoes.filter((o) => o.codigo_vendedor === codigo),
    [opcoes, codigo]
  );
  const nome = contagens[0]?.nome_vendedor ?? `Vendedor ${codigo}`;

  const [idAtual, setIdAtual] = useState('');
  const [idAnterior, setIdAnterior] = useState('');
  const [modo, setModo] = useState<Modo>('contagens');
  const [recorte, setRecorte] = useState<Recorte>('diferencas');
  const [busca, setBusca] = useState('');

  // Abre na contagem pedida pelo link (`?inventario=`) ou na mais recente, e compara com
  // a imediatamente anterior — o par que o gerente quer em quase todo caso.
  useEffect(() => {
    if (contagens.length === 0 || idAtual) return;
    const pedida = searchParams.get('inventario');
    const atual = contagens.find((c) => c.id === pedida) ?? contagens[0];
    setIdAtual(atual.id);
    setIdAnterior(contagens.find((c) => c.data_inventario < atual.data_inventario)?.id ?? '');
  }, [contagens, idAtual, searchParams]);

  const atual = contagens.find((c) => c.id === idAtual) ?? null;
  const anterior = contagens.find((c) => c.id === idAnterior) ?? null;
  /** Só contagens mais antigas que a atual servem de comparação. */
  const candidatasAnterior = useMemo(
    () => (atual ? contagens.filter((c) => c.data_inventario < atual.data_inventario) : []),
    [contagens, atual]
  );

  const trocarAtual = (id: string) => {
    setIdAtual(id);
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

  const todas = useMemo(
    () => reconciliarLinhas(linhas, movPorChave, movPorChave, fichas).sort(ordenar),
    [linhas, movPorChave, fichas]
  );

  const carregandoMovimento =
    comMovimento &&
    (consultaRegras.isLoading || consultaMov.isLoading || consultaFichas.isLoading);
  const erroMovimento = comMovimento ? (consultaRegras.error ?? consultaMov.error) : null;
  const pronto = !comparacao.isLoading && !carregandoMovimento && !erroMovimento;

  // ── Resumo ──────────────────────────────────────────────────────────────────
  const resumo = useMemo(() => {
    let contou = 0;
    let base = 0;
    let faltam = 0;
    let sobram = 0;
    let valorFalta = 0;
    let bateu = 0;
    for (const l of todas) {
      contou += l.quantidade_b;
      base += l.esperado;
      if (l.diferenca < 0) {
        faltam -= l.diferenca;
        valorFalta -= l.diferenca * l.valor_unitario;
      } else if (l.diferenca > 0) sobram += l.diferenca;
      else bateu += 1;
    }
    return { contou, base, faltam, sobram, valorFalta, bateu, produtos: todas.length };
  }, [todas]);

  const comDiferenca = todas.length - resumo.bateu;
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
      const linhasPlanilha = paginacao.filteredData.map((l) => ({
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

  if (carregandoOpcoes) return <PageLoader />;

  const aguardaAprovacao = atual?.status === 'pendente' || atual?.status === 'revisao';

  return (
    <AppLayout>
      <div className="space-y-6">
        <div>
          <Button variant="ghost" size="sm" asChild className="-ml-2">
            <Link to="/central">
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              Central do estoque
            </Link>
          </Button>
        </div>

        <PageHeader
          title={nome}
          description="Contagem peça a peça"
          isFetching={comparacao.isFetching || consultaMov.isFetching}
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={exportar}
                disabled={!pronto || exportando || todas.length === 0}
              >
                <Download className="mr-1.5 h-4 w-4" />
                Excel
              </Button>
              {aguardaAprovacao && (
                <Button asChild>
                  <Link to={`/conferencia?inventario=${atual!.id}`}>
                    <ClipboardCheck className="mr-1.5 h-4 w-4" />
                    Aprovar
                  </Link>
                </Button>
              )}
            </div>
          }
        />

        {contagens.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
              <PackageSearch className="h-11 w-11 text-muted-foreground/50" />
              <p className="text-sm text-muted-foreground">Este representante ainda não contou a mala.</p>
              <Button variant="outline" asChild>
                <Link to="/central">Voltar para a Central</Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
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
                  />
                  <span className="text-sm font-semibold">comparada com</span>
                  {candidatasAnterior.length > 0 ? (
                    <SeletorContagem
                      valor={idAnterior}
                      opcoes={candidatasAnterior}
                      onValor={setIdAnterior}
                      rotulo="Contagem anterior"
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
                  {modo === 'movimento' && janela && (
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Info className="h-3.5 w-3.5 shrink-0" />
                      Notas de {format(new Date(`${janela.de}T12:00:00`), 'dd/MM')} a{' '}
                      {format(new Date(`${janela.ate}T12:00:00`), 'dd/MM')}.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>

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
                valor={pronto ? fmt(resumo.contou) : '…'}
                apoio={pronto ? 'unidades' : undefined}
              />
              <Numero
                rotulo={movimentoNaTela ? 'Deveria ter' : `Tinha ${rotuloAnterior}`}
                valor={pronto ? (anterior ? fmt(resumo.base) : '—') : '…'}
                apoio={pronto && anterior ? 'unidades' : undefined}
              />
              <Numero
                rotulo="Diferença"
                valor={pronto && anterior ? comSinal(resumo.contou - resumo.base) : pronto ? '—' : '…'}
                tom={
                  !pronto || !anterior || resumo.contou === resumo.base
                    ? undefined
                    : resumo.contou < resumo.base
                      ? 'falta'
                      : 'sobra'
                }
                apoio={
                  pronto && anterior
                    ? `faltam ${fmt(resumo.faltam)} · sobram ${fmt(resumo.sobram)} unidades${
                        resumo.valorFalta > 0 ? ` · ${reais(resumo.valorFalta)} em falta` : ''
                      }`
                    : undefined
                }
              />
              <Numero
                rotulo="Bateu"
                valor={
                  pronto && anterior && resumo.produtos > 0
                    ? `${Math.round((resumo.bateu / resumo.produtos) * 100)}%`
                    : pronto
                      ? '—'
                      : '…'
                }
                apoio={
                  pronto && anterior
                    ? `${fmt(resumo.bateu)} de ${fmt(resumo.produtos)} peças`
                    : undefined
                }
              />
            </div>

            {/* A tabela. */}
            <Card>
              <CardContent className="space-y-4 p-5">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <Segmentado<Recorte>
                    nome="Linhas exibidas"
                    valor={recorte}
                    onValor={setRecorte}
                    opcoes={[
                      { valor: 'diferencas', rotulo: `Só diferenças (${fmt(comDiferenca)})` },
                      { valor: 'tudo', rotulo: `Tudo (${fmt(todas.length)})` },
                    ]}
                  />
                  <div className="relative md:w-72">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={busca}
                      onChange={(e) => setBusca(e.target.value)}
                      placeholder="Buscar código ou produto"
                      aria-label="Buscar código ou produto"
                      className="pl-9"
                    />
                  </div>
                </div>

                {!pronto ? (
                  <div className="space-y-2">
                    {carregandoMovimento && (
                      <p className="text-xs text-muted-foreground">Buscando remessas e vendas no ERP…</p>
                    )}
                    <TableSkeleton columns={movimentoNaTela || comMovimento ? 8 : 5} rows={8} />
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
                    {paginacao.paginatedData.map((l) => (
                      <CartaoLinha
                        key={l.codigo_auxiliar}
                        linha={l}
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
                        {paginacao.paginatedData.map((l) => (
                          <tr
                            key={l.codigo_auxiliar}
                            className="border-t border-border/60 hover:bg-muted/30"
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
                            <td className="px-4 py-3 text-right font-semibold tabular-nums">
                              {fmt(l.quantidade_b)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <Diferenca valor={l.diferenca} />
                            </td>
                          </tr>
                        ))}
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
          </>
        )}
      </div>
    </AppLayout>
  );
}

function SeletorContagem({
  valor,
  opcoes,
  onValor,
  rotulo,
}: {
  valor: string;
  opcoes: InventarioOpcao[];
  onValor: (id: string) => void;
  rotulo: string;
}) {
  return (
    <Select value={valor} onValueChange={onValor}>
      <SelectTrigger className="md:w-64" aria-label={rotulo}>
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

const comSinal = (n: number) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '0');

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
  valor: string;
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
        <p className={`mt-1 text-2xl font-bold tabular-nums ${cor}`}>{valor}</p>
        {apoio && <p className="mt-1 text-xs text-muted-foreground">{apoio}</p>}
      </CardContent>
    </Card>
  );
}

/** A mesma linha no celular: a conta numa frase, a diferença à direita. */
function CartaoLinha({
  linha: l,
  comMovimento,
  rotuloAnterior,
  rotuloAtual,
}: {
  linha: LinhaExibida;
  comMovimento: boolean;
  rotuloAnterior: string;
  rotuloAtual: string;
}) {
  return (
    <li className="flex items-center justify-between gap-3 rounded-xl border border-border/80 p-3">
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
          {' · '}
          {rotuloAtual}: <span className="font-semibold text-foreground">{fmt(l.quantidade_b)}</span>
        </p>
      </div>
      <Diferenca valor={l.diferenca} />
    </li>
  );
}
