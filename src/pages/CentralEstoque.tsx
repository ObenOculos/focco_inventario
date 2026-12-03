import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { format, parseISO, subDays } from 'date-fns';
import {
  AlertTriangle,
  Check,
  ClipboardCheck,
  GitCompare,
  Info,
  ListChecks,
  MessageCircle,
  PackagePlus,
  RefreshCw,
  type LucideIcon,
} from 'lucide-react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { XmlPorReposicaoTab } from '@/components/XmlPorReposicaoTab';
import { AcertoMala } from '@/components/central/AcertoMala';
import { useIsMobile } from '@/hooks/use-mobile';
import { useVendedoresQuery } from '@/hooks/useVendedoresQuery';
import { useInventariosAguardandoQuery } from '@/hooks/useDashboardQuery';
import { opcoesMovimentos } from '@/hooks/useConsultaErpQuery';
import { opcoesItensContados, useCatalogoDeGradesQuery } from '@/hooks/useReposicaoMalaQuery';
import { DIAS_DE_COBERTURA, montarReposicao, pecas, pecasEUnidades, unidades } from '@/lib/reposicaoMala';
import {
  useEstoqueExternoQuery,
  useEstoqueInternoQuery,
  useEstoqueInventariadoQuery,
  opcoesEstoqueExterno,
} from '@/hooks/usePanoramaQuery';
import {
  DIAS_VENCIDA,
  DIFERENCA_RELEVANTE,
  LOJA_PADRAO,
  ROTULO_PASSO,
  ehOculos,
  giroDaMala,
  linkPedirContagem,
  montarCentral,
  somarContagens,
  somarErpPorTerceiro,
  cicloDaMala,
  type EtapaCiclo,
  type GiroMala,
  type IdadeContagem,
  type PassoDoCiclo,
  type LinhaMala,
  type PassoMala,
} from '@/lib/centralEstoque';

/**
 * Central do estoque — a porta de entrada do gestor.
 *
 * Pedido do Erick para o Fábio, que tem pouca familiaridade com sistemas: uma página só,
 * que mostra o estoque do grupo e deixa agir na mala sem sair dela. Por isso a forma:
 *
 *   1. um cartão por empresa, sem somar — Focco é armação, Power é lente por grau;
 *   2. "Precisa de você": quantas malas pedem cada ação, e o clique filtra a lista;
 *   3. a lista de malas, já ordenada pelo que é mais urgente;
 *   4. o painel da mala, com as ações. A reposição abre aqui mesmo, por cima.
 *
 * Power e Óticas entram quando a importação dos Excels existir. Até lá o cartão diz que
 * espera o arquivo — mostrar zero seria apresentar ausência de dado como estoque vazio.
 */

const fmt = (n: number) => n.toLocaleString('pt-BR');
const fmtReais = (n: number) =>
  n >= 1_000_000
    ? `R$ ${(n / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`
    : `R$ ${(n / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`;
const dia = (iso: string) => format(parseISO(iso), 'dd/MM/yy');
const diaCurto = (iso: string) => format(parseISO(iso), 'dd/MM');

const TOM_PASSO: Record<PassoMala, string> = {
  aprovar: 'bg-warning-subtle text-warning-strong',
  contar: 'bg-destructive-subtle text-destructive-strong',
  conferir: 'bg-info-subtle text-info-strong',
  'em-dia': 'bg-success-subtle text-success-strong',
};

/**
 * Borda fina no tom do quadro. Só o fundo claro não separava o quadro do cartão branco
 * ao lado; a borda de 1px no mesmo tom desenha o contorno sem pesar.
 */
const BORDA_FILTRO: Record<PassoMala | 'repor' | 'sem-venda', string> = {
  aprovar: 'border-warning/30',
  contar: 'border-destructive/30',
  conferir: 'border-info/30',
  'em-dia': 'border-success/30',
  repor: 'border-primary/30',
  'sem-venda': 'border-border',
};

/** O que o quadro filtra: um passo da mala, ou uma das duas leituras de venda. */
type Filtro = PassoMala | 'repor' | 'sem-venda';

const ROTULO_FILTRO: Record<Filtro, string> = {
  ...ROTULO_PASSO,
  repor: 'A repor',
  'sem-venda': 'Sem venda em 30 dias',
};

