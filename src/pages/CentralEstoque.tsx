import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { format, subDays } from 'date-fns';
import { ChevronRight, ClipboardCheck, Glasses, Package, Receipt } from 'lucide-react';
import { useIsFetching, useQueries, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { EstoqueFocco } from '@/components/central/EstoqueFocco';
import { MesFocco } from '@/components/central/MesFocco';
import { SaldoHojePorMarca } from '@/components/central/SaldoHojePorMarca';
import { IdadeEstoque } from '@/components/central/IdadeEstoque';
import { RemessasPorRepresentante } from '@/components/central/RemessasPorRepresentante';
import { FaturamentoFocco } from '@/components/central/FaturamentoFocco';
import { ResumoGeral } from '@/components/central/ResumoGeral';
import { EstoqueOticas } from '@/components/central/EstoqueOticas';
import { EstoquePower } from '@/components/central/EstoquePower';
import { PerguntaRepresentante } from '@/components/mala/PerguntaRepresentante';
import { usePerguntasDasMalas } from '@/hooks/usePerguntasDasMalas';
import { PecasFocco } from '@/components/central/PecasFocco';
import { Pendencia } from '@/components/central/estoqueGrupoUi';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { SecaoRecolhivel } from '@/components/SecaoRecolhivel';
import { BotaoAtualizar } from '@/components/BotaoAtualizar';
import { AlternadorAbas, type AbaDoAlternador } from '@/components/AlternadorAbas';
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
  useEstoqueExternoQuery,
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

const TOM_FILTRO: Record<Filtro, string> = {
  contar: 'bg-destructive-subtle text-destructive-strong border-destructive/30',
  aprovar: 'bg-warning-subtle text-warning-strong border-warning/30',
  repor: 'bg-primary/10 text-primary border-primary/30',
  'sem-venda': 'bg-card text-foreground border-border',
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

type Empresa = 'geral' | 'focco' | 'power' | 'oticas';

/**
 * As duas metades da Focco (pedido do Erick, 14/12/2026): o que a empresa TEM e vende, e o
 * trabalho do inventário (malas, contagens, perguntas). Juntas numa página só, o ciclo da
 * mala ficava espremido entre o faturamento e as referências.
 */
type AbaFocco = 'vendas' | 'estoque' | 'referencias' | 'malas';
// Uma aba por assunto (pedido de 14/12/2026: "evite grandes volumes numa única página").
const ABAS_FOCCO: AbaFocco[] = ['vendas', 'estoque', 'referencias', 'malas'];

// Geral primeiro e como padrão (pedido do Erick, 12/12/2026): é a porta de entrada, e as
// três empresas viram o detalhe dela.
const EMPRESAS = [
  { valor: 'geral', rotulo: 'Geral' },
  { valor: 'focco', rotulo: 'Focco' },
  { valor: 'power', rotulo: 'Power' },
  { valor: 'oticas', rotulo: 'Óticas' },
] as const;

const CHAVE_ULTIMA_ABA = 'central:ultima-aba';

/**
 * A empresa manda na página INTEIRA, não só no cartão do topo: mala e contagem só existem
 * na Focco, e deixá-las embaixo do estoque da Power sugeria que fossem dela. Cada visão é
 * um componente próprio para que as consultas do Ciclone nem rodem fora da Focco.
 *
 * Fica na URL para o link e o "voltar" do navegador preservarem a empresa.
 */
export default function CentralEstoque() {
  const [urlParams, setParams] = useSearchParams();
  // Volta onde estava (Erick, 21/12/2026): o "Visão geral" do menu leva a `/central` sem
  // `?empresa=&aba=`, e sair da Focco › Estoque e voltar caía sempre em "Geral" — que, sem
  // nada carregado, parecia a página inteira recarregando. A última escolha fica na sessão
  // da aba do navegador (só a escolha, nenhum dado). Enquanto restaura, já desenha o
  // restaurado: desenhar "Geral" por um instante dispararia as consultas dela à toa.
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
  const params = pendente !== null ? new URLSearchParams(pendente) : urlParams;

  const pedida = params.get('empresa');
  const empresa: Empresa = EMPRESAS.find((e) => e.valor === pedida)?.valor ?? 'geral';
  const abaFocco: AbaFocco = ABAS_FOCCO.find((a) => a === params.get('aba')) ?? 'vendas';

  const seletor = (
    <Segmentado<Empresa>
      nome="Empresa"
      opcoes={EMPRESAS}
      valor={empresa}
      onValor={(e) => setParams(e === 'geral' ? {} : { empresa: e })}
    />
  );

  return (
    <AppLayout>
      <div className="space-y-6">
        {empresa === 'geral' ? (
          <VisaoGeral
            seletor={seletor}
            onAbrir={(e, aba) => setParams(aba ? { empresa: e, aba } : { empresa: e })}
          />
        ) : empresa === 'power' ? (
          <VisaoPower seletor={seletor} />
        ) : empresa === 'oticas' ? (
          <VisaoOticas seletor={seletor} />
        ) : (
          <VisaoFocco
            seletor={seletor}
            aba={abaFocco}
            onAba={(aba) =>
              setParams(aba === 'vendas' ? { empresa: 'focco' } : { empresa: 'focco', aba })
            }
          />
        )}
      </div>
    </AppLayout>
  );
}

function VisaoGeral({
  seletor,
  onAbrir,
}: {
  seletor: ReactNode;
  onAbrir: (e: 'focco' | 'power' | 'oticas', aba?: AbaFocco) => void;
}) {
  const queryClient = useQueryClient();
  const buscando = useIsFetching({ queryKey: ['erp'] }) > 0;
  return (
    <>
      <PageHeader
        title="Visão geral"
        description="As três empresas lado a lado. Clique numa para ver o detalhe."
        isFetching={buscando}
        action={
          <BotaoAtualizar
            buscando={buscando}
            onAtualizar={() => queryClient.invalidateQueries({ queryKey: ['erp'] })}
          />
        }
      />
      <div className="flex">{seletor}</div>
      <ResumoGeral onAbrir={onAbrir} />
    </>
  );
}

function VisaoPower({ seletor }: { seletor: ReactNode }) {
  const queryClient = useQueryClient();
  const chave = ['erp', 'power'];
  const buscando = useIsFetching({ queryKey: chave }) > 0;
  return (
    <>
      <PageHeader
        title="Visão geral"
        description="Lentes da Power e o que precisa de reposição. Clique numa linha para ver os graus."
        isFetching={buscando}
        action={
          <BotaoAtualizar
            buscando={buscando}
            onAtualizar={() => queryClient.invalidateQueries({ queryKey: chave })}
          />
        }
      />
      <div className="flex">{seletor}</div>
      <EstoquePower />
    </>
  );
}

function VisaoOticas({ seletor }: { seletor: ReactNode }) {
  const queryClient = useQueryClient();
  const chave = ['erp', 'oticas'];
  const buscando = useIsFetching({ queryKey: chave }) > 0;
  return (
    <>
      <PageHeader
        title="Visão geral"
        description="O que cada ótica tem e o que uma loja pode mandar para a outra. Clique numa loja para ver só ela."
        isFetching={buscando}
        action={
          <BotaoAtualizar
            buscando={buscando}
            onAtualizar={() => queryClient.invalidateQueries({ queryKey: chave })}
          />
        }
      />
      <div className="flex">{seletor}</div>
      <EstoqueOticas />
    </>
  );
}

function VisaoFocco({
  seletor,
  aba,
  onAba,
}: {
  seletor: ReactNode;
  aba: AbaFocco;
  onAba: (aba: AbaFocco) => void;
}) {
  const queryClient = useQueryClient();
  const buscando = useIsFetching() > 0;

  const atualizar = () =>
    Promise.all(
      [
        ['erp', 'panorama'],
        ['erp', 'focco'],
        ['panorama', 'estoque-inventariado'],
        ['inventarios-aguardando'],
        ['vendedores'],
        ['erp', 'movimentos'],
        ['itens-inventario', 'contados'],
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey }))
    );

  return (
    <>
      <PageHeader
        title="Visão geral"
        description={DESCRICAO_ABA[aba]}
        isFetching={buscando}
        action={
          <BotaoAtualizar buscando={buscando} onAtualizar={atualizar} />
        }
      />

      {/* Empresa à esquerda, aba da Focco à direita, na mesma linha (Erick, 21/12/2026). */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {seletor}
        <AlternadorAbas nome="Assunto da Focco" abas={ABAS_FOCCO_UI} valor={aba} onValor={onAba} />
      </div>

      {/* Só a aba aberta monta: a venda de cada mala (uma ida ao Ciclone por representante)
          só roda quando "Malas e contagens" está aberta. */}
      {aba === 'vendas' && <FaturamentoFocco />}
      {aba === 'estoque' && <FoccoEstoque onTentarDeNovo={atualizar} />}
      {aba === 'referencias' && <PecasFocco />}
      {aba === 'malas' && <FoccoMalas />}
    </>
  );
}

const ABAS_FOCCO_UI: readonly AbaDoAlternador<AbaFocco>[] = [
  { valor: 'vendas', rotulo: 'Vendas' },
  { valor: 'estoque', rotulo: 'Estoque' },
  { valor: 'referencias', rotulo: 'Referências' },
  { valor: 'malas', rotulo: 'Malas e contagens' },
];

const DESCRICAO_ABA: Record<AbaFocco, string> = {
  vendas: 'Quanto a Focco faturou e recebeu, como faturou e por representante.',
  estoque: 'Onde estão os óculos e o que entrou e saiu de cada marca.',
  referencias: 'Cada referência: o que falta, o que está acabando e onde está.',
  malas: 'O que precisa de você nas malas. Clique numa mala para conferir, aprovar e repor.',
};

/** Onde estão os óculos e a movimentação por marca (a planilha do Fábio). */
function FoccoEstoque({ onTentarDeNovo }: { onTentarDeNovo: () => void }) {
  // O Ciclone vai sem clique: esta é a tela de abrir e ver. O cache de 10 minutos das
  // consultas do Panorama evita repetir a viagem a cada volta para a página.
  const interno = useEstoqueInternoQuery({ nivel: 'modelo' });
  const externo = useEstoqueExternoQuery({ nivel: 'categoria' });
  return (
    <>
      <EstoqueFocco
        interno={interno.data}
        externo={externo.data}
        falhou={interno.isError || externo.isError}
        onTentarDeNovo={onTentarDeNovo}
        // A mais velha das duas: é a idade do número que aparece somado no topo.
        consultadoEm={
          interno.dataUpdatedAt && externo.dataUpdatedAt
            ? new Date(Math.min(interno.dataUpdatedAt, externo.dataUpdatedAt))
            : null
        }
      />
      <SaldoHojePorMarca />
      <IdadeEstoque />
      <MesFocco />
    </>
  );
}

/** O ciclo da mala: o que precisa de você, as perguntas, as malas e as contagens. */
function FoccoMalas() {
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
      {/* 1 · Precisa de você */}
      <section aria-labelledby="precisa" className="space-y-3">
        <h2 id="precisa" className="text-lg font-semibold">
          Precisa de você
        </h2>
        {central ? (
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <Pendencia
              numero={totais.contar}
              titulo={`Sem contar há +${DIAS_VENCIDA} dias`}
              apoio="peça a contagem"
              tom={TOM_FILTRO['contar']}
              ativo={filtro === 'contar'}
              onClick={() => alternar('contar')}
            />
            <Pendencia
              numero={totais.aprovar}
              titulo="Contagens a aprovar"
              apoio="confira e aprove"
              tom={TOM_FILTRO['aprovar']}
              ativo={filtro === 'aprovar'}
              onClick={() => alternar('aprovar')}
            />
            <Pendencia
              numero={giro.pronto ? totais.pecas : null}
              titulo="Peças a repor"
              apoio={apoioVenda(
                `${unidades(totais.unidades)} em ${totais.malasARepor} ${
                  totais.malasARepor === 1 ? 'mala' : 'malas'
                }`
              )}
              tom={TOM_FILTRO['repor']}
              ativo={filtro === 'repor'}
              onClick={() => alternar('repor')}
            />
            <Pendencia
              numero={giro.pronto ? totais.semVenda : null}
              titulo="Malas sem venda"
              apoio={apoioVenda('nos últimos 30 dias')}
              tom={TOM_FILTRO['sem-venda']}
              ativo={filtro === 'sem-venda'}
              onClick={() => alternar('sem-venda')}
            />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
        )}
      </section>

      {/* 2 · Malas */}
      <section aria-labelledby="malas" className="space-y-3 rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="malas" className="text-lg font-semibold">
            Malas
            {filtro && (
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                · {ROTULO_FILTRO[filtro]}
              </span>
            )}
          </h2>
          {filtro && (
            <Button variant="ghost" onClick={() => setFiltro(null)}>
              Ver todas
            </Button>
          )}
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
        ) : visiveis.length === 0 ? (
          <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
            Nenhuma mala nesta situação.
          </p>
        ) : (
          <div className="space-y-1.5">
            <CabecalhoMalas />
            <ul className="space-y-1.5">
              {visiveis.map((m) => (
                <li key={m.codigo_vendedor}>
                  <LinhaDaMala
                    mala={m}
                    giro={giro.giros.get(m.codigo_vendedor)}
                    calculando={!giro.pronto && !giro.falhou}
                    onClick={() => abrir(m)}
                  />
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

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
    <section aria-labelledby="ultimas" className="space-y-3 rounded-2xl border bg-card p-4">
      <h2 id="ultimas" className="text-lg font-semibold">
        Últimas contagens
      </h2>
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
    </section>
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

/** Colunas da lista no desktop — a mesma string no cabeçalho e nas linhas. */
const COLUNAS_MALA = 'sm:grid-cols-[minmax(0,1fr)_6rem_6rem_10rem_1.25rem]';

function CabecalhoMalas() {
  return (
    <div
      className={`hidden gap-x-3 px-3 text-2xs font-semibold uppercase tracking-wider text-muted-foreground sm:grid ${COLUNAS_MALA}`}
      aria-hidden="true"
    >
      <span>Representante</span>
      <span className="text-right">Na mala</span>
      <span className="text-right">Vendeu 30d</span>
      <span>Próximo passo</span>
      <span />
    </div>
  );
}

function LinhaDaMala({
  mala: m,
  giro,
  calculando,
  onClick,
}: {
  mala: LinhaMala;
  giro: GiroMala | undefined;
  calculando: boolean;
  onClick: () => void;
}) {
  const etapa = proximaEtapa(m, giro);
  const naMala = m.contado === null ? '—' : fmt(m.contado);
  // Sem contagem aprovada não há venda calculada: é "—", não "calculando".
  const vendeu = giro ? fmt(giro.vendeu) : m.inventarioAprovado && calculando ? '…' : '—';
  const corIdade = m.aguardando ? 'text-warning-strong' : TEXTO_IDADE[m.idade];

  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full rounded-xl border border-border/80 px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-accent/60"
    >
      {/* Desktop: uma linha, alinhada ao cabeçalho. */}
      <span className={`hidden items-center gap-x-3 sm:grid ${COLUNAS_MALA}`}>
        <span className="min-w-0">
          <span className="block truncate font-semibold" title={m.nome}>
            {m.nome}
          </span>
          <span className={`block text-xs ${corIdade}`}>{quandoContou(m)}</span>
        </span>
        <span className="text-right tabular-nums">
          <span className="block text-base font-semibold">{naMala}</span>
          {m.referencias !== null && (
            <span
              className="block text-xs text-muted-foreground"
              title="Referências diferentes na mala"
            >
              {fmt(m.referencias)} ref.
            </span>
          )}
        </span>
        <span className="text-right text-base tabular-nums">{vendeu}</span>
        <span>
          <ProximoPasso etapa={etapa} giro={giro} calculando={calculando} />
        </span>
        <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      </span>

      {/* Celular: nome e próximo passo em cima, os números embaixo. */}
      <span className="flex flex-col gap-1.5 sm:hidden">
        <span className="flex items-start justify-between gap-2">
          <span className="min-w-0">
            <span className="block truncate font-semibold">{m.nome}</span>
            <span className={`block text-xs ${corIdade}`}>{quandoContou(m)}</span>
          </span>
          <ProximoPasso etapa={etapa} giro={giro} calculando={calculando} />
        </span>
        <span className="flex gap-4 text-sm tabular-nums">
          <span>
            <span className="text-muted-foreground">Na mala </span>
            <span className="font-semibold">{naMala}</span>
            {m.referencias !== null && (
              <span className="text-muted-foreground"> ({fmt(m.referencias)} ref.)</span>
            )}
          </span>
          <span>
            <span className="text-muted-foreground">Vendeu 30d </span>
            <span className="font-semibold">{vendeu}</span>
          </span>
        </span>
      </span>
    </button>
  );
}
