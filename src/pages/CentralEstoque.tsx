import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { format, startOfYear, subDays } from 'date-fns';
import {
  Briefcase,
  CalendarX,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  PackagePlus,
  TrendingDown,
} from 'lucide-react';
import { CartaoResumo } from '@/components/CartaoResumo';
import { useIsFetching, useQueries, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { RemessasPorRepresentante } from '@/components/central/RemessasPorRepresentante';
import { VendasDoGrupo } from '@/components/central/VendasDoGrupo';
import { Diferenca } from '@/components/central/TresEstoquesMala';
import {
  useMovimentoDasMalas,
  useTresEstoquesDasMalas,
  type BaseInventario,
  type MalaTres,
  type MovimentoNoPeriodo,
} from '@/hooks/useTresEstoquesDasMalas';
import { FiltroSelect } from '@/components/central/FiltroSelect';
import { FiltroPeriodo } from '@/components/central/FiltroPeriodo';
import { ULTIMOS_30_DIAS, type Periodo } from '@/lib/periodo';
import { Input } from '@/components/ui/input';
import { somarTres } from '@/lib/tresEstoques';
import { nomeCurto } from '@/lib/faturamentoFocco';
import { EstoqueGrupo } from '@/components/central/EstoqueGrupo';
import { useEstoqueDoGrupo } from '@/hooks/useEstoqueDoGrupo';
import { FiltroLocais } from '@/components/central/FiltroLocais';
import { ID_MALAS, type EmpresaGrupo } from '@/lib/estoqueUnificado';
import { PerguntaRepresentante } from '@/components/mala/PerguntaRepresentante';
import { usePerguntasDasMalas } from '@/hooks/usePerguntasDasMalas';
import { LocalizarProduto } from '@/components/central/LocalizarProduto';
import { MovimentacaoMensal } from '@/components/central/MovimentacaoMensal';
import { EstoqueParado } from '@/components/central/EstoqueParado';
import { RemessasRetornos } from '@/components/central/RemessasRetornos';
import { ReposicaoOperacoes } from '@/components/central/ReposicaoOperacoes';
import { SecaoRecolhivel } from '@/components/SecaoRecolhivel';
import { BotaoAtualizar } from '@/components/BotaoAtualizar';
import { Segmentado, type OpcaoSegmento } from '@/components/comparativo/Segmentado';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useVendedoresQuery } from '@/hooks/useVendedoresQuery';
import { useInventariosOpcoesQuery } from '@/hooks/useCompararInventariosQuery';
import { StatusInventarioBadge } from '@/components/StatusInventarioBadge';
import { useInventariosAguardandoQuery } from '@/hooks/useDashboardQuery';
import { opcoesMovimentos } from '@/hooks/useConsultaErpQuery';
import { opcoesItensContados, useCatalogoDeGradesQuery } from '@/hooks/useReposicaoMalaQuery';
import { DIAS_DE_COBERTURA, montarReposicao, pecas, unidades } from '@/lib/reposicaoMala';
import {
  useEstoqueInternoQuery,
  useEstoqueInventariadoQuery,
  opcoesEstoqueExterno,
} from '@/hooks/usePanoramaQuery';
import {
  DIAS_VENCIDA,
  LOJA_PADRAO,
  giroDaMala,
  montarCentral,
  somarContagens,
  cicloDaMala,
  type EtapaCiclo,
  type GiroMala,
  type IdadeContagem,
  type LinhaMala,
} from '@/lib/centralEstoque';

/**
 * Central do estoque — a porta de entrada do gestor.
 *
 * Uma lista de malas, cada uma com o próximo passo escrito. Clicar abre a página da mala
 * (`/central/mala/:codigo`), onde se confere, aprova e repõe — tudo num lugar só. Antes
 * havia um painel lateral com o ciclo e janelas por cima; para quem usa pouco sistema,
 * "clico na pessoa e vejo tudo dela" é mais fácil de aprender do que três portas.
 *
 * O saldo do ERP por mala saiu (decisão do Erick, 2026-12-03): a conferência é contagem,
 * remessa e venda. O ERP fica só no cartão do estoque, que é visão, não conta.
 */

const fmt = (n: number) => n.toLocaleString('pt-BR');
/** O que o quadro de "Precisa de você" filtra na lista. */
type Filtro = 'contar' | 'aprovar' | 'repor' | 'sem-venda';

const ROTULO_FILTRO: Record<Filtro, string> = {
  contar: 'Pedir contagem',
  aprovar: 'Aprovar contagem',
  repor: 'A repor',
  'sem-venda': 'Sem venda em 30 dias',
};

/**
 * `combine` estável (fora do componente): o react-query só refaz o resultado quando
 * alguma consulta muda. Sem isso a lista viria nova a cada render e o `useMemo` do
 * giro recalcularia sete reposições inteiras a toda tecla.
 */
function soOsDados<T>(resultados: { data?: T; isError: boolean }[]) {
  return {
    dados: resultados.map((r) => r.data),
    falhou: resultados.some((r) => r.isError),
  };
}

