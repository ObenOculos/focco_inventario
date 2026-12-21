import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Hourglass,
  MinusCircle,
  PackageX,
  Search,
  Tags,
} from 'lucide-react';
import { CartaoResumo } from '@/components/CartaoResumo';
import { SeletorMarcas } from '@/components/SeletorMarcas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DetalhePecaFocco } from './DetalhePecaFocco';
import { useFoccoPecasQuery } from '@/hooks/useFoccoPecasQuery';
import { fmt } from '@/lib/formatoEstoque';
import { cores, resumirPeca, type LinhaPeca } from '@/lib/pecasFocco';

/**
 * As referências da Focco e o que falta no depósito (pedido do Fábio, 2026-12-10).
 *
 * Os quadros contam CORES, não referências: uma referência com saldo alto pode estar sem
 * justamente a cor que vende.
 */

type Filtro = 'zeradas' | 'acabando' | 'negativas';

const RESUMIDAS = 12;
const COLUNAS = 'sm:grid-cols-[minmax(0,1fr)_5rem_5rem_6rem_9rem_1.25rem]';

export function PecasFocco() {
  const q = useFoccoPecasQuery();
  const [filtro, setFiltro] = useState<Filtro | null>(null);
  const [marcasEscolhidas, setMarcasEscolhidas] = useState<string[]>([]);
  const [busca, setBusca] = useState('');
  const [todas, setTodas] = useState(false);
  /** A referência aberta no modal: o detalhe não tira o Fábio da Visão geral. */
  const [aberta, setAberta] = useState<string | null>(null);

  const linhas = useMemo(() => q.data?.pecas.map(resumirPeca), [q.data]);
  const marcas = useMemo(
    () => [...new Set((linhas ?? []).map((l) => l.marca))].filter(Boolean).sort(),
    [linhas]
  );
  const total = (campo: Filtro) => linhas?.reduce((s, l) => s + l[campo], 0) ?? null;

  const filtradas = useMemo(() => {
    const termo = busca.trim().toUpperCase();
    const lista = (linhas ?? []).filter(
      (l) =>
        (marcasEscolhidas.length === 0 || marcasEscolhidas.includes(l.marca)) &&
        (!termo || l.codigo.toUpperCase().includes(termo)) &&
        (!filtro || l[filtro] > 0)
    );
    return filtro ? lista.sort((a, b) => b[filtro] - a[filtro]) : lista;
  }, [linhas, marcasEscolhidas, busca, filtro]);

  const alternar = (f: Filtro) => setFiltro((atual) => (atual === f ? null : f));
  const visiveis = todas ? filtradas : filtradas.slice(0, RESUMIDAS);

  return (
    // Desenho novo (21/12/2026): os três números em cartões que filtram, os filtros numa
    // linha e a lista num cartão, como as abas Estoque e Vendas.
    <section aria-label="Referências da Focco" className="space-y-4">
      {q.isError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive-subtle p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-destructive-strong">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Não foi possível carregar as referências.
          </p>
          <Button variant="outline" onClick={() => q.refetch()}>
            Tentar de novo
          </Button>
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <CartaoResumo
              icone={PackageX}
              titulo="Cores que vendem, sem estoque"
              tom="alerta"
              numero={total('zeradas') === null ? null : fmt(total('zeradas')!)}
              frase="na Focco 02 · clique para ver"
              ativo={filtro === 'zeradas'}
              onClick={() => alternar('zeradas')}
            />
            <CartaoResumo
              icone={Hourglass}
              titulo="Cores acabando"
              tom="atencao"
              numero={total('acabando') === null ? null : fmt(total('acabando')!)}
              frase="menos de 30 dias de venda"
              ativo={filtro === 'acabando'}
              onClick={() => alternar('acabando')}
            />
            <CartaoResumo
              icone={MinusCircle}
              titulo="Cores negativas"
              tom="atencao"
              numero={total('negativas') === null ? null : fmt(total('negativas')!)}
              frase="a acertar no Ciclone"
              ativo={filtro === 'negativas'}
              onClick={() => alternar('negativas')}
            />
          </div>

          <CartaoResumo
            icone={Tags}
            titulo="Referências"
            tom="neutro"
            etiqueta={linhas ? `${fmt(filtradas.length)} referências` : undefined}
            info="A falta compara o saldo da Focco 02 com a venda dos últimos 30 dias, cor por cor. A Focco 01 é o sistema antigo e não entra em nenhum total; o extrato dela continua ao abrir a referência."
          >
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Buscar referência (ex.: OB1108)"
                  aria-label="Buscar referência"
                  className="pl-9"
                />
              </div>
              <SeletorMarcas
                opcoes={marcas.map((m) => ({ valor: m }))}
                marcas={marcasEscolhidas}
                onMarcas={setMarcasEscolhidas}
              />
              {(filtro || busca || marcasEscolhidas.length > 0) && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setFiltro(null);
                    setBusca('');
                    setMarcasEscolhidas([]);
                  }}
                >
                  Limpar filtros
                </Button>
              )}
            </div>

            {!linhas ? (
              <div className="space-y-2">
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="h-14" />
                ))}
              </div>
            ) : filtradas.length === 0 ? (
              <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
                Nenhuma referência com esses filtros.
              </p>
            ) : (
              <div className="space-y-1.5">
                <div
                  className={`hidden gap-x-3 px-3 text-2xs font-semibold uppercase tracking-wider text-muted-foreground sm:grid ${COLUNAS}`}
                  aria-hidden="true"
                >
                  <span>Referência</span>
                  <span className="text-right">Focco 02</span>
                  <span className="text-right">Malas</span>
                  <span className="text-right">Vendeu 30d</span>
                  <span>Depósito</span>
                  <span />
                </div>
                <ul className="space-y-1.5">
                  {visiveis.map((l) => (
                    <li key={l.codigo}>
                      <Linha linha={l} filtro={filtro} onAbrir={() => setAberta(l.codigo)} />
                    </li>
                  ))}
                </ul>
                {filtradas.length > RESUMIDAS && (
                  <Button variant="outline" className="w-full" onClick={() => setTodas((v) => !v)}>
                    {todas ? 'Mostrar menos' : `Ver todas as ${fmt(filtradas.length)} referências`}
                  </Button>
                )}
              </div>
            )}
          </CartaoResumo>
        </>
      )}
      <Dialog open={aberta !== null} onOpenChange={(v) => !v && setAberta(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle className="tabular-nums">{aberta}</DialogTitle>
          </DialogHeader>
          {aberta && <DetalhePecaFocco codigo={aberta} />}
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** Cor da etiqueta de cada linha da lista (os cartões de cima levam só a faixa). */
const TOM: Record<Filtro, string> = {
  zeradas: 'bg-destructive-subtle text-destructive-strong border-destructive/30',
  acabando: 'bg-warning-subtle text-warning-strong border-warning/30',
  negativas: 'bg-warning-subtle text-warning-strong border-warning/30',
};

function Etiqueta({ linha: l, filtro }: { linha: LinhaPeca; filtro: Filtro | null }) {
  const [texto, cor] =
    filtro === 'negativas'
      ? [`${cores(l.negativas)} −`, TOM.negativas]
      : l.zeradas > 0 && filtro !== 'acabando'
        ? [`Falta ${cores(l.zeradas)}`, TOM.zeradas]
        : l.acabando > 0
          ? [`Acabando ${cores(l.acabando)}`, TOM.acabando]
          : l.vendeu30 > 0
            ? ['Em dia', 'bg-success-subtle text-success-strong border-success/30']
            : ['Sem venda', 'bg-muted text-muted-foreground border-border'];
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-semibold ${cor}`}
    >
      {texto}
    </span>
  );
}

function Linha({
  linha: l,
  filtro,
  onAbrir,
}: {
  linha: LinhaPeca;
  filtro: Filtro | null;
  onAbrir: () => void;
}) {
  const titulo = (
    <span className="min-w-0">
      <span className="block truncate font-semibold">{l.codigo}</span>
      <span className="block truncate text-xs text-muted-foreground">
        {l.marca || 'Sem marca'} · {cores(l.cores.length)}
      </span>
    </span>
  );
  const negativo = l.loja2 < 0 ? 'text-destructive-strong' : '';
  return (
    <button
      type="button"
      onClick={onAbrir}
      className="block w-full rounded-xl text-left border border-border/80 px-3 py-2.5 transition-colors hover:border-primary/40 hover:bg-accent/60"
    >
      <span className={`hidden items-center gap-x-3 sm:grid ${COLUNAS}`}>
        {titulo}
        <span className={`text-right text-base font-semibold tabular-nums ${negativo}`}>
          {fmt(l.loja2)}
        </span>
        <span className="text-right text-base tabular-nums">{fmt(l.nasMalas)}</span>
        <span className="text-right text-base tabular-nums">{fmt(l.vendeu30)}</span>
        <span>
          <Etiqueta linha={l} filtro={filtro} />
        </span>
        <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      </span>

      <span className="flex flex-col gap-1.5 sm:hidden">
        <span className="flex items-start justify-between gap-2">
          {titulo}
          <Etiqueta linha={l} filtro={filtro} />
        </span>
        <span className="flex flex-wrap gap-x-4 text-sm tabular-nums">
          {(
            [
              ['Focco 02', l.loja2],
              ['Malas', l.nasMalas],
              ['Vendeu 30d', l.vendeu30],
            ] as const
          ).map(([rotulo, n]) => (
            <span key={rotulo}>
              <span className="text-muted-foreground">{rotulo} </span>
              <span className={`font-semibold ${n < 0 ? 'text-destructive-strong' : ''}`}>
                {fmt(n)}
              </span>
            </span>
          ))}
        </span>
      </span>
    </button>
  );
}