const TOM_FILTRO: Record<Filtro, string> = {
  ...TOM_PASSO,
  repor: 'bg-primary/10 text-primary',
  'sem-venda': 'bg-card text-foreground',
};

/**
 * Falta e sobra de cada mala: a conta da Reposição, rodada para todas as malas de uma vez.
 *
 * As consultas usam as MESMAS chaves da aba Reposição (venda por vendedor, mala por
 * terceiro, contagem por inventário, saldo da loja), então abrir "Repor a mala" depois
 * não vai de novo ao ERP. O gateway atende em fila, por isso os quadros de venda chegam
 * alguns segundos depois do resto — e mostram que estão calculando.
 */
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

export default function CentralEstoque() {
  const queryClient = useQueryClient();
  const mobile = useIsMobile();

  // O Ciclone vai sem clique: esta é a tela de abrir e ver. O cache de 10 minutos das
  // consultas do Panorama evita repetir a viagem a cada volta para a página.
  const interno = useEstoqueInternoQuery({ nivel: 'modelo' });
  const externo = useEstoqueExternoQuery({ nivel: 'categoria' });
  const contados = useEstoqueInventariadoQuery(true);
  const fila = useInventariosAguardandoQuery(true);
  const vendedores = useVendedoresQuery();

  const [filtro, setFiltro] = useState<Filtro | null>(null);
  const [selecionada, setSelecionada] = useState<string | null>(null);
  const [painelMobile, setPainelMobile] = useState(false);
  const [reposicaoDe, setReposicaoDe] = useState<LinhaMala | null>(null);
  const [acertoDe, setAcertoDe] = useState<LinhaMala | null>(null);

  const focco = useMemo(() => {
    if (!interno.data || !externo.data) return null;
    let deposito = 0;
    let custo = 0;
    for (const l of interno.data) {
      if (!ehOculos(l.tipo)) continue;
      deposito += l.quantidade;
      custo += l.custo;
    }
    let malas = 0;
    for (const l of externo.data) {
      if (!ehOculos(l.tipo)) continue;
      malas += l.quantidade;
      custo += l.custo;
    }
    return { deposito, malas, total: deposito + malas, custo };
  }, [interno.data, externo.data]);

  const central = useMemo(() => {
    if (!vendedores.data || !contados.data || !fila.data) return null;
    return montarCentral(
      vendedores.data,
      // Sem ERP a lista ainda serve — contagem, idade e fila são do app. As colunas do
      // ERP ficam vazias em vez de a tela inteira esperar a VPN.
      externo.data ? somarErpPorTerceiro(externo.data) : new Map(),
      somarContagens(contados.data),
      fila.data
    );
  }, [vendedores.data, contados.data, fila.data, externo.data]);

  const erpCarregado = !!externo.data;
  const giro = useGiroDasMalas(central?.malas);

  const totaisDeVenda = useMemo(() => {
    let qtdPecas = 0;
    let qtdUnidades = 0;
    let malasARepor = 0;
    let semVenda = 0;
    for (const g of giro.giros.values()) {
      qtdPecas += g.reporPecas;
      qtdUnidades += g.repor;
      if (g.repor > 0) malasARepor += 1;
      if (g.semVenda) semVenda += 1;
    }
    return { pecas: qtdPecas, unidades: qtdUnidades, malasARepor, semVenda };
  }, [giro.giros]);

  const contagemPorPasso = useMemo(() => {
    const c: Record<PassoMala, number> = { aprovar: 0, contar: 0, conferir: 0, 'em-dia': 0 };
    central?.malas.forEach((m) => (c[m.passo] += 1));
    return c;
  }, [central]);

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
          o: ORDEM_ETAPA[
            proximaEtapa(m, giro.giros.get(m.codigo_vendedor), erpCarregado) ?? 'em-dia'
          ],
        }))
        .sort((a, b) => a.o - b.o || (b.m.erp ?? 0) - (a.m.erp ?? 0))
        .map(({ m }) => m),
    [central, filtro, giro.giros, erpCarregado]
  );

  // Sem escolha, o painel mostra a primeira da lista — a mais urgente. Painel vazio
  // seria uma área inteira da tela pedindo um clique antes de dizer qualquer coisa.
  const mala = central?.malas.find((m) => m.codigo_vendedor === selecionada) ?? visiveis[0] ?? null;

  const escolher = (m: LinhaMala) => {
    setSelecionada(m.codigo_vendedor);
    if (mobile) setPainelMobile(true);
  };

  const atualizar = () => {
    void queryClient.invalidateQueries({ queryKey: ['erp', 'panorama'] });
    void queryClient.invalidateQueries({ queryKey: ['panorama', 'estoque-inventariado'] });
    void queryClient.invalidateQueries({ queryKey: ['inventarios-aguardando'] });
    void queryClient.invalidateQueries({ queryKey: ['vendedores'] });
    void queryClient.invalidateQueries({ queryKey: ['erp', 'movimentos'] });
    void queryClient.invalidateQueries({ queryKey: ['itens-inventario', 'contados'] });
  };

  const buscando =
    interno.isFetching ||
    externo.isFetching ||
    contados.isFetching ||
    fila.isFetching ||
    vendedores.isFetching;

  const painel = mala ? (
    <PainelMala
      mala={mala}
      erpCarregado={erpCarregado}
      giro={giro.giros.get(mala.codigo_vendedor)}
      calculando={!giro.pronto && !giro.falhou}
      onRepor={() => {
        setPainelMobile(false);
        setReposicaoDe(mala);
      }}
      onAcertar={() => {
        setPainelMobile(false);
        setAcertoDe(mala);
      }}
    />
  ) : null;

  return (
    <AppLayout>
      {/* No desktop o painel da mala FLUTUA fixo na direita da janela, com o mesmo recuo
          de 12px e o mesmo contorno arredondado do menu lateral — as duas colunas fixas da
          tela ficam irmãs. A página recua 25,75rem = 25rem do painel + 0,75rem da margem
          dele; o `p-6` do <main> vira o vão entre a lista e o painel. Mudar a largura ou
          a margem do painel sem mexer aqui faz ele cobrir a lista. */}
      <div className="space-y-6 lg:pr-[25.75rem]">
        <PageHeader
          title="Central do estoque"
          description="O estoque do grupo e o que cada mala precisa, numa página só."
          isFetching={buscando}
          action={
            <Button variant="outline" onClick={atualizar} disabled={buscando}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Atualizar
            </Button>
          }
        />

        {/* 1 · Empresas */}
        <section aria-label="Empresas" className="grid gap-3 md:grid-cols-3">
          <div className="rounded-2xl border bg-card p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Focco · armações</span>
              <span className="rounded-lg bg-success-subtle px-2 py-0.5 text-xs font-semibold text-success-strong">
                Ao vivo · Ciclone
              </span>
            </div>
            {focco ? (
              <>
                <p className="mt-2 text-4xl font-extrabold tabular-nums tracking-tight">
                  {fmt(focco.total)}
                  <span className="ml-2 text-base font-normal text-muted-foreground">óculos</span>
                </p>
                <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t pt-3 text-sm">
                  <span>
                    <span className="text-muted-foreground">Depósito </span>
                    <span className="font-semibold tabular-nums">{fmt(focco.deposito)}</span>
                  </span>
                  <span>
                    <span className="text-muted-foreground">Malas </span>
                    <span className="font-semibold tabular-nums">{fmt(focco.malas)}</span>
                  </span>
                  <span>
                    <span className="text-muted-foreground">A custo </span>
                    <span className="font-semibold tabular-nums">{fmtReais(focco.custo)}</span>
                  </span>
                </div>
              </>
            ) : interno.isError || externo.isError ? (
              <div className="mt-3 space-y-2">
                <p className="flex items-center gap-2 text-sm text-destructive-strong">
                  <AlertTriangle className="h-4 w-4" />
                  ERP fora do ar agora.
                </p>
                <Button variant="outline" onClick={atualizar}>
                  Tentar de novo
                </Button>
              </div>
            ) : (
              <div className="mt-3 space-y-2">
                <Skeleton className="h-10 w-40" />
                <Skeleton className="h-5 w-full" />
              </div>
            )}
          </div>

          <CartaoAguardando
            nome="Power · lentes"
            texto="Entra pelo Excel do Microbit. Aguardando a importação."
          />
          <CartaoAguardando
            nome="Óticas"
            texto="Entra pelo Excel do SSótica. Aguardando o primeiro arquivo."
          />
        </section>

        {/* 2 · Precisa de você */}
        <section aria-labelledby="precisa" className="space-y-3">
          <h2 id="precisa" className="text-lg font-semibold">
            Precisa de você
          </h2>
          {central ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]">
              <Pendencia
                numero={contagemPorPasso.contar}
                titulo={`Sem contar há +${DIAS_VENCIDA} dias`}
                tom="contar"
                ativo={filtro === 'contar'}
                onClick={() => setFiltro((f) => (f === 'contar' ? null : 'contar'))}
              />
              <Pendencia
                numero={contagemPorPasso.aprovar}
                titulo="Contagens a aprovar"
                tom="aprovar"
                ativo={filtro === 'aprovar'}
                onClick={() => setFiltro((f) => (f === 'aprovar' ? null : 'aprovar'))}
              />
              <Pendencia
                numero={contagemPorPasso.conferir}
                titulo="ERP longe da contagem"
                tom="conferir"
                ativo={filtro === 'conferir'}
                onClick={() => setFiltro((f) => (f === 'conferir' ? null : 'conferir'))}
              />
              <Pendencia
                numero={giro.pronto ? totaisDeVenda.pecas : null}
                titulo="Peças a repor"
                apoio={
                  giro.falhou
                    ? 'ERP fora do ar'
                    : giro.pronto
                      ? `${unidades(totaisDeVenda.unidades)} em ${totaisDeVenda.malasARepor} ${totaisDeVenda.malasARepor === 1 ? 'mala' : 'malas'}`
                      : 'calculando a venda…'
                }
                tom="repor"
                ativo={filtro === 'repor'}
                onClick={() => setFiltro((f) => (f === 'repor' ? null : 'repor'))}
              />
              <Pendencia
                numero={giro.pronto ? totaisDeVenda.semVenda : null}
                titulo="Sem venda em 30 dias"
                apoio={
                  giro.falhou
                    ? 'ERP fora do ar'
                    : giro.pronto
                      ? 'com peça na mala'
                      : 'calculando a venda…'
                }
                tom="sem-venda"
                ativo={filtro === 'sem-venda'}
                onClick={() => setFiltro((f) => (f === 'sem-venda' ? null : 'sem-venda'))}
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-24 rounded-2xl" />
              ))}
            </div>
          )}
        </section>

        {/* 3 + 4 · Malas e painel */}
        <section aria-labelledby="malas" className="grid items-start gap-4">
          <div className="min-w-0 space-y-3 rounded-2xl border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="malas" className="text-lg font-semibold">
                Malas
                {filtro && (
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    · {ROTULO_FILTRO[filtro]}
                  </span>
                )}
              </h2>
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                {filtro && (
                  <Button variant="ghost" onClick={() => setFiltro(null)}>
                    Ver todas
                  </Button>
                )}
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
                        ativa={!mobile && mala?.codigo_vendedor === m.codigo_vendedor}
                        erpCarregado={erpCarregado}
                        giro={giro.giros.get(m.codigo_vendedor)}
                        onClick={() => escolher(m)}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {central && erpCarregado && central.foraDoApp.terceiros > 0 && (
              <p className="flex items-start gap-2 border-t pt-3 text-xs text-muted-foreground">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Mais <span className="tabular-nums">{fmt(central.foraDoApp.quantidade)}</span>{' '}
                  óculos com {central.foraDoApp.terceiros} terceiros que não contam no app
                  (inativos, a própria empresa e outros).
                </span>
              </p>
            )}
          </div>

          {!mobile && (
            <aside className="rounded-2xl border bg-card p-5 lg:fixed lg:inset-y-3 lg:right-3 lg:z-30 lg:w-[25rem] lg:overflow-y-auto lg:overscroll-contain lg:shadow-lg">
              {painel ?? <Skeleton className="h-64" />}
            </aside>
          )}
        </section>
      </div>

      {mobile && (
        <Dialog open={painelMobile} onOpenChange={setPainelMobile}>
          <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="sr-only">Mala</DialogTitle>
            </DialogHeader>
            {painel}
          </DialogContent>
        </Dialog>
      )}

      {acertoDe && (
        // `key`: cada mala começa o passo a passo do zero, sem herdar escolhas da anterior.
        <AcertoMala
          key={acertoDe.codigo_vendedor}
          mala={acertoDe}
          aberto
          onFechar={() => setAcertoDe(null)}
        />
      )}

      <Dialog open={!!reposicaoDe} onOpenChange={(aberto) => !aberto && setReposicaoDe(null)}>
        <DialogContent className="max-h-[92vh] w-[96vw] max-w-6xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Repor a mala · {reposicaoDe?.nome}</DialogTitle>
          </DialogHeader>
          {reposicaoDe?.inventarioAprovado && (
            <XmlPorReposicaoTab inventarioInicial={reposicaoDe.inventarioAprovado} />
          )}
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}

