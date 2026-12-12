import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { format, startOfYear, subDays } from 'date-fns';
import { AlertTriangle, ArrowLeft } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { Local } from '@/components/central/estoqueGrupoUi';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useFoccoExtratoQuery,
  type ExtratoFocco,
  type MovimentoFocco,
} from '@/hooks/useFoccoPecasQuery';
import { fmt } from '@/lib/formatoEstoque';
import { cores, resumirPeca, situacaoDaCor, type SituacaoCor } from '@/lib/pecasFocco';

/**
 * Uma referência da Focco: onde está, em que cor, e o extrato com o motivo de cada movimento
 * (pedido do Fábio, 2026-12-10: saldo inicial, entradas, saídas com motivo, saldo final).
 *
 * O extrato é de UMA loja por vez. Somadas, o saldo parado da Loja 01 cobriria o negativo
 * da 02 e a conta pareceria certa.
 */

const PERIODOS = [
  { valor: '30', rotulo: '30 dias' },
  { valor: '90', rotulo: '90 dias' },
  { valor: 'ano', rotulo: 'Este ano' },
] as const;
type Periodo = (typeof PERIODOS)[number]['valor'];

const LOJAS = [
  { valor: '2', rotulo: 'Loja 02' },
  { valor: '1', rotulo: 'Loja 01' },
] as const;
type Loja = (typeof LOJAS)[number]['valor'];

const inicioDo = (p: Periodo) => {
  const hoje = new Date();
  return format(p === 'ano' ? startOfYear(hoje) : subDays(hoje, Number(p) - 1), 'yyyy-MM-dd');
};

const SITUACAO: Record<SituacaoCor, [texto: string, classe: string]> = {
  falta: ['Falta', 'bg-destructive-subtle text-destructive-strong'],
  acabando: ['Acabando', 'bg-warning-subtle text-warning-strong'],
  negativo: ['Negativo', 'bg-warning-subtle text-warning-strong'],
  ok: ['Em dia', 'bg-success-subtle text-success-strong'],
  parada: ['Sem venda', 'bg-muted text-muted-foreground'],
};

const CABECALHO =
  'bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground';
const corDoSaldo = (n: number) => (n < 0 ? 'font-semibold text-destructive-strong' : '');

export default function PecaFocco() {
  const { codigo = '' } = useParams();
  const [periodo, setPeriodo] = useState<Periodo>('90');
  const [loja, setLoja] = useState<Loja>('2');
  const q = useFoccoExtratoQuery(codigo, inicioDo(periodo), Number(loja));
  // Saldo, cores e malas não mudam com o período nem com a loja: ficam na tela enquanto só
  // o extrato recarrega.
  const [ultima, setUltima] = useState<ExtratoFocco | null>(null);
  if (q.data && q.data !== ultima) setUltima(q.data);
  const peca = q.data ?? (ultima?.codigo === codigo ? ultima : null);

  return (
    <AppLayout>
      <div className="space-y-6">
        <div>
          <Button variant="ghost" size="sm" asChild className="-ml-2">
            <Link to="/central?empresa=focco">
              <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Visão geral
            </Link>
          </Button>
        </div>
        {peca ? (
          <>
            <Cabecalho peca={peca} atualizando={q.isFetching} />
            <section aria-labelledby="extrato" className="space-y-3 rounded-2xl border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <h2 id="extrato" className="text-lg font-semibold">
                  Extrato
                </h2>
                <div className="flex flex-wrap gap-2.5">
                  <Segmentado<Loja> nome="Loja" opcoes={LOJAS} valor={loja} onValor={setLoja} />
                  <Segmentado<Periodo>
                    nome="Período"
                    opcoes={PERIODOS}
                    valor={periodo}
                    onValor={setPeriodo}
                  />
                </div>
              </div>
              {q.data ? (
                <Extrato dados={q.data} />
              ) : q.isError ? (
                <Falha texto="Não foi possível carregar o extrato." onTentar={() => q.refetch()} />
              ) : (
                <Skeleton className="h-64 rounded-xl" />
              )}
            </section>
          </>
        ) : q.isError ? (
          <div className="rounded-2xl border bg-card p-5">
            <Falha texto="Não foi possível carregar a referência." onTentar={() => q.refetch()} />
          </div>
        ) : (
          <div className="space-y-4">
            <Skeleton className="h-10 w-64" />
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-96 rounded-2xl" />
          </div>
        )}
      </div>
    </AppLayout>
  );
}

