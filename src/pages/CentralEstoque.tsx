import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import {
  AlertTriangle,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  GitCompare,
  Info,
  MessageCircle,
  PackagePlus,
  RefreshCw,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { XmlPorReposicaoTab } from '@/components/XmlPorReposicaoTab';
import { useIsMobile } from '@/hooks/use-mobile';
import { useVendedoresQuery } from '@/hooks/useVendedoresQuery';
import { useInventariosAguardandoQuery } from '@/hooks/useDashboardQuery';
import {
  useEstoqueExternoQuery,
  useEstoqueInternoQuery,
  useEstoqueInventariadoQuery,
} from '@/hooks/usePanoramaQuery';
import {
  DIAS_VENCIDA,
  ROTULO_PASSO,
  ehOculos,
  linkPedirContagem,
  montarCentral,
  somarContagens,
  somarErpPorTerceiro,
  type IdadeContagem,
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

const TOM_PASSO: Record<PassoMala, string> = {
  aprovar: 'bg-warning-subtle text-warning-strong',
  contar: 'bg-destructive-subtle text-destructive-strong',
  conferir: 'bg-info-subtle text-info-strong',
  'em-dia': 'bg-success-subtle text-success-strong',
};

const COR_IDADE: Record<IdadeContagem, string> = {
  recente: 'bg-success',
  atencao: 'bg-warning',
  vencida: 'bg-destructive',
  nunca: 'bg-muted-foreground/50',
};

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

  const [filtro, setFiltro] = useState<PassoMala | null>(null);
  const [selecionada, setSelecionada] = useState<string | null>(null);
  const [painelMobile, setPainelMobile] = useState(false);
  const [reposicaoDe, setReposicaoDe] = useState<LinhaMala | null>(null);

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

  const contagemPorPasso = useMemo(() => {
    const c: Record<PassoMala, number> = { aprovar: 0, contar: 0, conferir: 0, 'em-dia': 0 };
    central?.malas.forEach((m) => (c[m.passo] += 1));
    return c;
  }, [central]);

  const visiveis = useMemo(
    () => (central?.malas ?? []).filter((m) => !filtro || m.passo === filtro),
    [central, filtro]
  );

  // Sem escolha, o painel mostra a primeira da lista — a mais urgente. Painel vazio
  // seria uma área inteira da tela pedindo um clique antes de dizer qualquer coisa.
  const mala =
    central?.malas.find((m) => m.codigo_vendedor === selecionada) ?? visiveis[0] ?? null;

  const escolher = (m: LinhaMala) => {
    setSelecionada(m.codigo_vendedor);
    if (mobile) setPainelMobile(true);
  };

  const atualizar = () => {
    void queryClient.invalidateQueries({ queryKey: ['erp', 'panorama'] });
    void queryClient.invalidateQueries({ queryKey: ['panorama', 'estoque-inventariado'] });
    void queryClient.invalidateQueries({ queryKey: ['inventarios-aguardando'] });
    void queryClient.invalidateQueries({ queryKey: ['vendedores'] });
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
      onRepor={() => {
        setPainelMobile(false);
        setReposicaoDe(mala);
      }}
    />
  ) : null;

  return (
    <AppLayout>
      <div className="space-y-6">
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
            <div className="grid gap-3 sm:grid-cols-3">
              <Pendencia
                numero={contagemPorPasso.aprovar}
                titulo="Contagens a aprovar"
                tom="aprovar"
                ativo={filtro === 'aprovar'}
                onClick={() => setFiltro((f) => (f === 'aprovar' ? null : 'aprovar'))}
              />
              <Pendencia
                numero={contagemPorPasso.contar}
                titulo={`Sem contar há +${DIAS_VENCIDA} dias`}
                tom="contar"
                ativo={filtro === 'contar'}
                onClick={() => setFiltro((f) => (f === 'contar' ? null : 'contar'))}
              />
              <Pendencia
                numero={contagemPorPasso.conferir}
                titulo="ERP longe da contagem"
                tom="conferir"
                ativo={filtro === 'conferir'}
                onClick={() => setFiltro((f) => (f === 'conferir' ? null : 'conferir'))}
              />
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-3">
              <Skeleton className="h-20" />
              <Skeleton className="h-20" />
              <Skeleton className="h-20" />
            </div>
          )}
        </section>

        {/* 3 + 4 · Malas e painel */}
        <section
          aria-labelledby="malas"
          className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]"
        >
          <div className="min-w-0 space-y-3 rounded-2xl border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="malas" className="text-lg font-semibold">
                Malas
                {filtro && (
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    · {ROTULO_PASSO[filtro]}
                  </span>
                )}
              </h2>
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <Legenda cor={COR_IDADE.recente} texto="contada até 30 dias" />
                <Legenda cor={COR_IDADE.atencao} texto="31 a 90" />
                <Legenda cor={COR_IDADE.vencida} texto="+90 ou nunca" />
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
              <ul className="space-y-1.5">
                {visiveis.map((m) => (
                  <li key={m.codigo_vendedor}>
                    <LinhaDaMala
                      mala={m}
                      ativa={!mobile && mala?.codigo_vendedor === m.codigo_vendedor}
                      erpCarregado={erpCarregado}
                      onClick={() => escolher(m)}
                    />
                  </li>
                ))}
              </ul>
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
            <aside className="rounded-2xl border bg-card p-5 lg:sticky lg:top-4">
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
  tom,
  ativo,
  onClick,
}: {
  numero: number;
  titulo: string;
  tom: PassoMala;
  ativo: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={ativo}
      className={`flex items-center gap-4 rounded-2xl p-4 text-left transition-opacity hover:opacity-90 ${
        numero === 0 ? 'bg-muted text-muted-foreground' : TOM_PASSO[tom]
      } ${ativo ? 'ring-2 ring-ring ring-offset-2' : ''}`}
    >
      <span className="text-4xl font-extrabold leading-none tabular-nums">{numero}</span>
      <span className="font-semibold">{titulo}</span>
    </button>
  );
}

