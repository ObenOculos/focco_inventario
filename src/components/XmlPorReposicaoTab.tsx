import { useEffect, useMemo, useState } from 'react';
import { format, subDays } from 'date-fns';
import { toast } from 'sonner';
import {
  FileCode,
  FileSpreadsheet,
  Loader2,
  PackageSearch,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Store,
  TriangleAlert,
} from 'lucide-react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { CaixaDeMarcacao } from '@/components/CaixaDeMarcacao';
import { FiltroCategorias } from '@/components/FiltroCategorias';
import { Pagination } from '@/components/Pagination';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { TableSkeleton } from '@/components/skeletons/TableSkeleton';
import { StatusInventarioBadge, rotuloStatusInventario } from '@/components/StatusInventarioBadge';

import { useIsMobile } from '@/hooks/use-mobile';
import { usePagination } from '@/hooks/usePagination';
import { useInventariosParaXmlQuery } from '@/hooks/useInventariosParaXmlQuery';
import { useCatalogoDeGradesQuery, useItensContadosQuery } from '@/hooks/useReposicaoMalaQuery';
import { useEstoqueExternoQuery, useEstoqueInternoQuery } from '@/hooks/usePanoramaQuery';
import { useErpMovimentosQuery } from '@/hooks/useConsultaErpQuery';
import {
  casaComSelecao,
  SELECAO_VAZIA,
  type SelecaoCategorias,
} from '@/lib/categoriasProduto';
import {
  DIAS_DE_COBERTURA,
  excedeDisponivel,
  filtrarReposicao,
  montarReposicao,
  pecas,
  pecasEUnidades,
  podePedir,
  RECORTE_PADRAO,
  ROTULO_SITUACAO,
  selecaoInicial,
  semRuido,
  unidades,
  type FocoReposicao,
  type LinhaReposicao,
  type RecorteReposicao,
  type SituacaoLinha,
} from '@/lib/reposicaoMala';
import { exportarReposicaoExcel } from '@/lib/exportarReposicaoExcel';
import {
  downloadXml,
  downloadXmlsAsZip,
  gerarXmlRetornoCiclone,
  LOJAS,
  nomeArquivoXml,
} from '@/lib/gerarXmlCiclone';

/**
 * Reposição da mala — o que mandar para o representante, pela venda dele.
 *
 * ## Três perguntas, nesta ordem, e nada mais na frente delas
 *
 *   1. **Quanto vendeu, quanto tem, quanto repor** — três números.
 *   2. **Quais peças** — a lista, que abre JÁ em "A repor". As outras situações (sem
 *      saldo na loja, em dia, sem venda) são abas do mesmo alternador, com a contagem de
 *      cada uma escrita nele.
 *   3. **O pedido** — rodapé com o total e as duas saídas (planilha e XML).
 *
 * A versão anterior respondia isso e mais: dois alternadores de escopo, um parágrafo de
 * explicação, três cartões, quatro quadros-filtro, duas faixas (contagem × ERP e saldo
 * negativo) e a lista aberta em "tudo" — 1.450 linhas para achar 1 peça a repor. O Erick
 * resumiu: "confuso". Saíram:
 *
 *   - **O ERP como base da mala** (coluna, alternador e faixa de divergência). A conferência
 *     do Erick é só remessa, venda e inventário; a mala é a CONTAGEM. O `montarReposicao`
 *     continua calculando o ERP — só a tela deixou de mostrá-lo.
 *   - **A faixa de saldo negativo.** O número negativo continua em vermelho na coluna
 *     "Na loja", que é onde ele é lido.
 *   - **O botão Consultar.** Escolher a contagem ou a loja já consulta: as duas escolhas
 *     são gestos deliberados, e o botão só acrescentava um clique e um estado vazio.
 *
 * ## Peça × unidade
 *
 * **Peça** é o produto distinto (código auxiliar); **unidade** é a quantidade física —
 * o vocabulário do Erick: "Repor 1 peça (2 unidades)". Ver `pecasEUnidades`.
 *
 * ## Carregando
 *
 * Skeleton no lugar exato dos números e da lista, desde o primeiro quadro — inclusive
 * quando a tela abre pela Central, antes de a lista de contagens chegar. Antes disso
 * aparecia por um instante "Escolha o inventário e consulte", que parecia erro.
 *
 * ## Uma loja só, e não "ambas"
 *
 * O pedido sai para UMA empresa, e o saldo que o justifica tem de ser o dela.
 */

/** Sentinela do `Select` — o Radix trata string vazia como "sem valor". */
const NENHUM = 'nenhum';

const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * A cor de cada situação. `repor` é o único `warning` — é o que pede ação; o resto é
 * estado, não alerta.
 */
const VARIANTE_SITUACAO: Record<SituacaoLinha, 'warning' | 'success' | 'neutral'> = {
  repor: 'warning',
  'na-mala': 'success',
  'sem-saldo': 'neutral',
  'sem-venda': 'neutral',
  inativa: 'neutral',
  'nao-oculos': 'neutral',
};

