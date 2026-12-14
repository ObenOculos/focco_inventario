import { useState } from 'react';
import { AlertTriangle, FileSpreadsheet, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { usePowerEstoqueQuery, type EstoquePower as Dados } from '@/hooks/usePowerEstoqueQuery';
import { fmt, fmtReais } from '@/lib/formatoEstoque';
import { LinhasPower } from './LinhasPower';
import { MesesPower } from './MesesPower';
import { Local } from './estoqueGrupoUi';

/**
 * A Visão geral da Power, lida das planilhas do Microbit: estoque, o que precisa de
 * reposição, as linhas de lente e o comprado × vendido do ano.
 *
 * A Power não tem representante nem mala: é a empresa que compra e envia aos clientes.
 *
 * Os problemas ficam À VISTA, por pedido do Erick ("não é para esconder, só quero entender
 * o que está acontecendo"): negativos têm quadro próprio, lentes sem custo estão no ⓘ do
 * valor, e mês sem compra aparece como coluna vazia. O total conta só saldo positivo:
 * somar os negativos esconderia o problema dentro de um número menor e plausível.
 */

const dataHora = (iso: string | null) => {
  if (!iso) return null;
  const [d, h] = iso.split('T');
  const [, m, dia] = d.split('-');
  return h ? `${dia}/${m} ${h.slice(0, 5)}` : `${dia}/${m}`;
};

/** Planilha mais velha que isto já não diz o que há na prateleira. */
const DIAS_PLANILHA_VELHA = 3;

export function EstoquePower() {
  const q = usePowerEstoqueQuery();

  if (q.isPending) {
    return (
      <div className="space-y-3 rounded-2xl border bg-card p-5">
        <Skeleton className="h-10 w-48" />
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  if (q.isError) {
    if (q.error.status === 404) {
      return (
        <div className="flex items-center gap-3 rounded-2xl border bg-card p-5 text-sm text-muted-foreground">
          <FileSpreadsheet className="h-5 w-5 shrink-0" aria-hidden="true" />
          Ainda não há planilha de estoque do Microbit.
        </div>
      );
    }
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5">
        <p className="flex items-center gap-2 text-sm text-destructive-strong">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          {q.error.indisponivel ? 'Computador do escritório fora do ar.' : q.error.message}
        </p>
        <Button variant="outline" onClick={() => q.refetch()}>
          Tentar de novo
        </Button>
      </div>
    );
  }

  return (
    <>
      <Saldo dados={q.data} />
      <LinhasPower venda={q.data.venda} />
      <MesesPower meses={q.data.meses} />
    </>
  );
}

function Saldo({ dados: p }: { dados: Dados }) {
  const [explicar, setExplicar] = useState(false);
  const pctComCusto =
    p.unidades > 0 ? Math.round(((p.unidades - p.unidades_sem_custo) / p.unidades) * 100) : 0;
  const idade = p.gerado_em
    ? Math.floor((Date.now() - new Date(p.gerado_em).getTime()) / 86_400_000)
    : null;
  const velha = idade !== null && idade > DIAS_PLANILHA_VELHA;

  return (
    <section aria-labelledby="estoque-power" className="space-y-4 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="estoque-power" className="text-lg font-semibold">
          Estoque da Power
        </h2>
        {p.gerado_em && (
          <span
            className={`text-xs ${velha ? 'font-semibold text-warning-strong' : 'text-muted-foreground'}`}
          >
            Microbit · {dataHora(p.gerado_em)}
            {velha && ` · há ${idade} dias`}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <p className="text-4xl font-extrabold tabular-nums tracking-tight">
          {fmt(p.unidades)}
          <span className="ml-2 text-base font-normal text-muted-foreground">lentes</span>
        </p>
        <p className="flex items-center gap-1 text-sm text-muted-foreground">
          A custo{' '}
          <span className="font-semibold text-foreground tabular-nums">{fmtReais(p.custo)}</span>
          <Button
            variant="ghost"
            size="iconSm"
            aria-label="Como o custo é calculado"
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
            Custo pela média do que foi pago em cada produto nas entradas do Microbit. Cobre{' '}
            <b className="text-foreground tabular-nums">{pctComCusto}%</b> das lentes;{' '}
            <b className="text-foreground tabular-nums">{fmt(p.unidades_sem_custo)}</b> não têm
            entrada registrada e ficam fora do valor.
          </p>
          <p>
            Graus negativos não entram no total: o Microbit registrou mais saída do que entrada.
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {p.grupos.map((g, i) => (
          <Local
            key={g.grupo}
            // Mesma regra da Focco: três cartões no celular, o terceiro ocupa a linha.
            className={i === 2 ? 'col-span-2 sm:col-span-1' : ''}
            rotulo={g.grupo}
            valor={g.unidades}
            apoio={fmtReais(g.custo)}
          />
        ))}
      </div>
    </section>
  );
}
