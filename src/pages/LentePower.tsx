import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { ExtratoDoGrau } from '@/components/central/ExtratoDoGrau';
import { Local } from '@/components/central/estoqueGrupoUi';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { usePowerEstoqueQuery, type GrauPower, type LinhaLente } from '@/hooks/usePowerEstoqueQuery';
import { fmt } from '@/lib/formatoEstoque';
import {
  chaveDaCelula,
  detalheDaLinha,
  dioptria,
  ehEsferico,
  listarReposicao,
  montarGrades,
  nomeDoGrau,
  pares,
  situacaoDoGrau,
  type Grade,
  type SituacaoGrau,
} from '@/lib/lentesPower';

/**
 * Uma linha de lente da Power: a grade de graus e o que repor.
 *
 * Pedido do Fábio (2026-12-10): "quero ver a grade de graus para identificar quais estão
 * zerados ou acabando, mesmo quando o saldo total da linha parece bom". Vermelho é só para
 * grau que VENDE e não tem: a maioria dos graus sem saldo nunca girou, e pintar todos
 * esconderia os que importam.
 */

const COR: Record<SituacaoGrau, string> = {
  falta: 'border-destructive/40 bg-destructive-subtle font-bold text-destructive-strong',
  acabando: 'border-warning/40 bg-warning-subtle font-bold text-warning-strong',
  ok: 'border-success/40 bg-success-subtle font-semibold text-success-strong',
  negativo: 'border-border bg-card font-semibold text-destructive-strong',
  parado: 'border-transparent bg-muted/60 text-foreground',
  vazio: 'border-transparent bg-transparent text-muted-foreground',
};

/** Situação, número de exemplo e nome. O número ajuda quem não distingue as cores. */
const LEGENDA: [SituacaoGrau, string, string][] = [
  ['falta', '0', 'Vende e não tem'],
  ['acabando', '1', 'Acabando'],
  ['ok', '9', 'Vende e tem'],
  ['parado', '9', 'Sem venda em 30 dias'],
  ['negativo', '-2', 'Negativo'],
];

export default function LentePower() {
  const { codigo } = useParams();
  const q = usePowerEstoqueQuery();
  const linha = q.data?.venda.lentes.find((l) => l.codigo === codigo);

  return (
    <AppLayout>
      <div className="space-y-6">
        <div>
          <Button variant="ghost" size="sm" asChild className="-ml-2">
            <Link to="/central?empresa=power">
              <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Visão geral
            </Link>
          </Button>
        </div>
        {linha ? (
          <Detalhe linha={linha} atualizando={q.isFetching} />
        ) : q.isPending ? (
          <div className="space-y-4">
            <Skeleton className="h-10 w-64" />
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-96 rounded-2xl" />
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5">
            <p className="text-sm text-muted-foreground">
              {q.isError ? 'Não foi possível carregar o estoque da Power.' : 'Linha não encontrada.'}
            </p>
            {q.isError && (
              <Button variant="outline" onClick={() => q.refetch()}>
                Tentar de novo
              </Button>
            )}
          </div>
        )}
      </div>
    </AppLayout>
  );
}