function CartaoAguardando({ nome, texto }: { nome: string; texto: string }) {
  return (
    <div className="rounded-2xl border border-dashed bg-card p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{nome}</span>
        <span className="rounded-lg bg-warning-subtle px-2 py-0.5 text-xs font-semibold text-warning-strong">
          Em breve
        </span>
      </div>
      <p className="mt-2 text-4xl font-extrabold text-muted-foreground/60">—</p>
      <p className="mt-3 border-t pt-3 text-sm text-muted-foreground">{texto}</p>
    </div>
  );
}

function Pendencia({
  numero,
  titulo,
  apoio,
  tom,
  ativo,
  onClick,
}: {
  /** `null` enquanto calcula: mostrar 0 nesse meio-tempo diria "nada a fazer". */
  numero: number | null;
  titulo: string;
  apoio?: string;
  tom: Filtro;
  ativo: boolean;
  onClick: () => void;
}) {
  const apagado = numero === null || numero === 0;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={numero === null}
      aria-pressed={ativo}
      className={`flex min-w-0 flex-col items-start gap-1 rounded-2xl border p-3.5 text-left transition-shadow hover:shadow-md disabled:cursor-wait ${
        apagado
          ? 'border-border bg-muted/60 text-muted-foreground'
          : `${TOM_FILTRO[tom]} ${BORDA_FILTRO[tom]}`
      } ${ativo ? 'ring-2 ring-ring ring-offset-2' : ''}`}
    >
      {numero === null ? (
        <Skeleton className="h-8 w-12" />
      ) : (
        <span className="text-3xl font-extrabold leading-none tabular-nums">{fmt(numero)}</span>
      )}
      <span className="w-full text-sm font-semibold leading-snug">{titulo}</span>
      {apoio && <span className="w-full truncate text-xs opacity-80">{apoio}</span>}
    </button>
  );
}