/**
 * Venda e reposição de cada mala: a conta da aba Repor, rodada para todas de uma vez.
 *
 * As consultas usam as MESMAS chaves da Reposição (venda por vendedor, mala por terceiro,
 * contagem por inventário, saldo da loja), então abrir a mala depois não vai de novo ao
 * ERP. O gateway atende em fila, por isso os quadros de venda chegam alguns segundos
 * depois do resto — e mostram que estão calculando.
 */
function useGiroDasMalas(malas: LinhaMala[] | undefined) {
  const alvos = useMemo(
    () =>
      (malas ?? []).filter(
        (m) => m.inventarioAprovado && Number.isFinite(Number(m.codigo_vendedor))
      ),
    [malas]
  );
  const janela = useMemo(() => {
    const hoje = new Date();
    return {
      de: format(subDays(hoje, DIAS_DE_COBERTURA), 'yyyy-MM-dd'),
      ate: format(hoje, 'yyyy-MM-dd'),
    };
  }, []);

  const loja = useEstoqueInternoQuery(
    alvos.length ? { empresas: [LOJA_PADRAO], nivel: 'produto' } : null
  );
  const catalogo = useCatalogoDeGradesQuery(alvos.length > 0);
  const vendas = useQueries({
    queries: alvos.map((m) => opcoesMovimentos({ vendedor: Number(m.codigo_vendedor), ...janela })),
    combine: soOsDados,
  });
  const contagens = useQueries({
    queries: alvos.map((m) => opcoesItensContados(m.inventarioAprovado)),
    combine: soOsDados,
  });
  // `montarReposicao` ainda pede a mala do ERP (é o que a Reposição usa para cor inativa
  // e grade); a conta da mala aqui é sempre pela contagem.
  const malasErp = useQueries({
    queries: alvos.map((m) =>
      opcoesEstoqueExterno({ nivel: 'produto', terceiros: [Number(m.codigo_vendedor)] })
    ),
    combine: soOsDados,
  });

  const giros = useMemo(() => {
    const por = new Map<string, GiroMala>();
    if (!loja.data || !catalogo.data) return por;
    alvos.forEach((m, i) => {
      const v = vendas.dados[i];
      const c = contagens.dados[i];
      const e = malasErp.dados[i];
      if (!v || !c || !e) return;
      const reposicao = montarReposicao(
        loja.data,
        catalogo.data,
        c,
        e,
        v.map((x) => ({ codigo_auxiliar: x.codigo_auxiliar, quantidade: x.venda })),
        { base: 'inventario', diasDeVenda: DIAS_DE_COBERTURA }
      );
      por.set(m.codigo_vendedor, giroDaMala(reposicao));
    });
    return por;
  }, [alvos, loja.data, catalogo.data, vendas.dados, contagens.dados, malasErp.dados]);

  const pronto = alvos.length > 0 && giros.size === alvos.length;
  const falhou =
    loja.isError || catalogo.isError || vendas.falhou || contagens.falhou || malasErp.falhou;
  return { giros, pronto, falhou };
}

/** O próximo passo da mala — a primeira etapa do ciclo que não está feita. */
function proximaEtapa(m: LinhaMala, giro: GiroMala | undefined): EtapaCiclo | null {
  return cicloDaMala(m, giro).find((p) => p.estado === 'agora')?.etapa ?? null;
}

const ORDEM_ETAPA: Record<EtapaCiclo | 'em-dia', number> = {
  contar: 0,
  aprovar: 1,
  repor: 2,
  'em-dia': 3,
};

/**
 * A Visão geral é UMA tela para o grupo inteiro, com abas por assunto e o filtro de Loja no
 * topo valendo para todas (Fábio, 21/12/2026, "como a Visão Geral da cobrança"). Até então
 * cada empresa tinha a sua aba (Geral / Focco / Power / Óticas) e o mesmo número aparecia em
 * três lugares com três desenhos.
 */
type Aba =
  | 'estoque'
  | 'localizar'
  | 'movimentacao'
  | 'vendas'
  | 'referencias'
  | 'parado'
  | 'remessas'
  | 'malas';
const ABAS: Aba[] = [
  'estoque',
  'localizar',
  'movimentacao',
  'vendas',
  'referencias',
  'parado',
  'remessas',
  'malas',
];

const ABAS_UI: readonly OpcaoSegmento<Aba>[] = [
  { valor: 'estoque', rotulo: 'Estoque' },
  { valor: 'localizar', rotulo: 'Localizar' },
  { valor: 'movimentacao', rotulo: 'Movimentação' },
  { valor: 'vendas', rotulo: 'Vendas' },
  { valor: 'referencias', rotulo: 'Reposição' },
  { valor: 'parado', rotulo: 'Parado' },
  { valor: 'remessas', rotulo: 'Remessas' },
  { valor: 'malas', rotulo: 'Malas e contagens' },
];

const DESCRICAO_ABA: Record<Aba, string> = {
  estoque: 'Quanto há, onde está e de que marca. Escolha as lojas no filtro ao lado.',
  movimentacao:
    'Mês a mês: saldo inicial, entradas, saídas, ajustes e saldo final de cada operação.',
  localizar: 'Digite uma referência ou um tipo e veja todos os locais onde ele tem saldo.',
  vendas: 'Quanto cada empresa vendeu, mês a mês.',
  referencias:
    'O que falta e onde tem: Focco por cor, Óticas entre lojas, Power pela grade de graus.',
  parado: 'O que está sem vender, desde quando, e a promoção por loja ou mala.',
  remessas:
    'Cada remessa para a mala: enviado, devolvido, vendido e em aberto; e o XML do retorno.',
  malas: 'O que precisa de você nas malas. Clique numa mala para conferir, aprovar e repor.',
};