function Legenda({ cor, texto }: { cor: string; texto: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 rounded-full ${cor}`} aria-hidden="true" />
      {texto}
    </span>
  );
}

function Selo({ passo }: { passo: PassoMala }) {
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold ${TOM_PASSO[passo]}`}
    >
      {ROTULO_PASSO[passo]}
    </span>
  );
}

function textoContagem(m: LinhaMala) {
  if (!m.dataContagem) return 'nunca contou';
  return `${dia(m.dataContagem)} · há ${m.diasDesdeContagem} dias`;
}

function LinhaDaMala({
  mala: m,
  ativa,
  erpCarregado,
  onClick,
}: {
  mala: LinhaMala;
  ativa: boolean;
  erpCarregado: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={ativa}
      className={`grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2.5 text-left transition-colors hover:bg-accent/60 sm:grid-cols-[minmax(0,1.4fr)_6rem_minmax(0,1.3fr)_10rem] ${
        ativa ? 'border-primary bg-accent/40' : 'border-border/80'
      }`}
    >
      <span className="flex min-w-0 items-center gap-2 font-semibold">
        <span
          className={`h-2.5 w-2.5 shrink-0 rounded-full ${COR_IDADE[m.idade]}`}
          aria-hidden="true"
        />
        <span className="truncate">{m.nome}</span>
      </span>
      <span className="text-right tabular-nums sm:order-none">
        <span className="block text-2xs uppercase tracking-wider text-muted-foreground">
          ERP hoje
        </span>
        <span className="text-lg font-bold">
          {!erpCarregado ? '…' : m.erp === null ? '—' : fmt(m.erp)}
        </span>
      </span>
      <span className="min-w-0 tabular-nums">
        <span className="block text-2xs uppercase tracking-wider text-muted-foreground">
          Contado
        </span>
        <span className="font-semibold">{m.contado === null ? '—' : fmt(m.contado)}</span>
        <span className="ml-1.5 text-xs text-muted-foreground">{textoContagem(m)}</span>
      </span>
      <span className="justify-self-end sm:justify-self-start">
        <Selo passo={m.passo} />
      </span>
    </button>
  );
}