/**
 * O próximo passo da mala, o MESMO que o painel marca como "Agora".
 *
 * A lista mostrava `passo` (a regra da fila) e o painel mostrava o ciclo — e os dois
 * discordavam: o Clelton aparecia "Em dia" na lista e "Repor 19 peças" no painel. Agora
 * a lista lê do ciclo, e só existe uma resposta para "o que fazer com esta mala".
 */
function proximaEtapa(
  m: LinhaMala,
  giro: GiroMala | undefined,
  erpCarregado: boolean
): EtapaCiclo | null {
  return cicloDaMala(m, giro, erpCarregado).find((p) => p.estado === 'agora')?.etapa ?? null;
}

const ORDEM_ETAPA: Record<EtapaCiclo | 'em-dia', number> = {
  contar: 0,
  aprovar: 1,
  acertar: 2,
  repor: 3,
  'em-dia': 4,
};

const TOM_ETAPA: Record<EtapaCiclo | 'em-dia', string> = {
  contar: 'bg-destructive-subtle text-destructive-strong',
  aprovar: 'bg-warning-subtle text-warning-strong',
  acertar: 'bg-info-subtle text-info-strong',
  repor: 'bg-primary/10 text-primary',
  'em-dia': 'bg-success-subtle text-success-strong',
};