const CHAVE_ULTIMA_ABA = 'central:ultima-aba';
const CHAVE_LOJAS = 'central:lojas-excluidas';

function lerExcluidos(): string[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(CHAVE_LOJAS) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export default function CentralEstoque() {
  const [urlParams, setParams] = useSearchParams();
  // Volta onde estava (Erick, 21/12/2026): o "Visão geral" do menu leva a `/central` sem
  // `?aba=`. A última escolha fica na sessão da aba do navegador (só a escolha, nenhum dado).
  const [pendente, setPendente] = useState<string | null>(() =>
    urlParams.toString() ? null : sessionStorage.getItem(CHAVE_ULTIMA_ABA) || null
  );
  useEffect(() => {
    if (pendente === null) return;
    setParams(new URLSearchParams(pendente), { replace: true });
    setPendente(null);
  }, [pendente, setParams]);
  useEffect(() => {
    if (pendente === null) sessionStorage.setItem(CHAVE_ULTIMA_ABA, urlParams.toString());
  }, [urlParams, pendente]);
  const params = useMemo(
    () => (pendente !== null ? new URLSearchParams(pendente) : urlParams),
    [pendente, urlParams]
  );
  const aba: Aba = ABAS.find((a) => a === params.get('aba')) ?? 'estoque';

  const estoque = useEstoqueDoGrupo();
  const [excluidos, setExcluidosEstado] = useState<string[]>(lerExcluidos);
  const setExcluidos = (ids: string[]) => {
    setExcluidosEstado(ids);
    sessionStorage.setItem(CHAVE_LOJAS, JSON.stringify(ids));
  };

  // Links antigos (`?empresa=power`, a ficha da mala, a página da lente) apontam para uma
  // empresa: viram o filtro de Loja só com ela, assim que as três fontes responderem (antes
  // disso faltariam lojas para excluir e uma ótica chegaria marcada).
  const empresaDoLink = params.get('empresa') as EmpresaGrupo | null;
  const tudoRespondeu = Object.values(estoque.situacao).every((s) => s !== 'carregando');
  useEffect(() => {
    if (!empresaDoLink || !tudoRespondeu) return;
    if (['focco', 'power', 'oticas'].includes(empresaDoLink)) {
      const ids = estoque.locais.filter((l) => l.empresa !== empresaDoLink).map((l) => l.id);
      setExcluidosEstado(ids);
      sessionStorage.setItem(CHAVE_LOJAS, JSON.stringify(ids));
    }
    const novo = new URLSearchParams(params);
    novo.delete('empresa');
    if (empresaDoLink === 'power' || empresaDoLink === 'oticas') novo.delete('aba');
    setParams(novo, { replace: true });
  }, [empresaDoLink, tudoRespondeu, estoque.locais, params, setParams]);

  // Loja que sumiu da fonte não pode ficar "excluída" para sempre na sessão.
  // Filtro que, com tudo carregado, não deixa loja nenhuma (as lojas mudaram de código) volta
  // a "todas": página vazia por filtro parece dado faltando.
  const filtrados = excluidos.filter((id) => estoque.locais.some((l) => l.id === id));
  const excluidosValidos =
    tudoRespondeu && filtrados.length >= estoque.locais.length ? [] : filtrados;
  const ativos = estoque.locais.filter((l) => !excluidosValidos.includes(l.id));
  const empresasAtivas = (['focco', 'power', 'oticas'] as EmpresaGrupo[]).filter(
    (e) => ativos.some((l) => l.empresa === e) || estoque.situacao[e] !== 'ok'
  );

  const queryClient = useQueryClient();
  const buscando = useIsFetching() > 0;
  const atualizar = () =>
    Promise.all(
      [
        ['erp'],
        ['panorama', 'estoque-inventariado'],
        ['inventarios-aguardando'],
        ['vendedores'],
        ['itens-inventario', 'contados'],
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey }))
    );

  const irPara = (a: Aba) => setParams(a === 'estoque' ? {} : { aba: a });

  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader
          title="Visão geral"
          description={DESCRICAO_ABA[aba]}
          isFetching={buscando}
          action={<BotaoAtualizar buscando={buscando} onAtualizar={atualizar} />}
        />

        {/* Loja à esquerda e as abas à direita, todas à vista (Fábio, 21/12/2026: sem as
            setas "< >", que escondiam as outras abas). Sem filtro, as abas continuam à direita. */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {aba === 'vendas' ? (
            <FiltroLocais
              locais={estoque.locais}
              excluidos={excluidosValidos}
              onExcluidos={setExcluidos}
            />
          ) : (
            <span />
          )}
          {/* Com muitas abas, o alternador rola na horizontal no celular em vez de quebrar. */}
          <div className="max-w-full overflow-x-auto">
            <Segmentado<Aba> nome="Assunto" opcoes={ABAS_UI} valor={aba} onValor={irPara} />
          </div>
        </div>

        {/* Só a aba aberta monta: a venda de cada mala (uma ida ao Ciclone por representante)
            só roda quando "Malas e contagens" está aberta. */}
        {aba === 'estoque' && (
          <EstoqueGrupo
            estoque={estoque}
            excluidos={excluidosValidos}
            filtroLoja={
              <FiltroLocais
                locais={estoque.locais}
                excluidos={excluidosValidos}
                onExcluidos={setExcluidos}
              />
            }
            onSoLocal={(id) => {
              // Clique num local em "Onde está": a página inteira passa a ser só dele.
              setExcluidos(estoque.locais.filter((l) => l.id !== id).map((l) => l.id));
            }}
          />
        )}
        {aba === 'localizar' && <LocalizarProduto estoque={estoque} />}
        {aba === 'movimentacao' && <MovimentacaoMensal />}
        {aba === 'vendas' && <VendasDoGrupo ativos={ativos} empresas={empresasAtivas} />}
        {aba === 'referencias' && <ReposicaoOperacoes />}
        {aba === 'parado' && <EstoqueParado />}
        {aba === 'remessas' && <RemessasRetornos />}
        {aba === 'malas' && <FoccoMalas estoque={estoque} />}
      </div>
    </AppLayout>
  );
}

