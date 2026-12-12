import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Info } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  useFoccoMesQuery,
  type FormaFaturamento,
  type MesFocco as Mes,
  type MotivoEstoque,
} from '@/hooks/useFoccoMesQuery';
import { fmt } from '@/lib/formatoEstoque';

/**
 * O mês da Focco: quanto faturou, como faturou e o que entrou e saiu do estoque.
 *
 * Pedido do Fábio (12/12/2026): o valor faturado "e como foi faturado no Ciclone" nos meses
 * em que ele parou de preencher a planilha, e, no estoque, "faturou tantas peças, porém
 * saíram quantas", com tudo que entra e sai, inclusive o que não tem nota.
 *
 * A tabela por representante repete as colunas da planilha dele ("Resumo Gerencial"), e
 * bate com ela: outubro/2026 dá R$ 112.452,27 nos dois. Um mês para os dois quadros, para
 * o faturamento e o estoque falarem do mesmo período.
 */

const NOMES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const NOMES_LONGOS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];
const curto = (mes: string) => NOMES[Number(mes.slice(5, 7)) - 1];
// Maiúscula só na primeira letra: a classe `capitalize` escreveria "Novembro De 2026".
const longo = (mes: string) => {
  const nome = NOMES_LONGOS[Number(mes.slice(5, 7)) - 1];
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} de ${mes.slice(0, 4)}`;
};

const reais = (n: number) =>
  n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

// Ordem e nome de cada forma, do jeito que a Focco fala. O bloco 50% é a outra parte de uma
// nota fiscal: mesmo cliente, mesmas peças, e só a nota baixa o estoque.
const FORMAS: { forma: FormaFaturamento; rotulo: string }[] = [
  { forma: 'nota', rotulo: 'Nota fiscal' },
  { forma: 'bloco50', rotulo: 'Bloco junto da nota' },
  { forma: 'bloco', rotulo: 'Só bloco' },
  { forma: 'sem_financeiro', rotulo: 'Sem financeiro' },
];

export function MesFocco() {
  const consulta = useFoccoMesQuery();
  const meses = consulta.data?.meses;
  // O mês em curso está pela metade: abre no último mês fechado, que é o que se compara.
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const mes = useMemo(() => {
    if (!meses?.length) return null;
    return (
      meses.find((m) => m.mes === escolhido) ?? meses[Math.max(0, meses.length - 2)]
    );
  }, [meses, escolhido]);

  if (consulta.isError) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5">
        <p className="flex items-center gap-2 text-sm text-destructive-strong">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          Faturamento indisponível: ERP fora do ar agora.
        </p>
        <Button variant="outline" onClick={() => consulta.refetch()}>
          Tentar de novo
        </Button>
      </section>
    );
  }

  if (!meses || !mes) {
    return (
      <section className="space-y-3 rounded-2xl border bg-card p-5">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-28" />
        <Skeleton className="h-10 w-56" />
      </section>
    );
  }

  return (
    <>
      <Faturamento meses={meses} mes={mes} onMes={setEscolhido} />
      <EstoqueDoMes mes={mes} />
    </>
  );
}

function Faturamento({ meses, mes, onMes }: { meses: Mes[]; mes: Mes; onMes: (m: string) => void }) {
  const [explicar, setExplicar] = useState(false);
  const maior = Math.max(1, ...meses.map((m) => m.faturado));
  const emCurso = mes.mes === meses[meses.length - 1].mes;

  return (
    <section aria-labelledby="faturamento-focco" className="space-y-5 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id="faturamento-focco" className="text-lg font-semibold">
          Faturamento
        </h2>
        <p className="text-sm text-muted-foreground">Toque num mês para ver</p>
      </div>

      <div className="flex">
        {meses.map((m) => (
          <button
            key={m.mes}
            type="button"
            onClick={() => onMes(m.mes)}
            aria-pressed={m.mes === mes.mes}
            aria-label={`${longo(m.mes)}: ${reais(m.faturado)}`}
            className={`flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-lg pt-2 ${
              m.mes === mes.mes ? 'bg-muted/60' : ''
            }`}
          >
            <span className="flex h-24 w-full items-end justify-center border-b">
              <span
                className={`w-1/2 max-w-6 rounded-t ${m.mes === mes.mes ? 'bg-primary' : 'bg-info'}`}
                style={{ height: `${(m.faturado / maior) * 100}%` }}
              />
            </span>
            <span className="pb-1 text-xs text-muted-foreground">{curto(m.mes)}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
        <div>
          <p className="text-sm font-semibold text-muted-foreground">
            {longo(mes.mes)}
            {emCurso && <span className="font-normal"> · até hoje</span>}
          </p>
          <p className="text-4xl font-extrabold tabular-nums tracking-tight">{reais(mes.faturado)}</p>
        </div>
        <p className="flex items-center gap-1 text-sm text-muted-foreground">
          {mes.canceladas.notas > 0 && (
            <span>
              Canceladas <b className="tabular-nums text-foreground">{reais(mes.canceladas.valor)}</b>
            </span>
          )}
          <Button
            variant="ghost"
            size="iconSm"
            aria-label="O que entra no faturado"
            aria-expanded={explicar}
            onClick={() => setExplicar((v) => !v)}
          >
            <Info className="h-4 w-4" aria-hidden="true" />
          </Button>
        </p>
      </div>

      {explicar && (
        <div className="space-y-1.5 rounded-xl bg-muted p-4 text-sm text-muted-foreground">
          <p>
            Notas de venda do Ciclone que geram financeiro, sem as canceladas. É a mesma conta da
            planilha “Resumo Gerencial”: Core é a coleção CORE EYES, OB+PW é o resto.
          </p>
          <p>
            <b className="text-foreground">Bloco junto da nota</b> é a outra parte de uma nota fiscal
            (operação “bloco 50%”): mesmo cliente e mesmas peças. O valor soma; as peças contam uma vez.
          </p>
          <p>
            <b className="text-foreground">Sem financeiro</b> (operação 51027) fica fora do total,
            como na planilha. Assistência também fica fora
            {mes.assistencia.valor > 0 && (
              <>
                {' '}
                (<span className="tabular-nums">{reais(mes.assistencia.valor)}</span> neste mês)
              </>
            )}
            .
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {FORMAS.filter((f) => mes.formas[f.forma]).map(({ forma, rotulo }) => {
          const f = mes.formas[forma]!;
          return (
            <div key={forma} className="rounded-2xl border bg-card p-3.5">
              <p className="text-sm font-semibold text-muted-foreground">{rotulo}</p>
              <p className="text-2xl font-extrabold tabular-nums">{reais(f.valor)}</p>
              <p className="text-xs text-muted-foreground">
                {forma === 'sem_financeiro'
                  ? 'fora do total'
                  : `${fmt(f.notas)} ${f.notas === 1 ? 'documento' : 'documentos'}`}
              </p>
            </div>
          );
        })}
      </div>

      <PecasFaturadas mes={mes} />

      <Representantes mes={mes} />
    </section>
  );
}

/** "Faturou tantas peças, porém saíram quantas": a diferença tem de ter nome. */
function PecasFaturadas({ mes }: { mes: Mes }) {
  const explicado = mes.pecas_sem_baixa;
  const resto = mes.pecas_faturadas - mes.pecas_saiu_venda - explicado;
  const bate = mes.pecas_faturadas === mes.pecas_saiu_venda;

  return (
    <div className="space-y-2 rounded-2xl border p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-sm text-muted-foreground">Óculos</span>
        <span className="text-sm">
          Faturados <b className="text-lg tabular-nums">{fmt(mes.pecas_faturadas)}</b>
        </span>
        <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <span className="text-sm">
          Saíram do estoque <b className="text-lg tabular-nums">{fmt(mes.pecas_saiu_venda)}</b>
        </span>
        {bate && <Badge variant="success">Bate</Badge>}
      </div>
      {explicado > 0 && (
        <p className="text-sm text-warning-strong">
          <b className="tabular-nums">{fmt(explicado)}</b> faturados sem baixar o estoque (venda sem
          financeiro e estoque).
        </p>
      )}
      {resto !== 0 && (
        <p className="text-sm text-destructive-strong">
          <b className="tabular-nums">{fmt(Math.abs(resto))}</b>{' '}
          {resto > 0 ? 'faturados a mais' : 'saíram a mais'}, sem explicação nas notas.
        </p>
      )}
    </div>
  );
}

/** As colunas da planilha do Fábio, para ele não precisar mais preenchê-la. */
function Representantes({ mes }: { mes: Mes }) {
  const celular = useIsMobile();
  const v = mes.vendedores;
  if (v.length === 0) return null;
  const total = v.reduce(
    (s, x) => ({ total: s.total + x.total, core: s.core + x.core, pecas: s.pecas + x.pecas_core }),
    { total: 0, core: 0, pecas: 0 }
  );

  if (celular) {
    return (
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Por representante</h3>
        <ul className="space-y-1.5">
          {v.map((x) => (
            <li key={x.codigo} className="rounded-xl border p-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-sm font-semibold">{nomeCurto(x.nome)}</span>
                <span className="font-bold tabular-nums">{reais(x.total)}</span>
              </div>
              {x.core > 0 && (
                <p className="text-xs text-muted-foreground tabular-nums">
                  OB+PW {reais(x.total - x.core)} · Core {reais(x.core)} ({fmt(x.pecas_core)} peças)
                </p>
              )}
            </li>
          ))}
        </ul>
        <p className="flex justify-between px-3 text-sm font-semibold">
          <span>Equipe</span>
          <span className="tabular-nums">{reais(total.total)}</span>
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Por representante</h3>
      <div className="overflow-hidden rounded-xl border border-border/80">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left">Representante</th>
              <th className="px-3 py-2 text-right">OB+PW</th>
              <th className="px-3 py-2 text-right">Core</th>
              <th className="px-3 py-2 text-right">Peças Core</th>
              <th className="px-3 py-2 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {v.map((x) => (
              <tr key={x.codigo} className="border-t">
                <td className="px-3 py-3">{nomeCurto(x.nome)}</td>
                <td className="px-3 py-3 text-right tabular-nums">
                  {x.total - x.core >= 0.5 ? reais(x.total - x.core) : '—'}
                </td>
                <td className="px-3 py-3 text-right tabular-nums">{x.core ? reais(x.core) : '—'}</td>
                <td className="px-3 py-3 text-right tabular-nums">{x.pecas_core ? fmt(x.pecas_core) : '—'}</td>
                <td className="px-3 py-3 text-right font-semibold tabular-nums">{reais(x.total)}</td>
              </tr>
            ))}
            <tr className="border-t bg-muted/40 font-semibold">
              <td className="px-3 py-3">Equipe</td>
              <td className="px-3 py-3 text-right tabular-nums">{reais(total.total - total.core)}</td>
              <td className="px-3 py-3 text-right tabular-nums">{reais(total.core)}</td>
              <td className="px-3 py-3 text-right tabular-nums">{fmt(total.pecas)}</td>
              <td className="px-3 py-3 text-right tabular-nums">{reais(total.total)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

// "MICHEL DE AREA LEAO" viraria "Michel De": a partícula não conta como sobrenome.
const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/** "MISTERCLAUDIO SILVA PINHEIRO" → "Misterclaudio Silva". A razão social da Focco fica curta. */
function nomeCurto(nome: string) {
  const [primeiro, ...resto] = nome.toLowerCase().split(/\s+/).filter(Boolean);
  const sobrenome = resto.find((p) => !PARTICULAS.has(p));
  return [primeiro, sobrenome]
    .filter((p): p is string => Boolean(p))
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

/** Saldo inicial + entrou − saiu = saldo final, com o motivo de cada movimento. */
function EstoqueDoMes({ mes }: { mes: Mes }) {
  const [explicar, setExplicar] = useState(false);
  const entrou = mes.entradas.reduce((s, m) => s + m.pecas, 0);
  const saiu = mes.saidas.reduce((s, m) => s + m.pecas, 0);
  const semNota = [...mes.entradas, ...mes.saidas].filter((m) => m.sem_nota);

  return (
    <section aria-labelledby="estoque-mes-focco" className="space-y-5 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <h2 id="estoque-mes-focco" className="text-lg font-semibold">
          Entradas e saídas · {longo(mes.mes)}
        </h2>
        <Button
          variant="ghost"
          size="iconSm"
          aria-label="Como as entradas e saídas são contadas"
          aria-expanded={explicar}
          onClick={() => setExplicar((v) => !v)}
        >
          <Info className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      {explicar && (
        <div className="space-y-1.5 rounded-xl bg-muted p-4 text-sm text-muted-foreground">
          <p>
            Óculos das duas lojas e das malas, pelo kardex do Ciclone: todo movimento entra, com nota
            ou sem. O saldo de cada fim de mês é refeito a partir do saldo de hoje.
          </p>
          <p>
            Remessa e retorno da mala só mudam a peça de lugar e ficam fora de entrou e saiu.
            {mes.notas_canceladas_estoque > 0 && (
              <>
                {' '}
                <span className="tabular-nums">{fmt(mes.notas_canceladas_estoque)}</span> notas
                canceladas ficam fora.
              </>
            )}
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Numero rotulo="Começou com" valor={fmt(mes.saldo_inicial)} />
        <Numero rotulo="Entrou" valor={`+${fmt(entrou)}`} tom="text-success-strong" />
        <Numero rotulo="Saiu" valor={`−${fmt(saiu)}`} tom="text-info-strong" />
        <Numero rotulo="Terminou com" valor={fmt(mes.saldo_final)} />
      </div>

      {semNota.length > 0 && (
        <p className="flex items-start gap-2 rounded-xl bg-warning-subtle p-3 text-sm text-warning-strong">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Sem nota fiscal:{' '}
            {semNota.map((m, i) => (
              <span key={m.motivo}>
                {i > 0 && ' · '}
                {m.motivo.toLowerCase()} <b className="tabular-nums">{fmt(m.pecas)}</b>
              </span>
            ))}
          </span>
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Motivos titulo="Entrou" motivos={mes.entradas} />
        <Motivos titulo="Saiu" motivos={mes.saidas} />
      </div>

      {(mes.remessa > 0 || mes.retorno > 0) && (
        <p className="border-t pt-4 text-sm text-muted-foreground">
          Mudou de lugar: <b className="tabular-nums text-foreground">{fmt(mes.remessa)}</b> foram para
          as malas · <b className="tabular-nums text-foreground">{fmt(mes.retorno)}</b> voltaram delas
        </p>
      )}
    </section>
  );
}

function Numero({ rotulo, valor, tom = '' }: { rotulo: string; valor: string; tom?: string }) {
  return (
    <div className="rounded-2xl border bg-card p-3.5">
      <p className="text-sm font-semibold text-muted-foreground">{rotulo}</p>
      <p className={`text-2xl font-extrabold tabular-nums ${tom}`}>{valor}</p>
    </div>
  );
}

function Motivos({ titulo, motivos }: { titulo: string; motivos: MotivoEstoque[] }) {
  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-semibold">{titulo}</h3>
      {motivos.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nada neste mês.</p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {motivos.map((m) => (
            <li key={m.motivo} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
              <span className="flex items-center gap-2">
                {m.motivo}
                {m.sem_nota && <Badge variant="warning">sem nota</Badge>}
              </span>
              <b className="tabular-nums">{fmt(m.pecas)}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