function ProximoPasso({ etapa, giro }: { etapa: EtapaCiclo | null; giro: GiroMala | undefined }) {
  const rotulo =
    etapa === 'contar'
      ? 'Pedir contagem'
      : etapa === 'aprovar'
        ? 'Aprovar contagem'
        : etapa === 'acertar'
          ? 'Acertar com o ERP'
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
  if (m.diasDesdeContagem === null) return 'nunca contou';
  if (m.diasDesdeContagem === 0) return 'contou hoje';
  return `contou há ${m.diasDesdeContagem} ${m.diasDesdeContagem === 1 ? 'dia' : 'dias'}`;
}

/** Colunas da lista no desktop — a mesma string no cabeçalho e nas linhas. */
const COLUNAS_MALA = 'sm:grid-cols-[minmax(0,1fr)_5rem_5rem_5.5rem_9.5rem]';

function CabecalhoMalas() {
  return (
    <div
      className={`hidden gap-x-3 px-3 text-2xs font-semibold uppercase tracking-wider text-muted-foreground sm:grid ${COLUNAS_MALA}`}
      aria-hidden="true"
    >
      <span>Representante</span>
      <span className="text-right">ERP hoje</span>
      <span className="text-right">Contado</span>
      <span className="text-right" title="ERP menos a contagem">
        Diferença
      </span>
      <span>Próximo passo</span>
    </div>
  );
}