/** O ciclo da mala: o que precisa de você, as perguntas, as malas e as contagens. */
function FoccoMalas({ estoque }: { estoque: ReturnType<typeof useEstoqueDoGrupo> }) {
  const navigate = useNavigate();
  const contados = useEstoqueInventariadoQuery(true);
  const fila = useInventariosAguardandoQuery(true);
  const vendedores = useVendedoresQuery();

  const [filtro, setFiltro] = useState<Filtro | null>(null);

  const central = useMemo(() => {
    if (!vendedores.data || !contados.data || !fila.data) return null;
    return montarCentral(vendedores.data, somarContagens(contados.data), fila.data);
  }, [vendedores.data, contados.data, fila.data]);

  const giro = useGiroDasMalas(central?.malas);

  // Só depois do giro: o gateway atende em fila, e os quadros do topo não podem esperar
  // pelas perguntas.
  // Representante inativo não tem mala na lista, mas entra aqui pela nota de retorno: a
  // mercadoria de quem saiu é a que mais precisa ser cobrada.
  const perguntas = usePerguntasDasMalas(vendedores.data, giro.pronto || giro.falhou);

  const totais = useMemo(() => {
    const t = { contar: 0, aprovar: 0, pecas: 0, unidades: 0, malasARepor: 0, semVenda: 0 };
    for (const m of central?.malas ?? []) {
      if (m.passo === 'contar') t.contar += 1;
      if (m.passo === 'aprovar') t.aprovar += 1;
    }
    for (const g of giro.giros.values()) {
      t.pecas += g.reporPecas;
      t.unidades += g.repor;
      if (g.repor > 0) t.malasARepor += 1;
      if (g.semVenda) t.semVenda += 1;
    }
    return t;
  }, [central, giro.giros]);

  const visiveis = useMemo(
    () =>
      (central?.malas ?? [])
        .filter((m) => {
          if (!filtro) return true;
          const g = giro.giros.get(m.codigo_vendedor);
          if (filtro === 'repor') return (g?.repor ?? 0) > 0;
          if (filtro === 'sem-venda') return !!g?.semVenda;
          return m.passo === filtro;
        })
        // Na ordem do ciclo: quem precisa contar vem antes de quem precisa aprovar, e assim
        // por diante. Dentro da mesma etapa, a mala maior primeiro.
        .map((m) => ({
          m,
          o: ORDEM_ETAPA[proximaEtapa(m, giro.giros.get(m.codigo_vendedor)) ?? 'em-dia'],
        }))
        .sort((a, b) => a.o - b.o || (b.m.contado ?? 0) - (a.m.contado ?? 0))
        .map(({ m }) => m),
    [central, filtro, giro.giros]
  );

  // As malas que o CICLONE conhece (saldo em poder de terceiro), com o código do dono: a aba
  // Estoque fala em 21 malas, e esta tabela precisa falar das mesmas 21 (tela de 21/12/2026,
  // quando aqui só apareciam as 5 de quem conta no app).
  const sistemaPor = useMemo(() => {
    const por = new Map<string, { nome: string; unidades: number }>();
    for (const l of estoque.linhas) {
      if (l.local !== ID_MALAS || l.subCodigo == null) continue;
      const k = String(l.subCodigo);
      const v = por.get(k) ?? { nome: l.sub ?? k, unidades: 0 };
      v.unidades += l.unidades;
      por.set(k, v);
    }
    return por;
  }, [estoque.linhas]);
  // Teórico e Inventário custam ~3 consultas ao Ciclone por mala, e o gateway atende uma de
  // cada vez: as 21 malas de uma vez (~60) entupiram a fila e a aba Vendas, aberta logo depois,
  // levou 503 (21/12/2026). Automático só para quem conta no app; as outras, num botão ou no
  // clique (o modal calcula a dela).
  const [calcularTodas, setCalcularTodas] = useState(false);
  const codigosCalculo = useMemo(
    () =>
      calcularTodas
        ? [
            ...new Set([
              ...(central?.malas ?? []).map((m) => m.codigo_vendedor),
              ...sistemaPor.keys(),
            ]),
          ]
        : (central?.malas ?? []).map((m) => m.codigo_vendedor),
    [central, sistemaPor, calcularTodas]
  );
  // Filtros da tabela (Erick, 22/12/2026): qual contagem vale, o intervalo do movimento e o
  // representante. O Teórico não segue o intervalo: é saldo, conta desde a mala vazia.
  const [base, setBase] = useState<BaseInventario>('aprovada');
  const [periodo, setPeriodo] = useState<Periodo>(ULTIMOS_30_DIAS);
  const [escolhendoDatas, setEscolhendoDatas] = useState(false);
  const periodoValido = !!periodo.de && !!periodo.ate && periodo.de <= periodo.ate;
  const [representante, setRepresentante] = useState<string | null>(null);
  const tres = useTresEstoquesDasMalas(codigosCalculo, !!central, base);
  const movimento = useMovimentoDasMalas(codigosCalculo, periodoValido ? periodo : null, !!central);
  const faltamCalcular = calcularTodas
    ? 0
    : [...sistemaPor.keys()].filter((c) => !codigosCalculo.includes(c)).length;
  const tresPor = useMemo(
    () => new Map(tres.malas.map((m) => [m.codigo, m] as const)),
    [tres.malas]
  );
  const linhasTabela = useMemo((): LinhaTabelaMala[] => {
    const noApp = new Set((central?.malas ?? []).map((m) => m.codigo_vendedor));
    const doApp = visiveis.map((m) => ({
      codigo: m.codigo_vendedor,
      nome: m.nome,
      mala: m,
      sistema: sistemaPor.get(m.codigo_vendedor)?.unidades ?? 0,
    }));
    // Quem tem mala no Ciclone mas não conta no app: só pelo botão de baixo (Erick, 22/12/2026),
    // que também calcula o Teórico delas. Com um quadro de cima ligado, sai — os quadros falam
    // do ciclo do app.
    const soCiclone =
      filtro || !calcularTodas
        ? []
        : [...sistemaPor]
            .filter(([c]) => !noApp.has(c))
            .map(([codigo, v]) => ({
              codigo,
              nome: nomeCurto(v.nome),
              mala: null,
              sistema: v.unidades,
            }))
            .sort((a, b) => b.sistema - a.sistema);
    const todas = [...doApp, ...soCiclone];
    return representante ? todas.filter((l) => l.codigo === representante) : todas;
  }, [central, visiveis, sistemaPor, filtro, calcularTodas, representante]);
  const opcoesRepresentante = useMemo(
    () =>
      [
        ...(central?.malas ?? []).map((m) => ({ valor: m.codigo_vendedor, rotulo: m.nome })),
        ...(calcularTodas
          ? [...sistemaPor]
              .filter(([c]) => !(central?.malas ?? []).some((m) => m.codigo_vendedor === c))
              .map(([c, v]) => ({ valor: c, rotulo: nomeCurto(v.nome) }))
          : []),
      ].sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR')),
    [central, sistemaPor, calcularTodas]
  );

  /** A mala abre na aba do próximo passo: quem tem algo a repor cai direto no pedido. */
  const abrir = (m: LinhaMala) => {
    const etapa = proximaEtapa(m, giro.giros.get(m.codigo_vendedor));
    navigate(`/central/mala/${m.codigo_vendedor}${etapa === 'repor' ? '?aba=repor' : ''}`);
  };

  const alternar = (f: Filtro) => setFiltro((atual) => (atual === f ? null : f));

  const apoioVenda = (pronto: string) =>
    giro.falhou ? 'ERP fora do ar' : giro.pronto ? pronto : 'calculando a venda…';

  return (
    <>
      {/* 1 · Os quatro números que pedem ação: cartões do desenho novo que filtram a lista. */}
      {central ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <CartaoResumo
            icone={CalendarX}
            titulo={`Sem contar há +${DIAS_VENCIDA} dias`}
            tom="alerta"
            numero={fmt(totais.contar)}
            frase="peça a contagem"
            ativo={filtro === 'contar'}
            onClick={() => alternar('contar')}
          />
          <CartaoResumo
            icone={ClipboardCheck}
            titulo="Contagens a aprovar"
            tom="atencao"
            numero={fmt(totais.aprovar)}
            frase="confira e aprove"
            ativo={filtro === 'aprovar'}
            onClick={() => alternar('aprovar')}
          />
          <CartaoResumo
            icone={PackagePlus}
            titulo="Peças a repor"
            tom="primario"
            numero={giro.pronto ? fmt(totais.pecas) : null}
            frase={apoioVenda(
              `${unidades(totais.unidades)} em ${totais.malasARepor} ${
                totais.malasARepor === 1 ? 'mala' : 'malas'
              }`
            )}
            ativo={filtro === 'repor'}
            onClick={() => alternar('repor')}
          />
          <CartaoResumo
            icone={TrendingDown}
            titulo="Malas sem venda"
            tom="neutro"
            numero={giro.pronto ? fmt(totais.semVenda) : null}
            frase={apoioVenda('nos últimos 30 dias')}
            ativo={filtro === 'sem-venda'}
            onClick={() => alternar('sem-venda')}
          />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
      )}

      {/* 2 · Malas */}
      <CartaoResumo
        icone={Briefcase}
        titulo={filtro ? `Malas · ${ROTULO_FILTRO[filtro]}` : 'Malas'}
        tom="focco"
        etiqueta={
          filtro ? (
            <Button variant="ghost" size="sm" onClick={() => setFiltro(null)}>
              Ver todas
            </Button>
          ) : undefined
        }
      >
        <div className="mb-3 space-y-2">
          {/* Desenho do app de cobrança: o período numa linha, os recortes na de baixo. */}
          <FiltroPeriodo
            rotulo="Movimento"
            valor={periodo}
            onValor={setPeriodo}
            escolhendo={escolhendoDatas}
            onEscolhendo={setEscolhendoDatas}
          />
          <div className="flex flex-wrap items-center gap-2">
            <FiltroSelect
              rotulo="Representante"
              valor={representante}
              onValor={setRepresentante}
              className="sm:w-64"
              opcoes={opcoesRepresentante}
            />
            <Segmentado<BaseInventario>
              nome="Inventário"
              opcoes={[
                { valor: 'aprovada', rotulo: 'Contagem aprovada' },
                { valor: 'ultima', rotulo: 'Última enviada' },
              ]}
              valor={base}
              onValor={setBase}
            />
          </div>
        </div>
        {vendedores.isError || contados.isError || fila.isError ? (
          <p className="rounded-xl bg-destructive-subtle p-4 text-sm text-destructive-strong">
            Não foi possível carregar as malas. Tente atualizar.
          </p>
        ) : !central ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : linhasTabela.length === 0 ? (
          <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
            Nenhuma mala nesta situação.
          </p>
        ) : (
          <>
            <TabelaMalas
              linhas={linhasTabela}
              tres={tresPor}
              movimento={movimento}
              calculados={codigosCalculo}
              giros={giro.giros}
              calculando={!giro.pronto && !giro.falhou}
              onAbrir={abrir}
            />
            {!filtro && (faltamCalcular > 0 || calcularTodas) && (
              <Button
                variant="outline"
                className="mt-3 w-full"
                onClick={() => setCalcularTodas((v) => !v)}
              >
                {calcularTodas
                  ? 'Esconder as malas que não contam no app'
                  : `Mostrar as outras ${faltamCalcular} malas do Ciclone, que não contam no app (o cálculo leva uns minutos)`}
              </Button>
            )}
          </>
        )}
      </CartaoResumo>

      {/* Abaixo das malas (Erick, 21/12/2026): é detalhe de uma mala, não o que se vê primeiro.
          Só ocupa a tela quando há o que perguntar. */}
      {perguntas.malas.length > 0 && (
        // Fechada de início (Erick, 21/12/2026): a lista empurrava as malas para baixo da dobra.
        <SecaoRecolhivel
          titulo="Perguntas para os representantes"
          apoio="O que não bate em cada mala, com a pergunta pronta para o WhatsApp"
          contagem={perguntas.malas.length}
        >
          <div className="space-y-2.5">
            {perguntas.malas.map((p) => {
              const v = vendedores.data?.find((x) => x.codigo_vendedor === p.codigo);
              return (
                <PerguntaRepresentante
                  key={p.codigo}
                  nome={v?.nome ?? `Vendedor ${p.codigo}`}
                  inativo={v?.ativo === false}
                  telefone={v?.telefone ?? null}
                  perguntas={p.perguntas}
                  acao={
                    <Button
                      variant="outline"
                      onClick={() =>
                        navigate(
                          `/central/mala/${p.codigo}?aba=conferir&inventario=${p.inventario}`
                        )
                      }
                    >
                      Ver peças
                    </Button>
                  }
                />
              );
            })}
          </div>
        </SecaoRecolhivel>
      )}
      {perguntas.falhou && (
        <p className="text-sm text-muted-foreground">
          Não foi possível conferir todas as malas agora; pode faltar alguma pergunta.
        </p>
      )}

      {/* 3 · Todas as contagens, da mais nova para a mais antiga */}
      <RemessasPorRepresentante />

      <UltimasContagens />
    </>
  );
}