function Detalhe({ linha, atualizando }: { linha: LinhaLente; atualizando: boolean }) {
  const [aberto, setAberto] = useState<GrauPower | null>(null);
  const grades = useMemo(() => montarGrades(linha), [linha]);
  const aRepor = useMemo(() => listarReposicao(linha), [linha]);

  return (
    <>
      <PageHeader title={linha.nome} description={detalheDaLinha(linha)} isFetching={atualizando} />

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Local rotulo="Em estoque" valor={linha.unidades} apoio="lentes" />
        <Local
          rotulo="Vendeu em 30 dias"
          valor={linha.vendeu30}
          apoio={`${fmt(linha.vendeu_ano)} no ano`}
        />
        <Local rotulo="Vendem, sem estoque" valor={linha.zerados} apoio="graus" />
        <Local rotulo="A repor" valor={linha.repor / 2} apoio="pares" />
      </div>

      <section aria-labelledby="grade" className="space-y-4 rounded-2xl border bg-card p-4">
        <div className="space-y-2">
          <h2 id="grade" className="text-lg font-semibold">
            Grade de graus
          </h2>
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
            {LEGENDA.map(([situacao, exemplo, rotulo]) => (
              <li key={situacao} className="flex items-center gap-1.5">
                <span
                  className={`inline-flex h-5 w-6 items-center justify-center rounded-md border text-2xs ${COR[situacao]}`}
                  aria-hidden="true"
                >
                  {exemplo}
                </span>
                {rotulo}
              </li>
            ))}
          </ul>
        </div>
        {grades.length === 0 ? (
          <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
            Nenhum grau com saldo ou venda este ano.
          </p>
        ) : (
          <div className={grades.length > 1 ? 'grid gap-5 xl:grid-cols-2' : ''}>
            {grades.map((g) => (
              <GradeDeGraus key={g.titulo} linha={linha} grade={g} onAbrir={setAberto} />
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="repor" className="space-y-3 rounded-2xl border bg-card p-4">
        <h2 id="repor" className="text-lg font-semibold">
          O que repor
        </h2>
        {aRepor.length === 0 ? (
          <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
            Nada a repor nesta linha.
          </p>
        ) : (
          <div className="overflow-hidden rounded-xl border border-border/80">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-3 py-3 text-left sm:px-4">Grau</th>
                  <th className="px-3 py-3 text-right sm:px-4">Saldo</th>
                  <th className="px-3 py-3 text-right sm:px-4">Vendeu 30d</th>
                  <th className="px-3 py-3 text-right sm:px-4">Repor</th>
                </tr>
              </thead>
              <tbody>
                {aRepor.map((item) => (
                  <tr key={item.chave} className="border-t border-border/60">
                    <td className="px-3 py-3 font-medium sm:px-4">{item.nome}</td>
                    <td className="px-1 py-1 text-right sm:px-2">
                      {item.graus.map((g) => (
                        <button
                          key={g[0]}
                          type="button"
                          onClick={() => setAberto(g)}
                          aria-label={`${nomeDoGrau(linha, g)}: saldo ${g[4]}. Ver extrato`}
                          className={`min-h-11 min-w-11 rounded-lg px-2 tabular-nums hover:bg-accent/60 ${
                            g[4] < 0 ? 'text-destructive-strong' : ''
                          }`}
                        >
                          {g[3] && <span className="mr-1 text-xs text-muted-foreground">{g[3]}</span>}
                          {fmt(g[4])}
                        </button>
                      ))}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums sm:px-4">{fmt(item.vendeu30)}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right font-bold tabular-nums sm:px-4">
                      {pares(item.pares)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ExtratoDoGrau linha={linha} grau={aberto} onFechar={() => setAberto(null)} />
    </>
  );
}

/**
 * Aqui a rolagem horizontal fica, mesmo no celular: a grade é uma matriz que se lê cruzando
 * linha e coluna, e virar cartões destruiria a leitura. A primeira coluna e o cabeçalho
 * ficam presos para o grau não sumir ao rolar.
 */
function GradeDeGraus({
  linha,
  grade,
  onAbrir,
}: {
  linha: LinhaLente;
  grade: Grade;
  onAbrir: (g: GrauPower) => void;
}) {
  const esferico = ehEsferico(linha);
  const caixa = useRef<HTMLDivElement>(null);
  const meio = useRef<HTMLTableRowElement>(null);
  // A grade esférica começa em +6,00 ou mais, mas o que mais gira fica perto do zero: abre
  // já ali. Só mexe na caixa da grade; `scrollIntoView` rolaria a página junto.
  useEffect(() => {
    if (caixa.current && meio.current) {
      caixa.current.scrollTop = meio.current.offsetTop - caixa.current.clientHeight / 2;
    }
  }, [grade]);
  const linhaDoMeio = esferico ? grade.linhas.find((a) => a <= 0) : undefined;
  return (
    <div className="min-w-0 space-y-2">
      {grade.titulo && <h3 className="text-sm font-semibold">{grade.titulo}</h3>}
      <div
        ref={caixa}
        className="relative max-h-[70vh] overflow-auto rounded-xl border border-border/80"
      >
        <table className="border-separate border-spacing-0.5 text-xs tabular-nums">
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-20 whitespace-nowrap bg-card px-2 py-2 text-left font-semibold text-muted-foreground">
                {linha.bloco ? 'Base' : esferico ? 'Esf / Cil' : 'Base / Ad'}
              </th>
              {grade.colunas.map((c) => (
                <th
                  key={c}
                  scope="col"
                  className="sticky top-0 z-10 min-w-11 bg-card px-1 py-2 text-center font-semibold text-muted-foreground"
                >
                  {linha.bloco ? 'Saldo' : dioptria(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grade.linhas.map((a) => (
              <tr key={a} ref={a === linhaDoMeio ? meio : undefined}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 bg-card px-2 text-right font-semibold text-muted-foreground"
                >
                  {dioptria(a, esferico)}
                </th>
                {grade.colunas.map((b) => {
                  const g = grade.celula.get(chaveDaCelula(a, b));
                  if (!g) return <td key={b} />;
                  const texto = `${nomeDoGrau(linha, g)}: saldo ${g[4]}, vendeu ${g[5]} em 30 dias`;
                  return (
                    <td key={b} className="p-0">
                      <button
                        type="button"
                        onClick={() => onAbrir(g)}
                        title={texto}
                        aria-label={texto}
                        className={`flex h-9 w-full min-w-11 items-center justify-center rounded-md border hover:ring-2 hover:ring-ring ${
                          COR[situacaoDoGrau(g)]
                        }`}
                      >
                        {fmt(g[4])}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