/** As janelas de venda oferecidas. 30 é o padrão porque é o ciclo da mala. */
const JANELAS_DE_VENDA = [7, 30, 60] as const;

/** A lista abre no que pede ação. "Tudo" continua a um clique. */
const RECORTE_INICIAL: RecorteReposicao = { ...RECORTE_PADRAO, foco: 'repor' };

/** As abas da lista. `tudo` é o foco nulo — o Segmentado precisa de string. */
type Aba = 'repor' | 'sem-saldo' | 'na-mala' | 'sem-venda' | 'tudo' | 'pedido';
const abaDoFoco = (f: FocoReposicao | null): Aba =>
  f === null ? 'tudo' : f === 'cadastro' || f === 'divergente' ? 'tudo' : f;
const focoDaAba = (a: Aba): FocoReposicao | null => (a === 'tudo' ? null : a);

interface Consulta {
  inventarioId: string;
  loja: number;
  /** Código do representante no Ciclone — terceiro da mala e vendedor da venda. */
  vendedor: number;
}

export function XmlPorReposicaoTab({
  inventarioInicial,
}: {
  /**
   * Abre já consultando este inventário, sem o seletor de contagem. É como a Central do
   * estoque abre a reposição de UMA mala sem fazer o gestor escolher de novo o que ele
   * acabou de clicar.
   */
  inventarioInicial?: string;
} = {}) {
  const { data: inventarios = [], isLoading: carregandoInventarios } =
    useInventariosParaXmlQuery();

  const [inventarioId, setInventarioId] = useState<string>(inventarioInicial ?? NENHUM);
  const [loja, setLoja] = useState<number>(LOJAS[LOJAS.length - 1].codigo);

  const [selecaoCategorias, setSelecaoCategorias] = useState<SelecaoCategorias>(SELECAO_VAZIA);
  const [busca, setBusca] = useState('');
  const [recorte, setRecorte] = useState<RecorteReposicao>(RECORTE_INICIAL);
  const [maisFiltros, setMaisFiltros] = useState(false);
  const [diasDeVenda, setDiasDeVenda] = useState<number>(DIAS_DE_COBERTURA);
  /** Código auxiliar → quantidade a repor. Estar no mapa é estar marcado. */
  const [selecao, setSelecao] = useState<Map<string, number>>(new Map());

  const [dialogAberto, setDialogAberto] = useState(false);
  const [tabela, setTabela] = useState<'venda' | 'remessa'>('remessa');
  const [segmentos, setSegmentos] = useState(1);
  const [gerando, setGerando] = useState(false);

  const mobile = useIsMobile();

  const escolhido = inventarios.find((i) => i.id === inventarioId) ?? null;
  const codigoErp = escolhido ? Number(escolhido.codigo_vendedor) : NaN;
  /**
   * A consulta nasce das escolhas, sem botão. Memoizada por PRIMITIVOS: a lista de
   * inventários é refeita a cada refetch, e depender dela recriaria a consulta — e
   * apagaria a busca e os filtros — sem o usuário ter mexido em nada.
   */
  const consulta = useMemo<Consulta | null>(
    () =>
      inventarioId !== NENHUM && Number.isFinite(codigoErp)
        ? { inventarioId, loja, vendedor: codigoErp }
        : null,
    [inventarioId, loja, codigoErp]
  );
  const semCodigoErp = !!escolhido && !Number.isFinite(codigoErp);
  const inventario = escolhido;

  const estoque = useEstoqueInternoQuery(
    consulta ? { empresas: [consulta.loja], nivel: 'produto' } : null
  );
  const catalogo = useCatalogoDeGradesQuery(!!consulta);
  const contagem = useItensContadosQuery(consulta?.inventarioId ?? null);
  // A mala pelo ERP ainda entra no cálculo (`montarReposicao` a exige), mas a tela não a
  // mostra — ver o cabeçalho do arquivo.
  const malaErp = useEstoqueExternoQuery(
    consulta ? { nivel: 'produto', terceiros: [consulta.vendedor] } : null
  );
  const janelaDeVenda = useMemo(() => {
    const hoje = new Date();
    return {
      de: format(subDays(hoje, diasDeVenda), 'yyyy-MM-dd'),
      ate: format(hoje, 'yyyy-MM-dd'),
    };
  }, [diasDeVenda]);
  const vendas = useErpMovimentosQuery(
    consulta ? { vendedor: consulta.vendedor, ...janelaDeVenda } : null
  );

  const reposicao = useMemo(() => {
    if (!estoque.data || !catalogo.data || !contagem.data || !malaErp.data || !vendas.data) {
      return null;
    }
    return montarReposicao(
      estoque.data,
      catalogo.data,
      contagem.data,
      malaErp.data,
      vendas.data.map((m) => ({ codigo_auxiliar: m.codigo_auxiliar, quantidade: m.venda })),
      { base: 'inventario', diasDeVenda }
    );
  }, [estoque.data, catalogo.data, contagem.data, malaErp.data, vendas.data, diasDeVenda]);

  // A sugestão nasce marcada, na quantidade que falta. Trocar a janela REFAZ a seleção:
  // a quantidade sugerida mudou, e manter a antiga misturaria duas contas no mesmo pedido.
  useEffect(() => {
    if (!reposicao) return;
    setSelecao(selecaoInicial(reposicao.linhas));
  }, [reposicao]);

  // Os filtros só voltam ao padrão numa consulta NOVA. Trocar a janela de venda é
  // continuar a mesma leitura.
  useEffect(() => {
    setSelecaoCategorias(SELECAO_VAZIA);
    setBusca('');
    setRecorte(RECORTE_INICIAL);
  }, [consulta]);

  const todas = useMemo(() => reposicao?.linhas ?? [], [reposicao]);
  /** A lista sem ruído (acessório, cor morta, piso), mas sem o foco — base das contagens. */
  const base = useMemo(() => semRuido(todas, recorte), [todas, recorte]);
  const recortadas = useMemo(
    () => filtrarReposicao(todas, recorte, selecao),
    [todas, recorte, selecao]
  );

  const filtradas = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return recortadas.filter((l) => {
      if (!casaComSelecao(l, selecaoCategorias)) return false;
      if (!termo) return true;
      return (
        l.codigo_auxiliar.toLowerCase().includes(termo) ||
        l.nome_produto.toLowerCase().includes(termo) ||
        l.modelo.toLowerCase().includes(termo)
      );
    });
  }, [recortadas, selecaoCategorias, busca]);

  const { paginatedData, ...paginacao } = usePagination({ data: filtradas, itemsPerPage: 25 });

  const resumo = useMemo(() => {
    const conta = (s: SituacaoLinha) => base.filter((l) => l.situacao === s).length;
    const repor = base.filter((l) => l.situacao === 'repor');
    return {
      vendeu: base.reduce((t, l) => t + Math.max(0, l.vendeu), 0),
      naMala: base.reduce((t, l) => t + l.naMala, 0),
      reporPecas: repor.length,
      reporUnidades: repor.reduce((t, l) => t + l.sugestao, 0),
      porAba: {
        repor: repor.length,
        'sem-saldo': conta('sem-saldo'),
        'na-mala': conta('na-mala'),
        'sem-venda': conta('sem-venda'),
        tudo: base.length,
      },
    };
  }, [base]);

  /**
   * O pedido: **tudo que está marcado**, filtro nenhum encolhe. Filtrar é gesto de
   * leitura; marcar é gesto de decisão. A aba "Pedido" mostra exatamente o que vai no
   * arquivo, e o diálogo lista item por item antes de gerar.
   */
  const pedido = useMemo(() => {
    if (selecao.size === 0) return [] as { linha: LinhaReposicao; quantidade: number }[];
    return todas
      .filter((l) => selecao.has(l.codigo_auxiliar))
      .map((l) => ({ linha: l, quantidade: selecao.get(l.codigo_auxiliar)! }));
  }, [selecao, todas]);

  /** Sempre sobre o pedido — o número do rodapé é o número do arquivo. */
  const totais = useMemo(() => {
    let qtd = 0;
    let valor = 0;
    for (const { linha, quantidade } of pedido) {
      qtd += quantidade;
      valor += quantidade * (tabela === 'remessa' ? linha.valor_remessa : linha.valor_produto);
    }
    return { pecas: pedido.length, unidades: qtd, valor };
  }, [pedido, tabela]);

  const alternar = (codigo: string, marcado: boolean) => {
    setSelecao((atual) => {
      const proximo = new Map(atual);
      // Marcar à mão parte da sugestão quando há uma; sem venda, uma unidade de sortimento.
      const sugestao = todas.find((l) => l.codigo_auxiliar === codigo)?.sugestao ?? 0;
      if (marcado) proximo.set(codigo, proximo.get(codigo) ?? Math.max(1, sugestao));
      else proximo.delete(codigo);
      return proximo;
    });
  };

  const ajustarQuantidade = (codigo: string, valor: number) => {
    setSelecao((atual) => {
      const proximo = new Map(atual);
      // Abaixo de 1 a linha deixa de ser item de pedido; some da seleção em vez de virar
      // item de quantidade zero, que o Ciclone aceitaria calado.
      if (!Number.isFinite(valor) || valor < 1) proximo.delete(codigo);
      else proximo.set(codigo, Math.floor(valor));
      return proximo;
    });
  };

  const handleExportar = () => {
    if (!consulta || !inventario) return;
    try {
      const arquivo = exportarReposicaoExcel(filtradas, {
        nomeVendedor: inventario.nome_vendedor,
        codigoVendedor: inventario.codigo_vendedor,
        loja: consulta.loja,
        dataInventario: format(new Date(inventario.data_inventario), 'dd/MM/yyyy'),
        selecao,
        tabela,
        diasDeVenda,
        baseMala: 'inventario',
      });
      toast.success('Planilha gerada.', { description: arquivo });
    } catch (erro) {
      console.error(erro);
      toast.error('Falha ao gerar a planilha.', {
        description: erro instanceof Error ? erro.message : 'Erro desconhecido',
      });
    }
  };

  const handleGerar = async () => {
    if (!consulta || !inventario) return;
    setGerando(true);
    try {
      const itens = pedido.map(({ linha, quantidade }) => ({
        codigo_auxiliar: linha.codigo_auxiliar,
        nome_produto: linha.nome_produto || linha.codigo_auxiliar,
        quantidade,
        valor_unitario: tabela === 'remessa' ? linha.valor_remessa : linha.valor_produto,
      }));

      if (itens.length === 0) {
        toast.error('Nenhuma peça marcada para repor.');
        return;
      }

      const pedidos = Math.min(Math.max(1, Math.min(10, segmentos)), itens.length);
      if (pedidos < segmentos) {
        toast.warning(`Só há ${pecas(itens.length)}. Gerando ${pedidos} pedido(s).`);
      }

      const baldes: (typeof itens)[] = Array.from({ length: pedidos }, () => []);
      itens.forEach((item, i) => baldes[i % pedidos].push(item));

      const base = nomeArquivoXml(
        'Reposicao da mala',
        `${inventario.nome_vendedor} ${inventario.codigo_vendedor}`,
        format(new Date(), 'dd-MM-yyyy'),
        `loja ${consulta.loja}`,
        `preco ${tabela}`
      );
      const arquivos = baldes.map((balde, i) => {
        const xml = gerarXmlRetornoCiclone({
          codigoVendedor: inventario.codigo_vendedor,
          nomeVendedor: inventario.nome_vendedor,
          codigoLoja: consulta.loja,
          itens: balde,
          sequencia: pedidos > 1 ? i + 1 : undefined,
          observacao: `REPOSICAO DA MALA: pecas a ENVIAR ao vendedor, para repor o que ele vendeu nos ultimos ${diasDeVenda} dias.${
            pedidos > 1 ? ` Parte ${i + 1} de ${pedidos}.` : ''
          }`.toUpperCase(),
        });
        const sufixo = pedidos > 1 ? `_parte-${i + 1}-de-${pedidos}` : '';
        return {
          nome: `${base}${sufixo}.xml`,
          conteudo: xml,
        };
      });

      if (pedidos > 1) {
        await downloadXmlsAsZip(
          arquivos,
          `${base}_${pedidos}-partes.zip`
        );
        toast.success(`ZIP gerado com ${pedidos} XMLs.`);
      } else {
        downloadXml(arquivos[0].conteudo, arquivos[0].nome);
        toast.success('XML de reposição gerado.');
      }
      setDialogAberto(false);
    } catch (erro) {
      console.error(erro);
      toast.error('Falha ao gerar XML.', {
        description: erro instanceof Error ? erro.message : 'Erro desconhecido',
      });
    } finally {
      setGerando(false);
    }
  };

  const erro = estoque.error ?? catalogo.error ?? contagem.error ?? malaErp.error ?? vendas.error;
  /**
   * Carregando = ainda não há o que mostrar. Inclui a abertura pela Central antes de a
   * lista de contagens chegar — sem isso a tela piscava "escolha o inventário".
   */
  const carregando =
    (!!inventarioInicial && carregandoInventarios) || (!!consulta && !reposicao && !erro);
  const aba = abaDoFoco(recorte.foco);
  const embutida = !!inventarioInicial;

  return (
    <div className="space-y-4">
      {/* ── Escopo: uma linha ─────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
        {embutida ? (
          inventario && (
            <div className="flex items-center gap-2 text-sm md:mr-auto md:self-center">
              <span className="text-muted-foreground">Contagem de</span>
              <span className="font-semibold tabular-nums">
                {format(new Date(inventario.data_inventario), 'dd/MM/yyyy')}
              </span>
              <StatusInventarioBadge status={inventario.status} />
            </div>
          )
        ) : (
          <div className="space-y-1.5 md:min-w-80 md:flex-1">
            <Label
              htmlFor="reposicao-inventario"
              className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
            >
              Contagem do representante
            </Label>
            <Select
              value={inventarioId}
              onValueChange={setInventarioId}
              disabled={carregandoInventarios}
            >
              <SelectTrigger id="reposicao-inventario">
                <SelectValue placeholder="Escolha a contagem" />
              </SelectTrigger>
              <SelectContent>
                {inventarios.length === 0 && (
                  <SelectItem value={NENHUM} disabled>
                    Nenhum inventário registrado
                  </SelectItem>
                )}
                {inventarios.map((inv) => (
                  <SelectItem key={inv.id} value={inv.id}>
                    {inv.nome_vendedor} · {format(new Date(inv.data_inventario), 'dd/MM/yyyy')} ·{' '}
                    {rotuloStatusInventario(inv.status)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="space-y-1.5">
          <Label
            htmlFor="reposicao-loja"
            className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
          >
            Sai da
          </Label>
          <Select value={String(loja)} onValueChange={(v) => setLoja(Number(v))}>
            <SelectTrigger id="reposicao-loja" className="md:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LOJAS.map((l) => (
                <SelectItem key={l.codigo} value={String(l.codigo)}>
                  {l.nome}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Venda dos últimos
          </p>
          <Segmentado<string>
            nome="Venda dos últimos"
            valor={String(diasDeVenda)}
            onValor={(v) => setDiasDeVenda(Number(v))}
            opcoes={JANELAS_DE_VENDA.map((d) => ({ valor: String(d), rotulo: `${d} dias` }))}
          />
        </div>
      </div>

      {/* ── Resultado ─────────────────────────────────────────────────────────── */}
      {semCodigoErp ? (
        <Alert variant="destructive">
          <TriangleAlert className="h-4 w-4" />
          <AlertDescription>
            Este representante não tem código do Ciclone (no app: “{escolhido?.codigo_vendedor}”).
            Sem ele não dá para achar a venda nem a mala.
          </AlertDescription>
        </Alert>
      ) : erro ? (
        <Alert variant="destructive">
          <TriangleAlert className="h-4 w-4" />
          <AlertDescription>Não foi possível montar a reposição: {erro.message}</AlertDescription>
        </Alert>
      ) : !consulta && !carregando ? (
        <Card>
          <CardContent className="flex flex-col items-center px-6 py-14 text-center">
            <PackageSearch className="mb-3 h-11 w-11 text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground">
              Escolha a contagem do representante para ver o que repor.
            </p>
          </CardContent>
        </Card>
      ) : carregando || !reposicao ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-24 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-11 w-full max-w-xl rounded-xl" />
          <TableSkeleton columns={5} rows={6} />
        </>
      ) : reposicao.graoDeModelo ? (
        <Alert variant="destructive">
          <TriangleAlert className="h-4 w-4" />
          <AlertDescription>
            O ERP respondeu com o saldo por <strong>modelo</strong>, sem cor — esta tela precisa
            do saldo por <strong>código auxiliar</strong>. Sinal de que a rota{' '}
            <code className="font-mono text-xs">/estoque?nivel=produto</code> não está no ar:
            gateway não reiniciado, ou Edge Function{' '}
            <code className="font-mono text-xs">erp-consulta</code> desatualizada.
          </AlertDescription>
        </Alert>
      ) : (
        <>
          {/* A conta da tela em três números: vendeu, tem, repor. */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Numero
              rotulo={`Vendeu em ${diasDeVenda} dias`}
              valor={resumo.vendeu.toLocaleString('pt-BR')}
              apoio={resumo.vendeu === 1 ? 'unidade' : 'unidades'}
            />
            <Numero
              rotulo="Tem na mala"
              valor={resumo.naMala.toLocaleString('pt-BR')}
              apoio={resumo.naMala === 1 ? 'unidade, pela contagem' : 'unidades, pela contagem'}
            />
            <Numero
              rotulo="Repor"
              valor={pecas(resumo.reporPecas)}
              apoio={unidades(resumo.reporUnidades)}
              destaque={resumo.reporPecas > 0}
            />
          </div>

          {/* A lista. As situações são abas, com a contagem (em peças) escrita nelas. */}
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <Segmentado<Aba>
                nome="Situação das peças"
                valor={aba}
                onValor={(a) => setRecorte((r) => ({ ...r, foco: focoDaAba(a) }))}
                opcoes={[
                  { valor: 'repor', rotulo: `A repor · ${resumo.porAba.repor}` },
                  { valor: 'sem-saldo', rotulo: `Sem saldo na loja · ${resumo.porAba['sem-saldo']}` },
                  { valor: 'na-mala', rotulo: `Mala em dia · ${resumo.porAba['na-mala']}` },
                  { valor: 'sem-venda', rotulo: `Sem venda · ${resumo.porAba['sem-venda']}` },
                  { valor: 'tudo', rotulo: `Tudo · ${resumo.porAba.tudo}` },
                  { valor: 'pedido', rotulo: `No pedido · ${totais.pecas}` },
                ]}
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative min-w-60 max-w-sm flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="reposicao-busca"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Buscar código ou nome"
                  aria-label="Buscar código ou nome"
                  className="pl-9"
                />
              </div>
              <FiltroCategorias
                linhas={recortadas}
                selecao={selecaoCategorias}
                onSelecao={setSelecaoCategorias}
                quantidadeDa={(l: LinhaReposicao) => Math.max(0, l.saldoLoja)}
              />
              <Button
                variant="ghost"
                onClick={() => setMaisFiltros((v) => !v)}
                aria-expanded={maisFiltros}
              >
                <SlidersHorizontal className="h-4 w-4" />
                Mais filtros
              </Button>
            </div>

            {maisFiltros && (
              <div className="flex flex-wrap items-start gap-x-8 gap-y-3 rounded-xl border border-border/80 p-3">
                <CaixaDeMarcacao
                  marcado={recorte.soOculos}
                  onMarcado={(v) => setRecorte((r) => ({ ...r, soOculos: v }))}
                  descricao="Tira estojo, flanela, expositor e afins."
                >
                  Só óculos
                </CaixaDeMarcacao>
                <CaixaDeMarcacao
                  marcado={recorte.ocultarInativas}
                  onMarcado={(v) => setRecorte((r) => ({ ...r, ocultarInativas: v }))}
                  descricao="Cores inativadas no Ciclone."
                >
                  Ocultar cores inativas
                </CaixaDeMarcacao>
                <div className="flex items-center gap-2">
                  <Label
                    htmlFor="reposicao-estoque-minimo"
                    className="whitespace-nowrap text-sm font-medium"
                  >
                    Só com pelo menos
                  </Label>
                  <Input
                    id="reposicao-estoque-minimo"
                    type="number"
                    min={0}
                    step={1}
                    value={recorte.estoqueMinimo || ''}
                    placeholder="0"
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setRecorte((r) => ({
                        ...r,
                        estoqueMinimo: Number.isFinite(n) && n > 0 ? Math.floor(n) : 0,
                      }));
                    }}
                    className="w-20 text-right tabular-nums"
                  />
                  <span className="text-sm text-muted-foreground">unidades na loja</span>
                </div>
              </div>
            )}

            {paginacao.totalItems === 0 ? (
              <div className="flex flex-col items-center rounded-xl border border-border/80 px-6 py-12 text-center">
                <PackageSearch className="mb-3 h-11 w-11 text-muted-foreground/50" />
                <p className="text-sm text-muted-foreground">
                  {busca || selecaoCategorias !== SELECAO_VAZIA
                    ? 'Nenhuma peça com esta busca ou categoria.'
                    : aba === 'repor'
                      ? 'Nada a repor: a mala já cobre a venda do período.'
                      : aba === 'pedido'
                        ? 'Nenhuma peça marcada para o pedido.'
                        : 'Nenhuma peça nesta situação.'}
                </p>
                {(busca || selecaoCategorias !== SELECAO_VAZIA) && (
                  <Button
                    variant="outline"
                    className="mt-3"
                    onClick={() => {
                      setBusca('');
                      setSelecaoCategorias(SELECAO_VAZIA);
                    }}
                  >
                    Limpar busca e categoria
                  </Button>
                )}
              </div>
            ) : (
              <>
                {mobile ? (
                  <div className="space-y-2">
                    {paginatedData.map((l) => (
                      <CartaoProduto
                        key={l.codigo_auxiliar}
                        linha={l}
                        mostrarSituacao={aba === 'tudo' || aba === 'pedido'}
                        quantidade={selecao.get(l.codigo_auxiliar)}
                        onAlternar={alternar}
                        onQuantidade={ajustarQuantidade}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-border/80">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/40 hover:bg-muted/40">
                          <TableHead className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            Peça
                          </TableHead>
                          <TableHead className="text-right text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            Na loja
                          </TableHead>
                          <TableHead className="text-right text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            Vendeu
                          </TableHead>
                          <TableHead className="text-right text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            Na mala
                          </TableHead>
                          <TableHead className="text-right text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            Repor
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {paginatedData.map((l) => (
                          <LinhaProduto
                            key={l.codigo_auxiliar}
                            linha={l}
                            mostrarSituacao={aba === 'tudo' || aba === 'pedido'}
                            quantidade={selecao.get(l.codigo_auxiliar)}
                            onAlternar={alternar}
                            onQuantidade={ajustarQuantidade}
                          />
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
                {paginacao.totalPages > 1 && <Pagination {...paginacao} unidade="peças" />}
              </>
            )}
          </div>

          {/* O pedido e as saídas. */}
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
              <div>
                <p className="text-sm font-semibold">
                  Pedido: {pecasEUnidades(totais.pecas, totais.unidades)}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {moeda(totais.valor)} pela tabela de {tabela === 'remessa' ? 'remessa' : 'venda'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="ghost"
                  // `base`, e não `todas`: se o usuário pôs piso de 5, restaurar não pode
                  // remarcar os que ele acabou de excluir do escopo.
                  onClick={() => setSelecao(selecaoInicial(base))}
                  disabled={base.length === 0}
                >
                  <RotateCcw className="h-4 w-4" />
                  Restaurar sugestão
                </Button>
                <Button
                  variant="outline"
                  onClick={handleExportar}
                  disabled={filtradas.length === 0}
                  title={`Exporta as ${pecas(filtradas.length)} da lista na tela`}
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  Excel
                </Button>
                <Button onClick={() => setDialogAberto(true)} disabled={totais.pecas === 0}>
                  <FileCode className="h-4 w-4" />
                  Gerar XML
                </Button>
              </div>
            </CardContent>
          </Card>
        </>
      )}

      <Dialog
        open={dialogAberto}
        onOpenChange={(aberto) => {
          if (!gerando) setDialogAberto(aberto);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Store className="h-5 w-5" />
              Gerar XML de reposição
            </DialogTitle>
            <DialogDescription>
              {pecasEUnidades(totais.pecas, totais.unidades)} para{' '}
              <strong>{inventario?.nome_vendedor}</strong>, saindo da{' '}
              {LOJAS.find((l) => l.codigo === consulta?.loja)?.nome}. Gerar só produz o arquivo —
              não altera o inventário nem registra nada no Ciclone.
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-xl border border-border/80">
            <p className="border-b border-border/80 bg-muted/40 px-3 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              O que vai no arquivo
            </p>
            <div className="max-h-52 overflow-y-auto">
              {pedido.map(({ linha, quantidade }) => (
                <div
                  key={linha.codigo_auxiliar}
                  className="flex items-center justify-between gap-3 border-b border-border/40 px-3 py-1.5 last:border-b-0"
                >
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-mono text-xs">{linha.codigo_auxiliar}</span>
                    <span className="ml-2 text-2xs text-muted-foreground">
                      {linha.nome_produto}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs tabular-nums">{unidades(quantidade)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2 py-2">
            <p className="text-sm font-medium">Tabela de preço</p>
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant={tabela === 'venda' ? 'default' : 'outline'}
                onClick={() => setTabela('venda')}
              >
                Venda
              </Button>
              <Button
                type="button"
                variant={tabela === 'remessa' ? 'default' : 'outline'}
                onClick={() => setTabela('remessa')}
              >
                Remessa
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Reposição de mala costuma sair por <strong>remessa</strong>.
            </p>
          </div>

          <div className="space-y-2 py-2">
            <p className="text-sm font-medium">Dividir em quantos pedidos?</p>
            <Select value={String(segmentos)} onValueChange={(v) => setSegmentos(Number(v))}>
              <SelectTrigger id="reposicao-segmentos">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n === 1 ? '1 pedido (sem dividir)' : `${n} pedidos`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Button className="w-full" onClick={handleGerar} disabled={gerando}>
            {gerando ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileCode className="h-4 w-4" />
            )}
            Gerar arquivo
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Um número grande, sem clique — a conta da sugestão, não um filtro. */
function Numero({
  rotulo,
  valor,
  apoio,
  destaque,
}: {
  rotulo: string;
  valor: string;
  apoio: string;
  destaque?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border p-4 ${
        destaque ? 'border-warning/30 bg-warning-subtle' : 'border-border/80 bg-card'
      }`}
    >
      <p
        className={`text-xs font-semibold uppercase tracking-wider ${
          destaque ? 'text-warning-strong' : 'text-muted-foreground'
        }`}
      >
        {rotulo}
      </p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${destaque ? 'text-warning-strong' : ''}`}>
        {valor}
      </p>
      <p className="text-xs text-muted-foreground">{apoio}</p>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────── */

interface LinhaProps {
  linha: LinhaReposicao;
  /** Na aba da própria situação o rótulo repetiria a aba; em "Tudo" e "No pedido" ele informa. */
  mostrarSituacao: boolean;
  quantidade: number | undefined;
  onAlternar: (codigo: string, marcado: boolean) => void;
  onQuantidade: (codigo: string, valor: number) => void;
}

/** O saldo da loja com o contexto que ele esconde quando é zero ou negativo. */
function SaldoDaLoja({ linha }: { linha: LinhaReposicao }) {
  return (
    <>
      <span
        className={`tabular-nums ${linha.cadastroFurado ? 'font-semibold text-destructive-strong' : ''}`}
      >
        {linha.saldoLoja}
      </span>
      {/* O "em malas" só aparece onde a pergunta nasce: saldo zero ou negativo com
          dezenas de unidades em poder de representantes. Em linha com saldo positivo
          seria ruído. */}
      {linha.saldoLoja <= 0 && linha.emTerceiro > 0 && (
        <span className="block text-2xs text-muted-foreground">
          <span className="tabular-nums">{linha.emTerceiro}</span> em malas
        </span>
      )}
      {linha.saldoLoja > 0 && linha.disponivel !== linha.saldoLoja && (
        <span className="block text-2xs text-muted-foreground">
          <span className="tabular-nums">{linha.disponivel}</span> disponíveis
        </span>
      )}
    </>
  );
}

/** Venda do período, com o ideal ao lado quando ele difere (janela ≠ 30 dias). */
function Vendeu({ linha }: { linha: LinhaReposicao }) {
  if (linha.vendeu === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <>
      <span className="tabular-nums">{linha.vendeu}</span>
      {linha.ideal !== linha.vendeu && linha.ideal > 0 && (
        <span className="block text-2xs text-muted-foreground">
          ideal <span className="tabular-nums">{linha.ideal}</span>
        </span>
      )}
    </>
  );
}

/** O que a mala tem pela contagem. Zero vira traço. */
function NumeroDaMala({ linha }: { linha: LinhaReposicao }) {
  if (linha.naMala === 0) return <span className="text-muted-foreground">—</span>;
  return <span className="tabular-nums">{linha.naMala}</span>;
}

function Situacao({ linha, mostrar }: { linha: LinhaReposicao; mostrar: boolean }) {
  if (!mostrar && !linha.cadastroFurado) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5">
      {mostrar && (
        <Badge variant={VARIANTE_SITUACAO[linha.situacao]}>{ROTULO_SITUACAO[linha.situacao]}</Badge>
      )}
      {/* Badge separado, e não outro valor de situação: saldo negativo convive com
          qualquer uma delas, e fundir os dois esconderia um dos achados. */}
      {linha.cadastroFurado && <Badge variant="destructive">saldo negativo</Badge>}
    </div>
  );
}

function ControleRepor({ linha, quantidade, onAlternar, onQuantidade }: LinhaProps) {
  const pedivel = podePedir(linha);
  const marcado = quantidade !== undefined;
  const id = `repor-${linha.codigo_auxiliar}`;

  // Sem caixa nem campo, em vez de desabilitados: um controle desabilitado promete que
  // existe um jeito de habilitá-lo, e aqui não existe — a loja não tem o que mandar.
  if (!pedivel) {
    return <span className="text-2xs text-muted-foreground">—</span>;
  }

  return (
    <div className="flex items-center justify-end gap-2">
      <Checkbox
        id={id}
        checked={marcado}
        onCheckedChange={(v) => onAlternar(linha.codigo_auxiliar, v === true)}
        aria-label={`Repor ${linha.codigo_auxiliar}`}
      />
      <Input
        type="number"
        min={0}
        step={1}
        aria-label={`Quantidade a repor de ${linha.codigo_auxiliar}`}
        value={quantidade ?? ''}
        placeholder="0"
        onChange={(e) => onQuantidade(linha.codigo_auxiliar, Number(e.target.value))}
        className="w-20 text-right tabular-nums"
      />
    </div>
  );
}

function LinhaProduto(props: LinhaProps) {
  const { linha, quantidade } = props;
  const excede = quantidade !== undefined && excedeDisponivel(linha, quantidade);
  const secundaria = linha.situacao === 'inativa' || linha.situacao === 'nao-oculos';

  return (
    <TableRow className={secundaria ? 'bg-muted/30 text-muted-foreground' : undefined}>
      <TableCell className="py-3">
        <span className="font-mono text-sm font-medium">{linha.codigo_auxiliar}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {linha.nome_produto}
          {(linha.cor_nome || linha.cor) && ` · ${linha.cor_nome || linha.cor}`}
        </span>
        <Situacao linha={linha} mostrar={props.mostrarSituacao} />
      </TableCell>
      <TableCell className="py-3 text-right">
        <SaldoDaLoja linha={linha} />
      </TableCell>
      <TableCell className="py-3 text-right">
        <Vendeu linha={linha} />
      </TableCell>
      <TableCell className="py-3 text-right">
        <NumeroDaMala linha={linha} />
      </TableCell>
      <TableCell className="py-3 text-right">
        <ControleRepor {...props} />
        {excede && (
          <p className="mt-1 text-2xs text-warning-strong">
            só <span className="tabular-nums">{linha.disponivel}</span> disponível
          </p>
        )}
      </TableCell>
    </TableRow>
  );
}

/** No mobile a tabela vira cartão, como manda o DESIGN_SYSTEM. */
function CartaoProduto(props: LinhaProps) {
  const { linha, quantidade } = props;
  const excede = quantidade !== undefined && excedeDisponivel(linha, quantidade);
  const secundaria = linha.situacao === 'inativa' || linha.situacao === 'nao-oculos';

  return (
    <div
      className={`rounded-xl border border-border/80 p-3 ${
        secundaria ? 'bg-muted/30 text-muted-foreground' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-sm font-medium">{linha.codigo_auxiliar}</p>
          <p className="truncate text-xs text-muted-foreground">
            {linha.nome_produto}
            {(linha.cor_nome || linha.cor) && ` · ${linha.cor_nome || linha.cor}`}
          </p>
          <Situacao linha={linha} mostrar={props.mostrarSituacao} />
        </div>
      </div>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <div>
            <p className="text-2xs uppercase tracking-wider text-muted-foreground">Na loja</p>
            <SaldoDaLoja linha={linha} />
          </div>
          <div>
            <p className="text-2xs uppercase tracking-wider text-muted-foreground">Vendeu</p>
            <Vendeu linha={linha} />
          </div>
          <div>
            <p className="text-2xs uppercase tracking-wider text-muted-foreground">Na mala</p>
            <NumeroDaMala linha={linha} />
          </div>
        </div>
        <ControleRepor {...props} />
      </div>

      {excede && (
        <p className="mt-2 text-2xs text-warning-strong">
          só <span className="tabular-nums">{linha.disponivel}</span> disponível na loja
        </p>
      )}
    </div>
  );
}