const CONTAGENS_RESUMIDAS = 8;

/**
 * Todas as contagens de todos os vendedores, por data. Era a lista que a Conferência
 * dava e que sumiu do menu com ela; sem isto, ver uma contagem antiga exigia saber de
 * quem era. Clicar abre a mala do vendedor já naquela contagem.
 */
function UltimasContagens() {
  const navigate = useNavigate();
  const { data: contagens, isLoading, isError } = useInventariosOpcoesQuery();
  const lista = contagens ?? [];
  const visiveis = lista.slice(0, CONTAGENS_RESUMIDAS);

  return (
    <CartaoResumo icone={ClipboardList} titulo="Últimas contagens" tom="neutro">
      {isError ? (
        <p className="rounded-xl bg-destructive-subtle p-4 text-sm text-destructive-strong">
          Não foi possível carregar as contagens. Tente atualizar.
        </p>
      ) : isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : lista.length === 0 ? (
        <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
          Nenhuma contagem ainda.
        </p>
      ) : (
        <>
          <ul className="space-y-1.5">
            {visiveis.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() =>
                    navigate(`/central/mala/${c.codigo_vendedor}?aba=conferir&inventario=${c.id}`)
                  }
                  className="flex w-full items-center gap-3 rounded-xl border border-border/80 px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-accent/60"
                >
                  <span className="w-24 shrink-0 font-semibold tabular-nums">
                    {format(new Date(c.data_inventario), 'dd/MM/yyyy')}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{c.nome_vendedor}</span>
                  <StatusInventarioBadge status={c.status} className="shrink-0" />
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </button>
              </li>
            ))}
          </ul>
          {lista.length > CONTAGENS_RESUMIDAS && (
            // A lista completa, com filtros e o total por mês, é a tela Contagens.
            <Button variant="outline" className="w-full" onClick={() => navigate('/contagens')}>
              {`Ver todas as ${fmt(lista.length)} contagens`}
            </Button>
          )}
        </>
      )}
    </CartaoResumo>
  );
}