function Falha({ texto, onTentar }: { texto: string; onTentar: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="flex items-center gap-2 text-sm text-destructive-strong">
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        {texto}
      </p>
      <Button variant="outline" onClick={onTentar}>
        Tentar de novo
      </Button>
    </div>
  );
}

function Cabecalho({ peca, atualizando }: { peca: ExtratoFocco; atualizando: boolean }) {
  const r = resumirPeca(peca);
  return (
    <>
      <PageHeader
        title={peca.codigo}
        description={[peca.marca, peca.descricao].filter(Boolean).join(' · ')}
        isFetching={atualizando}
      />
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Local rotulo="Loja 02" valor={r.loja2} apoio="vende e repõe as malas" />
        <Local rotulo="Loja 01" valor={r.loja1} apoio="fora da conta de falta" />
        <Local
          rotulo="Nas malas"
          valor={r.nasMalas}
          // Pode haver cliente entre elas: o Ciclone guarda mala e demonstração no mesmo saldo.
          apoio={`com ${peca.malas} ${peca.malas === 1 ? 'pessoa ou empresa' : 'pessoas ou empresas'}`}
        />
        <Local rotulo="Vendeu em 30 dias" valor={peca.vendeu30} apoio={cores(peca.cores.length)} />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-labelledby="cores" className="space-y-3 rounded-2xl border bg-card p-4">
          <h2 id="cores" className="text-lg font-semibold">
            Cores
          </h2>
          {peca.cores.length === 0 ? (
            <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
              Nenhuma cor com saldo ou venda.
            </p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border/80">
              <table className="w-full text-sm">
                <thead className={CABECALHO}>
                  <tr>
                    <th className="px-3 py-2.5 text-left">Cor</th>
                    <th className="px-2 py-2.5 text-right">Loja 02</th>
                    <th className="px-2 py-2.5 text-right">Malas</th>
                    <th className="px-2 py-2.5 text-right">30d</th>
                    <th className="px-3 py-2.5 text-right">Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {[...peca.cores]
                    .sort((a, b) => b[5] - a[5] || a[0].localeCompare(b[0]))
                    .map((c) => {
                      const [texto, classe] = SITUACAO[situacaoDaCor(c)];
                      return (
                        <tr key={`${c[0]} ${c[1]}`} className="border-t border-border/60">
                          <td className="px-3 py-2.5">
                            <span className="font-medium">{c[0]}</span>{' '}
                            <span className="text-xs text-muted-foreground">{c[1]}</span>
                          </td>
                          <td className={`px-2 py-2.5 text-right tabular-nums ${corDoSaldo(c[3])}`}>
                            {fmt(c[3])}
                          </td>
                          <td className={`px-2 py-2.5 text-right tabular-nums ${corDoSaldo(c[4])}`}>
                            {fmt(c[4])}
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{fmt(c[5])}</td>
                          <td className="px-3 py-2.5 text-right">
                            <span
                              className={`inline-block whitespace-nowrap rounded-lg px-2 py-0.5 text-xs font-semibold ${classe}`}
                            >
                              {texto}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section aria-labelledby="malas" className="space-y-3 rounded-2xl border bg-card p-4">
          <h2 id="malas" className="text-lg font-semibold">
            Com quem está
          </h2>
          {peca.por_mala.length === 0 ? (
            <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
              Com ninguém fora da loja.
            </p>
          ) : (
            <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/80 text-sm">
              {peca.por_mala.map((m) => (
                <li key={m.codigo} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <span className="min-w-0 truncate">{m.nome || `Código ${m.codigo}`}</span>
                  <span className={`font-semibold tabular-nums ${corDoSaldo(m.quantidade)}`}>
                    {fmt(m.quantidade)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

/** Um número com sinal; traço quando o movimento não mexeu naquele local. */
function Delta({ n, riscado }: { n: number; riscado: boolean }) {
  if (!n) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      className={`font-semibold tabular-nums ${riscado ? 'line-through' : n > 0 ? 'text-success-strong' : ''}`}
    >
      {n > 0 ? `+${fmt(n)}` : fmt(n).replace('-', '−')}
    </span>
  );
}

const dia = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

function detalhe(m: MovimentoFocco) {
  const quais = m.cores.map(([cor, q]) => (m.cores.length > 1 || q > 1 ? `${cor} (${fmt(q)})` : cor));
  return [
    m.nota && `Nota ${m.nota}`,
    quais.slice(0, 4).join(', ') + (quais.length > 4 ? ` e mais ${quais.length - 4}` : ''),
    m.de_terceiro !== 0 && `${fmt(Math.abs(m.de_terceiro))} de terceiros`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function Extrato({ dados }: { dados: ExtratoFocco }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border/80">
      <table className="w-full text-sm">
        <thead className={CABECALHO}>
          <tr>
            <th className="px-3 py-2.5 text-left">Data</th>
            <th className="px-3 py-2.5 text-left">Movimento</th>
            <th className="px-3 py-2.5 text-right">Depósito</th>
            <th className="px-3 py-2.5 text-right">Saldo</th>
            <th className="px-3 py-2.5 text-right">Malas</th>
          </tr>
        </thead>
        <tbody>
          <tr className="bg-muted/40">
            <td className="px-3 py-2.5">Hoje</td>
            <td className="px-3 py-2.5 font-semibold">Saldo final</td>
            <td />
            <td className={`px-3 py-2.5 text-right font-bold tabular-nums ${corDoSaldo(dados.deposito)}`}>
              {fmt(dados.deposito)}
            </td>
            <td className={`px-3 py-2.5 text-right font-bold tabular-nums ${corDoSaldo(dados.nas_malas)}`}>
              {fmt(dados.nas_malas)}
            </td>
          </tr>
          {dados.movimentos.map((m, i) => (
            <tr
              key={i}
              className={`border-t border-border/60 ${m.cancelada ? 'text-muted-foreground' : ''}`}
            >
              <td className="whitespace-nowrap px-3 py-2 align-top tabular-nums">{dia(m.quando)}</td>
              <td className="px-3 py-2">
                <span className={`font-medium ${m.cancelada ? 'line-through' : ''}`}>{m.motivo}</span>
                {m.pessoa && <span className="ml-1.5 text-xs">{m.pessoa}</span>}
                <span className="block text-xs text-muted-foreground">{detalhe(m)}</span>
              </td>
              <td className="px-3 py-2 text-right align-top">
                <Delta n={m.deposito} riscado={m.cancelada} />
              </td>
              <td className={`px-3 py-2 text-right align-top tabular-nums ${corDoSaldo(m.saldo_deposito)}`}>
                {fmt(m.saldo_deposito)}
              </td>
              <td className="px-3 py-2 text-right align-top">
                <Delta n={m.mala} riscado={m.cancelada} />
              </td>
            </tr>
          ))}
          <tr className="border-t border-border/60 bg-muted/40">
            <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{dia(dados.de)}</td>
            <td className="px-3 py-2.5 font-semibold">Saldo inicial</td>
            <td />
            <td className={`px-3 py-2.5 text-right tabular-nums ${corDoSaldo(dados.inicial_deposito)}`}>
              {fmt(dados.inicial_deposito)}
            </td>
            <td className={`px-3 py-2.5 text-right tabular-nums ${corDoSaldo(dados.inicial_mala)}`}>
              {fmt(dados.inicial_mala)}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
