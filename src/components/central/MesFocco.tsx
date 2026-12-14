import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Info } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  useFoccoMesQuery,
  type MesFocco as Mes,
  type MotivoEstoque,
} from '@/hooks/useFoccoMesQuery';
import { fmt } from '@/lib/formatoEstoque';

/**
 * Entradas e saídas de óculos da Focco num mês (o faturamento mora em `FaturamentoFocco`).
 *
 * Pedido do Fábio (12/12/2026): "faturou tantas peças, porém saíram quantas", com tudo que
 * entra e sai, inclusive o que não tem nota. O kardex é mensal (o saldo de cada fim de mês é
 * refeito a partir do de hoje), por isso o filtro aqui é de mês e o do faturamento é de datas.
 */

const NOMES_LONGOS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];
// Maiúscula só na primeira letra: a classe `capitalize` escreveria "Novembro De 2026".
const longo = (mes: string) => {
  const nome = NOMES_LONGOS[Number(mes.slice(5, 7)) - 1];
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} de ${mes.slice(0, 4)}`;
};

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
          Entradas e saídas indisponíveis: ERP fora do ar agora.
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
      </section>
    );
  }

  return <EstoqueDoMes meses={meses} mes={mes} onMes={setEscolhido} />;
}

/** "Faturou tantas peças, porém saíram quantas": a diferença tem de ter nome. */
function PecasFaturadas({ mes }: { mes: Mes }) {
  const explicado = mes.pecas_sem_baixa;
  const resto = mes.pecas_faturadas - mes.pecas_saiu_venda - explicado;
  const bate = mes.pecas_faturadas === mes.pecas_saiu_venda;

  return (
    <div className="space-y-2 rounded-2xl border p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-sm text-muted-foreground">Óculos vendidos</span>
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

/** Saldo inicial + entrou − saiu = saldo final, com o motivo de cada movimento. */
function EstoqueDoMes({
  meses,
  mes,
  onMes,
}: {
  meses: Mes[];
  mes: Mes;
  onMes: (m: string) => void;
}) {
  const [explicar, setExplicar] = useState(false);
  const entrou = mes.entradas.reduce((s, m) => s + m.pecas, 0);
  const saiu = mes.saidas.reduce((s, m) => s + m.pecas, 0);
  const semNota = [...mes.entradas, ...mes.saidas].filter((m) => m.sem_nota);

  return (
    <section aria-labelledby="estoque-mes-focco" className="space-y-5 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <h2 id="estoque-mes-focco" className="text-lg font-semibold">
          Entradas e saídas
        </h2>
        <div className="flex items-center gap-1">
          <Select value={mes.mes} onValueChange={onMes}>
            <SelectTrigger aria-label="Mês" className="w-full font-normal sm:w-56">
              <span className="truncate">
                <span className="text-muted-foreground">Mês: </span>
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>
              {[...meses].reverse().map((m, i) => (
                <SelectItem key={m.mes} value={m.mes}>
                  {longo(m.mes)}
                  {i === 0 ? ' (até hoje)' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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

      <PecasFaturadas mes={mes} />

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