const TOM_ETAPA: Record<EtapaCiclo | 'em-dia', string> = {
  contar: 'bg-destructive-subtle text-destructive-strong',
  aprovar: 'bg-warning-subtle text-warning-strong',
  repor: 'bg-primary/10 text-primary',
  'em-dia': 'bg-success-subtle text-success-strong',
};

function ProximoPasso({
  etapa,
  giro,
  calculando,
}: {
  etapa: EtapaCiclo | null;
  giro: GiroMala | undefined;
  calculando: boolean;
}) {
  // Sem a venda ainda, "Repor" sairia em toda mala e mudaria segundos depois.
  if (etapa === 'repor' && !giro && calculando) {
    return (
      <span className="inline-block whitespace-nowrap rounded-lg bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
        calculando…
      </span>
    );
  }
  const rotulo =
    etapa === 'contar'
      ? 'Pedir contagem'
      : etapa === 'aprovar'
        ? 'Aprovar contagem'
        : etapa === 'repor'
          ? giro && giro.repor > 0
            ? `Repor ${pecas(giro.reporPecas)}`
            : 'Repor'
          : 'Em dia';
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold ${
        TOM_ETAPA[etapa ?? 'em-dia']
      }`}
    >
      {rotulo}
    </span>
  );
}

const TEXTO_IDADE: Record<IdadeContagem, string> = {
  recente: 'text-success-strong',
  atencao: 'text-warning-strong',
  vencida: 'text-destructive-strong',
  nunca: 'text-destructive-strong',
};

function quandoContou(m: LinhaMala) {
  if (m.aguardando) return 'contagem nova esperando você';
  if (m.diasDesdeContagem === null) return 'nunca contou';
  if (m.diasDesdeContagem === 0) return 'contou hoje';
  return `contou há ${m.diasDesdeContagem} ${m.diasDesdeContagem === 1 ? 'dia' : 'dias'}`;
}

interface LinhaTabelaMala {
  codigo: string;
  nome: string;
  /** A mala no ciclo do app; `null` = só no Ciclone (o representante não conta no app). */
  mala: LinhaMala | null;
  /** Saldo no Ciclone, já na chegada da página (nível categoria). */
  sistema: number;
}

// Números estreitos (`w-px` + sem quebra): a coluna do representante fica com a sobra.
const TH_M = 'w-px whitespace-nowrap px-3 py-2.5 text-right font-semibold';
const TD_M = 'w-px whitespace-nowrap px-3 py-2.5 text-right tabular-nums';
/** Divisória entre os blocos (saldo · movimento · inventário): mais forte que a da grade. */
// `!`: a grade da tabela (`[&_td+td]`) pesa mais no CSS e clareava a cor da divisória.
const BLOCO = 'border-l-2 !border-l-border';

/**
 * As malas numa TABELA (Fábio lê melhor tabela), em três blocos (Erick, 22/12/2026):
 *  - Sistema e Teórico: o saldo, desde a mala vazia;
 *  - Remessa, Venda e Retorno: o movimento no intervalo do filtro;
 *  - Inventário: a contagem escolhida, levada até hoje pelas notas.
 * Clicar abre a ficha da mala, onde está o peça a peça. Sem modal: os totais já estão aqui.
 */
function TabelaMalas({
  linhas,
  tres,
  calculados,
  giros,
  calculando,
  onAbrir,
  movimento,
}: {
  linhas: LinhaTabelaMala[];
  tres: Map<string, MalaTres>;
  movimento: Map<string, MovimentoNoPeriodo | null | 'falhou'>;
  /** As malas cujo Teórico está sendo calculado; nas outras, "clique para calcular". */
  calculados: string[];
  giros: Map<string, GiroMala>;
  calculando: boolean;
  /** Só a mala do app tem ficha. */
  onAbrir: (m: LinhaMala) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border/80">
      <table className="w-full text-sm [&_td+td]:border-l [&_td+td]:border-border/40 [&_th+th]:border-l [&_th+th]:border-border/40">
        <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
          {/* Cabeçalho em dois andares (Erick, 22/12/2026): o nome do bloco em cima, a coluna
              embaixo. As três lógicas — saldo, movimento, inventário — se leem separadas. */}
          <tr className="text-2xs">
            <th rowSpan={2} className="px-4 py-2.5 text-left align-bottom font-semibold">
              Representante
            </th>
            <th colSpan={3} className={`${BLOCO} px-3 pt-2.5 text-center font-semibold leading-tight`}>
              Saldo desde a mala vazia
            </th>
            <th colSpan={3} className={`${BLOCO} px-3 pt-2.5 text-center font-semibold leading-tight`}>
              Movimento no período
            </th>
            <th colSpan={2} className={`${BLOCO} px-3 pt-2.5 text-center font-semibold leading-tight`}>
              Inventário
            </th>
            <th
              rowSpan={2}
              className={`${BLOCO} whitespace-nowrap px-3 py-2.5 pr-4 text-left align-bottom font-semibold`}
            >
              Próximo passo
            </th>
          </tr>
          <tr className="border-t border-border/40">
            <th className={`${TH_M} ${BLOCO}`}>Sistema</th>
            <th className={`${TH_M} bg-muted-foreground/10 text-foreground`}>Teórico</th>
            <th className={TH_M}>Diferença</th>
            <th className={`${TH_M} ${BLOCO}`}>Remessa</th>
            <th className={TH_M}>Venda</th>
            <th className={TH_M}>Retorno</th>
            <th className={`${TH_M} ${BLOCO}`}>Contou</th>
            <th className={TH_M}>Diferença</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => {
            const t = tres.get(l.codigo);
            const soma = t?.pecas ? somarTres(t.pecas, !!t.contagem) : null;
            const giro = l.mala ? giros.get(l.codigo) : undefined;
            const m = l.mala;
            const mov = movimento.get(l.codigo);
            const celulaMov = (campo: keyof MovimentoNoPeriodo, borda = false) => (
              <td className={`${TD_M} ${borda ? BLOCO : ''}`}>
                {mov && mov !== 'falhou' ? (
                  mov[campo] === 0 ? (
                    <span className="text-muted-foreground/60">—</span>
                  ) : (
                    fmt(mov[campo])
                  )
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {!calculados.includes(l.codigo) ? '—' : mov === 'falhou' ? 'falhou' : '…'}
                  </span>
                )}
              </td>
            );
            const espera = (
              <span className="text-xs text-muted-foreground">
                {!calculados.includes(l.codigo) ? '—' : t?.falhou ? 'falhou' : '…'}
              </span>
            );
            return (
              <tr
                key={l.codigo}
                onClick={m ? () => onAbrir(m) : undefined}
                title={m ? 'Abrir a ficha da mala' : undefined}
                className={`border-t border-border/60 ${m ? 'cursor-pointer hover:bg-muted/40' : ''}`}
              >
                <td className="px-4 py-2.5">
                  <span className="block font-semibold">{l.nome}</span>
                  <span
                    className={`block text-xs ${
                      m
                        ? m.aguardando
                          ? 'text-warning-strong'
                          : TEXTO_IDADE[m.idade]
                        : 'text-muted-foreground'
                    }`}
                  >
                    {m ? quandoContou(m) : 'não conta no app'}
                  </span>
                </td>
                <td className={`${TD_M} ${BLOCO}`}>{fmt(soma?.sistema ?? l.sistema)}</td>
                <td className={`${TD_M} bg-muted/30 font-semibold`}>
                  {soma ? (
                    fmt(soma.teorico)
                  ) : !calculados.includes(l.codigo) ? (
                    <span className="text-xs font-normal text-primary">ver</span>
                  ) : (
                    espera
                  )}
                </td>
                <td className={TD_M}>
                  {soma ? <Diferenca valor={soma.sistema - soma.teorico} empilhada /> : espera}
                </td>
                {celulaMov('remessa', true)}
                {celulaMov('venda')}
                {celulaMov('retorno')}
                <td className={`${TD_M} ${BLOCO}`}>
                  {soma ? (
                    soma.inventario === null ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <>
                        {fmt(soma.inventario)}
                        {t?.contagem && (
                          <span
                            className={`block text-2xs ${t.contagem.aprovada ? 'text-muted-foreground' : 'text-warning-strong'}`}
                          >
                            contou {format(new Date(t.contagem.data), 'dd/MM')}
                            {!t.contagem.aprovada && ' · não aprovada'}
                          </span>
                        )}
                      </>
                    )
                  ) : (
                    espera
                  )}
                </td>
                <td className={TD_M}>
                  {soma ? (
                    <Diferenca
                      valor={soma.inventario === null ? null : soma.inventario - soma.teorico}
                      empilhada
                    />
                  ) : (
                    espera
                  )}
                </td>
                <td className={`${BLOCO} whitespace-nowrap px-3 py-2.5 pr-4`}>
                  {m ? (
                    <ProximoPasso
                      etapa={proximaEtapa(m, giro)}
                      giro={giro}
                      calculando={calculando}
                    />
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
