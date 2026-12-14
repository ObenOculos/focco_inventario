import { Fragment, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { LugarFocco, MarcaMesFocco, MotivoEstoque } from '@/hooks/useFoccoMesQuery';
import { useIsMobile } from '@/hooks/use-mobile';
import { fmt } from '@/lib/formatoEstoque';

/**
 * Saldo inicial + entrou − saiu = saldo final, uma linha por marca, com o total embaixo.
 * Clicar numa linha abre, ali mesmo, onde as peças estão e o motivo de cada entrada e saída.
 *
 * Tabela e não cartões: o Fábio lê melhor assim (14/12/2026), e os PDFs que ele manda já vêm
 * nesse formato. O detalhe expande na linha porque ele não quer sair da tela para vê-lo.
 */

const LUGARES: { lugar: LugarFocco; rotulo: string }[] = [
  { lugar: 'focco02', rotulo: 'Focco 02' },
  { lugar: 'focco01', rotulo: 'Focco 01' },
  { lugar: 'malas', rotulo: 'Malas' },
];

const somaDe = (r: Partial<Record<LugarFocco, number>>) =>
  Object.values(r).reduce((t, v) => t + (v ?? 0), 0);
const pecas = (l: MotivoEstoque[]) => l.reduce((t, m) => t + m.pecas, 0);

/** O total como se fosse mais uma marca: assim a linha de total abre do mesmo jeito. */
function totalDe(marcas: MarcaMesFocco[]): MarcaMesFocco {
  const lugar = (k: 'inicio' | 'fim') =>
    Object.fromEntries(
      LUGARES.map(({ lugar: l }) => [l, marcas.reduce((t, m) => t + (m[k][l] ?? 0), 0)])
    );
  const juntar = (k: 'entradas' | 'saidas') => {
    const por = new Map<string, MotivoEstoque>();
    for (const m of marcas.flatMap((x) => x[k])) {
      const a = por.get(m.motivo);
      por.set(m.motivo, a ? { ...a, pecas: a.pecas + m.pecas } : { ...m });
    }
    return [...por.values()].sort((a, b) => b.pecas - a.pecas);
  };
  return {
    marca: 'Total',
    inicio: lugar('inicio'),
    fim: lugar('fim'),
    entradas: juntar('entradas'),
    saidas: juntar('saidas'),
  };
}

const negativo = (n: number) => (n < 0 ? 'text-destructive-strong' : '');

export function MovimentoPorMarca({ marcas }: { marcas: MarcaMesFocco[] }) {
  const [aberta, setAberta] = useState<string | null>(null);
  const isMobile = useIsMobile();
  // A maior primeiro: é a que pesa na conta.
  const linhas = [...marcas].sort((a, b) => somaDe(b.fim) - somaDe(a.fim));
  const total = totalDe(marcas);
  const alternar = (m: string) => setAberta((a) => (a === m ? null : m));

  if (isMobile) {
    return (
      <ul className="space-y-2">
        {[...linhas, total].map((m) => (
          <li key={m.marca} className="rounded-xl border">
            <button
              type="button"
              aria-expanded={aberta === m.marca}
              onClick={() => alternar(m.marca)}
              className={`flex w-full flex-col gap-2 p-3 text-left ${m.marca === 'Total' ? 'bg-muted/40' : ''}`}
            >
              <span className="flex items-center justify-between font-semibold">
                {m.marca}
                <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              </span>
              <span className="grid grid-cols-4 gap-2 text-xs text-muted-foreground">
                {(
                  [
                    ['Começou', somaDe(m.inicio), ''],
                    ['Entrou', pecas(m.entradas), '+'],
                    ['Saiu', pecas(m.saidas), '−'],
                    ['Terminou', somaDe(m.fim), ''],
                  ] as const
                ).map(([r, n, sinal]) => (
                  <span key={r}>
                    {r}
                    <b className={`block text-base tabular-nums text-foreground ${negativo(n)}`}>
                      {n ? sinal : ''}
                      {fmt(n)}
                    </b>
                  </span>
                ))}
              </span>
            </button>
            {aberta === m.marca && (
              <div className="border-t p-3">
                <Detalhe marca={m} />
              </div>
            )}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border/80">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="px-4 py-3 text-left">Marca</th>
            <th className="px-4 py-3 text-right">Começou</th>
            <th className="px-4 py-3 text-right">Entrou</th>
            <th className="px-4 py-3 text-right">Saiu</th>
            <th className="px-4 py-3 text-right">Terminou</th>
          </tr>
        </thead>
        <tbody>
          {[...linhas, total].map((m) => {
            const eTotal = m.marca === 'Total';
            const aberto = aberta === m.marca;
            const entrou = pecas(m.entradas);
            const saiu = pecas(m.saidas);
            return (
              <Fragment key={m.marca}>
                <tr
                  onClick={() => alternar(m.marca)}
                  className={`cursor-pointer border-t border-border/60 ${
                    eTotal ? 'bg-muted/40 font-semibold' : 'hover:bg-muted/30'
                  } ${aberto ? 'bg-primary/5' : ''}`}
                >
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      aria-expanded={aberto}
                      className="flex items-center gap-1.5 font-semibold"
                    >
                      {aberto ? (
                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ChevronRight
                          className="h-4 w-4 text-muted-foreground"
                          aria-hidden="true"
                        />
                      )}
                      {m.marca}
                    </button>
                  </td>
                  <td className={`px-4 py-3 text-right tabular-nums ${negativo(somaDe(m.inicio))}`}>
                    {fmt(somaDe(m.inicio))}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-success-strong">
                    {entrou ? `+${fmt(entrou)}` : '—'}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-info-strong">
                    {saiu ? `−${fmt(saiu)}` : '—'}
                  </td>
                  <td
                    className={`px-4 py-3 text-right text-base font-bold tabular-nums ${negativo(somaDe(m.fim))}`}
                  >
                    {fmt(somaDe(m.fim))}
                  </td>
                </tr>
                {aberto && (
                  <tr className="border-t border-border/60 bg-muted/20">
                    <td colSpan={5} className="px-4 py-4">
                      <Detalhe marca={m} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Onde estão (por lugar, começo e fim) e por que entrou e saiu — duas tabelas pequenas. */
function Detalhe({ marca: m }: { marca: MarcaMesFocco }) {
  const titulo = m.marca === 'Total' ? 'as peças' : `as peças da ${m.marca}`;
  const motivos = [
    ...m.entradas.map((x) => ({ ...x, entrou: true })),
    ...m.saidas.map((x) => ({ ...x, entrou: false })),
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-2">
        <h4 className="text-sm font-semibold">Onde estão {titulo}</h4>
        <table className="w-full overflow-hidden rounded-xl border bg-card text-sm">
          <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left">Lugar</th>
              <th className="px-3 py-2 text-right">Começou</th>
              <th className="px-3 py-2 text-right">Terminou</th>
            </tr>
          </thead>
          <tbody>
            {LUGARES.map(({ lugar, rotulo }) => {
              const ini = m.inicio[lugar] ?? 0;
              const fim = m.fim[lugar] ?? 0;
              return (
                <tr key={lugar} className="border-t border-border/60">
                  <td className="px-3 py-2">{rotulo}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${negativo(ini)}`}>
                    {fmt(ini)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-semibold tabular-nums ${negativo(fim)}`}
                  >
                    {fmt(fim)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="space-y-2">
        <h4 className="text-sm font-semibold">Por que entrou e saiu</h4>
        {motivos.length === 0 ? (
          <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">
            Nada entrou nem saiu no período.
          </p>
        ) : (
          <table className="w-full overflow-hidden rounded-xl border bg-card text-sm">
            <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left">Motivo</th>
                <th className="px-3 py-2 text-right">Entrou</th>
                <th className="px-3 py-2 text-right">Saiu</th>
              </tr>
            </thead>
            <tbody>
              {motivos.map((x) => (
                <tr key={`${x.entrou}-${x.motivo}`} className="border-t border-border/60">
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap items-center gap-2">
                      {x.motivo}
                      {x.sem_nota && <Badge variant="warning">sem nota</Badge>}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-success-strong">
                    {x.entrou ? `+${fmt(x.pecas)}` : ''}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-info-strong">
                    {x.entrou ? '' : `−${fmt(x.pecas)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