function LinhaDaMala({
  mala: m,
  ativa,
  erpCarregado,
  giro,
  onClick,
}: {
  mala: LinhaMala;
  ativa: boolean;
  erpCarregado: boolean;
  giro: GiroMala | undefined;
  onClick: () => void;
}) {
  const etapa = proximaEtapa(m, giro, erpCarregado);
  const erp = !erpCarregado ? '…' : m.erp === null ? '—' : fmt(m.erp);
  const erpNegativo = erpCarregado && m.erp !== null && m.erp < 0;
  const contado = m.contado === null ? '—' : fmt(m.contado);
  const dif = erpCarregado && m.erp !== null && m.contado !== null ? m.erp - m.contado : null;
  const difRelevante = m.diferenca !== null && Math.abs(m.diferenca) >= DIFERENCA_RELEVANTE;
  const difTexto =
    dif === null ? '—' : dif === 0 ? '0' : `${dif > 0 ? '+' : '−'}${fmt(Math.abs(dif))}`;
  const corDif = difRelevante ? 'font-bold text-destructive-strong' : 'text-muted-foreground';
  // O percentual vai junto do número porque é ELE que decide a cor: +212 em 745 (28%)
  // fica cinza e +4.293 em 5.295 (81%) fica vermelho. Sem ele, dois positivos pintados
  // diferente pareciam erro da tela.
  const difPct = m.diferenca === null ? null : Math.round(Math.abs(m.diferenca) * 100);
  const dicaDif = `ERP menos a contagem. Fica vermelha a partir de ${Math.round(
    DIFERENCA_RELEVANTE * 100
  )}% de diferença.`;
  const corErp = erpNegativo ? 'text-destructive-strong' : '';
  const dicaErp = erpNegativo ? 'Saldo negativo no ERP: saiu mais do que entrou' : undefined;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={ativa}
      className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors hover:bg-accent/60 ${
        ativa ? 'border-2 border-primary bg-primary/5' : 'border-border/80'
      }`}
    >
      {/* Desktop: uma linha, alinhada ao cabeçalho. */}
      <span className={`hidden items-center gap-x-3 sm:grid ${COLUNAS_MALA}`}>
        <span className="min-w-0">
          <span className="block truncate font-semibold" title={m.nome}>
            {m.nome}
          </span>
          <span className={`block text-xs ${TEXTO_IDADE[m.idade]}`}>{quandoContou(m)}</span>
        </span>
        <span className={`text-right text-base font-bold tabular-nums ${corErp}`} title={dicaErp}>
          {erp}
        </span>
        <span className="text-right text-base font-semibold tabular-nums">{contado}</span>
        <span className={`text-right tabular-nums ${corDif}`} title={dicaDif}>
          <span className="block">{difTexto}</span>
          {difPct !== null && dif !== 0 && <span className="block text-xs">{difPct}%</span>}
        </span>
        <span>
          <ProximoPasso etapa={etapa} giro={giro} />
        </span>
      </span>

      {/* Celular: nome e próximo passo em cima, os três números embaixo. */}
      <span className="flex flex-col gap-1.5 sm:hidden">
        <span className="flex items-start justify-between gap-2">
          <span className="min-w-0">
            <span className="block truncate font-semibold">{m.nome}</span>
            <span className={`block text-xs ${TEXTO_IDADE[m.idade]}`}>{quandoContou(m)}</span>
          </span>
          <ProximoPasso etapa={etapa} giro={giro} />
        </span>
        <span className="flex gap-4 text-sm tabular-nums">
          <span className={corErp}>
            <span className="text-muted-foreground">ERP </span>
            <span className="font-bold">{erp}</span>
          </span>
          <span>
            <span className="text-muted-foreground">Contado </span>
            <span className="font-semibold">{contado}</span>
          </span>
          <span className={corDif}>
            {difTexto}
            {difPct !== null && dif !== 0 && ` (${difPct}%)`}
          </span>
        </span>
      </span>
    </button>
  );
}

const TITULO_ETAPA: Record<EtapaCiclo, string> = {
  contar: 'Contar',
  aprovar: 'Aprovar',
  acertar: 'Acertar com o ERP',
  repor: 'Repor',
};

interface AcaoDaEtapa {
  /** Rótulo do botão cheio, na etapa de agora. */
  rotulo: string;
  /** Rótulo curto, no botão pequeno das outras etapas. */
  curto: string;
  icone: LucideIcon;
  desabilitado?: boolean;
  href?: string;
  to?: string;
  onClick?: () => void;
}

/**
 * O ciclo da mala no painel: as quatro etapas em pé, a de agora destacada.
 *
 * Só a etapa de agora ganha o botão grande e cheio; as outras viram UMA linha com um
 * botão pequeno à direita. Era o que fazia o painel rolar: quatro cartões com botão de
 * 44px cada empilhavam mais de 500px só de ciclo. E é também a regra que o gestor
 * precisa aprender — o botão azul grande é o próximo passo.
 */
function CicloDaMala({
  passos,
  acoes,
}: {
  passos: PassoDoCiclo[];
  acoes: Record<EtapaCiclo, AcaoDaEtapa | null>;
}) {
  return (
    <section aria-label="Ciclo da mala" className="space-y-1.5">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Ciclo do mês
      </p>
      <ol className="space-y-1.5">
        {passos.map((p, i) => {
          const acao = acoes[p.etapa];
          const agora = p.estado === 'agora';
          return (
            <li
              key={p.etapa}
              aria-current={agora ? 'step' : undefined}
              className={`rounded-xl border ${
                agora ? 'border-2 border-primary bg-primary/5 p-3' : 'border-border/80 px-3 py-2'
              }`}
            >
              <div className="flex items-center gap-3">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                    p.estado === 'feita'
                      ? p.atencao
                        ? 'bg-warning text-warning-foreground'
                        : 'bg-success text-success-foreground'
                      : agora
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground'
                  }`}
                  aria-hidden="true"
                >
                  {p.estado === 'feita' ? <Check className="h-4 w-4" /> : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold leading-tight">
                    {TITULO_ETAPA[p.etapa]}
                    {agora && (
                      <span className="ml-2 rounded-md bg-primary px-1.5 py-0.5 text-2xs font-bold uppercase text-primary-foreground">
                        Agora
                      </span>
                    )}
                    <span className="sr-only">
                      {p.estado === 'feita' ? ' (feita)' : agora ? '' : ' (depois)'}
                    </span>
                  </p>
                  <p
                    className={`truncate text-xs ${
                      p.atencao ? 'text-warning-strong' : 'text-muted-foreground'
                    }`}
                    title={p.texto}
                  >
                    {p.texto}
                  </p>
                </div>
                {acao && !agora && <BotaoDaEtapa acao={acao} pequeno />}
              </div>
              {acao && agora && (
                <div className="mt-2">
                  <BotaoDaEtapa acao={acao} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function BotaoDaEtapa({ acao, pequeno }: { acao: AcaoDaEtapa; pequeno?: boolean }) {
  const Icone = acao.icone;
  const conteudo = (
    <>
      <Icone className="mr-1.5 h-4 w-4" />
      {pequeno ? acao.curto : acao.rotulo}
    </>
  );
  const props = pequeno
    ? ({ variant: 'outline', size: 'sm', className: 'shrink-0' } as const)
    : ({ variant: 'default', className: 'w-full' } as const);
  if (acao.desabilitado) {
    return (
      <Button {...props} disabled>
        {conteudo}
      </Button>
    );
  }
  if (acao.href) {
    return (
      <Button asChild {...props}>
        <a href={acao.href} target="_blank" rel="noreferrer">
          {conteudo}
        </a>
      </Button>
    );
  }
  if (acao.to) {
    return (
      <Button asChild {...props}>
        <Link to={acao.to}>{conteudo}</Link>
      </Button>
    );
  }
  return (
    <Button {...props} onClick={acao.onClick}>
      {conteudo}
    </Button>
  );
}

/**
 * O painel da mala, desenhado para caber na altura da tela sem rolar: nome e situação
 * numa linha, três números lado a lado, uma linha de leitura e o ciclo. O que repetia o
 * ciclo (a diferença em peças, as peças a repor, a nota sobre datas) saiu — cada etapa
 * já diz o seu número.
 */
function PainelMala({
  mala: m,
  erpCarregado,
  giro,
  calculando,
  onRepor,
  onAcertar,
}: {
  mala: LinhaMala;
  erpCarregado: boolean;
  giro: GiroMala | undefined;
  calculando: boolean;
  onRepor: () => void;
  onAcertar: () => void;
}) {
  const whatsapp = linkPedirContagem(m.telefone, m.nome);
  const semContagem = !m.inventarioAprovado;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xl font-extrabold leading-tight">{m.nome}</p>
        <ProximoPasso etapa={proximaEtapa(m, giro, erpCarregado)} giro={giro} />
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Numero
          rotulo="ERP hoje"
          valor={!erpCarregado ? '…' : m.erp === null ? '—' : fmt(m.erp)}
          dica="O ERP é de hoje; a contagem é da data dela."
        />
        <Numero
          rotulo={m.dataContagem ? `Contou ${diaCurto(m.dataContagem)}` : 'Contou'}
          valor={m.contado === null ? '—' : fmt(m.contado)}
        />
        <Numero
          rotulo="Vendeu 30d"
          valor={giro ? fmt(giro.vendeu) : semContagem || !calculando ? '—' : '…'}
        />
      </div>

      <Button variant="outline" asChild className="w-full">
        <Link to={`/central/mala/${m.codigo_vendedor}`}>
          <ListChecks className="mr-1.5 h-4 w-4" />
          Ver peça a peça
        </Link>
      </Button>

      {giro && (
        <p className={`text-sm ${giro.semVenda ? 'text-warning-strong' : 'text-muted-foreground'}`}>
          {giro.semVenda
            ? 'Nenhuma venda no mês. Pergunte ao representante antes de mandar mais.'
            : giro.meses !== null
              ? `O que tem na mala dá para ${Math.round(giro.meses)} ${
                  Math.round(giro.meses) === 1 ? 'mês' : 'meses'
                } de venda.`
              : null}
        </p>
      )}

      <CicloDaMala
        passos={cicloDaMala(m, giro, erpCarregado)}
        acoes={{
          contar: {
            rotulo: whatsapp ? 'Pedir contagem pelo WhatsApp' : 'Sem telefone cadastrado',
            curto: whatsapp ? 'Pedir' : 'Sem telefone',
            icone: MessageCircle,
            href: whatsapp ?? undefined,
            desabilitado: !whatsapp,
          },
          aprovar: m.aguardando
            ? {
                rotulo: 'Revisar e aprovar',
                curto: 'Aprovar',
                icone: ClipboardCheck,
                to: `/conferencia?inventario=${m.aguardando.id}`,
              }
            : null,
          acertar: {
            rotulo: 'Acertar a mala',
            curto: 'Acertar',
            icone: GitCompare,
            onClick: onAcertar,
            desabilitado: semContagem,
          },
          repor: {
            rotulo:
              giro && giro.repor > 0
                ? `Repor ${pecasEUnidades(giro.reporPecas, giro.repor)}`
                : 'Repor a mala',
            curto: 'Repor',
            icone: PackagePlus,
            onClick: onRepor,
            desabilitado: semContagem,
          },
        }}
      />
    </div>
  );
}

function Numero({ rotulo, valor, dica }: { rotulo: string; valor: string; dica?: string }) {
  return (
    <div className="rounded-xl bg-muted px-2.5 py-2" title={dica}>
      <p className="truncate text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
        {rotulo}
      </p>
      <p className="text-xl font-extrabold tabular-nums">{valor}</p>
    </div>
  );
}