function PainelMala({
  mala: m,
  erpCarregado,
  onRepor,
}: {
  mala: LinhaMala;
  erpCarregado: boolean;
  onRepor: () => void;
}) {
  const whatsapp = linkPedirContagem(m.telefone, m.nome);
  const podeRepor = !!m.inventarioAprovado;
  const principal = m.passo;

  const diferenca =
    erpCarregado && m.erp !== null && m.contado !== null ? m.erp - m.contado : null;

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Mala
        </p>
        <p className="text-2xl font-extrabold">{m.nome}</p>
        <Selo passo={m.passo} />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-muted p-3">
          <p className="text-xs text-muted-foreground">ERP diz hoje</p>
          <p className="text-2xl font-extrabold tabular-nums">
            {!erpCarregado ? '…' : m.erp === null ? '—' : fmt(m.erp)}
          </p>
        </div>
        <div className="rounded-xl bg-muted p-3">
          <p className="text-xs text-muted-foreground">
            {m.dataContagem ? `Contou em ${dia(m.dataContagem)}` : 'Contagem aprovada'}
          </p>
          <p className="text-2xl font-extrabold tabular-nums">
            {m.contado === null ? '—' : fmt(m.contado)}
          </p>
        </div>
      </div>

      {diferenca !== null && diferenca !== 0 && (
        <p className="text-sm text-muted-foreground">
          O ERP tem{' '}
          <span className="font-semibold tabular-nums text-foreground">
            {fmt(Math.abs(diferenca))} {diferenca > 0 ? 'a mais' : 'a menos'}
          </span>{' '}
          que a contagem.
        </p>
      )}

      {m.aguardando && (
        <p className="rounded-xl bg-warning-subtle p-3 text-sm text-warning-strong">
          Contagem de {dia(m.aguardando.data_inventario)} esperando aprovação ·{' '}
          <span className="tabular-nums">{fmt(m.aguardando.itens_contados)}</span> produtos.
        </p>
      )}

      <div className="flex flex-col gap-2">
        {m.aguardando && (
          <Button asChild variant={principal === 'aprovar' ? 'default' : 'outline'}>
            <Link to={`/conferencia?inventario=${m.aguardando.id}`}>
              <ClipboardCheck className="mr-2 h-4 w-4" />
              Revisar e aprovar
            </Link>
          </Button>
        )}

        <Button
          variant={principal === 'conferir' || principal === 'em-dia' ? 'default' : 'outline'}
          onClick={onRepor}
          disabled={!podeRepor}
        >
          {principal === 'conferir' ? (
            <GitCompare className="mr-2 h-4 w-4" />
          ) : (
            <PackagePlus className="mr-2 h-4 w-4" />
          )}
          {principal === 'conferir' ? 'Ver diferenças e repor' : 'Repor a mala'}
        </Button>

        {whatsapp ? (
          <Button asChild variant={principal === 'contar' ? 'default' : 'outline'}>
            <a href={whatsapp} target="_blank" rel="noreferrer">
              <MessageCircle className="mr-2 h-4 w-4" />
              Pedir contagem
            </a>
          </Button>
        ) : (
          <Button variant="outline" disabled>
            <MessageCircle className="mr-2 h-4 w-4" />
            Pedir contagem · sem telefone
          </Button>
        )}

        <Button asChild variant="ghost">
          <Link to="/conferencia">
            <ClipboardList className="mr-2 h-4 w-4" />
            Histórico de contagens
          </Link>
        </Button>
      </div>

      {!podeRepor && (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <FileSpreadsheet className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Repor precisa de uma contagem aprovada desta mala.
        </p>
      )}

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />O ERP é de hoje; a contagem é da data
        dela. Parte da diferença é remessa e venda depois da contagem.
      </p>
    </div>
  );
}
