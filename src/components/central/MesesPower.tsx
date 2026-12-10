import { useState } from 'react';
import type { MesPower } from '@/hooks/usePowerEstoqueQuery';
import { fmt } from '@/lib/formatoEstoque';

/**
 * Lentes compradas × vendidas, mês a mês.
 *
 * O mês em foco (passar o mouse, tocar ou navegar pelo teclado) escreve os números na
 * linha de cima em vez de num balão: no celular não existe passar o mouse, e o balão
 * cobriria as colunas vizinhas, que são justamente a comparação.
 */

const NOMES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const nome = (mes: string) => NOMES[Number(mes.slice(5)) - 1];
const valor = (n: number | null) => (n === null ? '—' : fmt(n));

export function MesesPower({ meses }: { meses: MesPower[] }) {
  const [foco, setFoco] = useState<string | null>(null);
  if (meses.length === 0) return null;

  const atual = meses.find((m) => m.mes === foco) ?? meses[meses.length - 1];
  const maior = Math.max(1, ...meses.flatMap((m) => [m.compradas ?? 0, m.vendidas ?? 0]));
  const altura = (n: number | null) => `${((n ?? 0) / maior) * 100}%`;

  return (
    <section aria-labelledby="meses-power" className="space-y-4 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id="meses-power" className="text-lg font-semibold">
          Compradas e vendidas
        </h2>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span className="w-8 font-semibold">{nome(atual.mes)}</span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-info" aria-hidden="true" />
            Compradas <b className="tabular-nums">{valor(atual.compradas)}</b>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-primary" aria-hidden="true" />
            Vendidas <b className="tabular-nums">{valor(atual.vendidas)}</b>
          </span>
        </p>
      </div>

      <div className="flex" onMouseLeave={() => setFoco(null)}>
        {meses.map((m) => (
          <button
            key={m.mes}
            type="button"
            onMouseEnter={() => setFoco(m.mes)}
            onFocus={() => setFoco(m.mes)}
            onClick={() => setFoco(m.mes)}
            aria-label={`${nome(m.mes)}: ${valor(m.compradas)} compradas, ${valor(m.vendidas)} vendidas`}
            className={`flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-lg pt-2 ${
              m.mes === atual.mes ? 'bg-muted/60' : ''
            }`}
          >
            <span className="flex h-36 w-full items-end justify-center gap-0.5 border-b">
              <span
                className="w-1/3 max-w-5 rounded-t bg-info"
                style={{ height: altura(m.compradas) }}
              />
              <span
                className="w-1/3 max-w-5 rounded-t bg-primary"
                style={{ height: altura(m.vendidas) }}
              />
            </span>
            <span className="pb-1 text-xs text-muted-foreground">{nome(m.mes)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
