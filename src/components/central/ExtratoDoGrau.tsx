import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import {
  usePowerExtratoQuery,
  type GrauPower,
  type LinhaLente,
} from '@/hooks/usePowerEstoqueQuery';
import { fmt } from '@/lib/formatoEstoque';
import { nomeDoGrau, paresDoGrau } from '@/lib/lentesPower';

/** Os números de um grau e o extrato dele: o que entrou, o que saiu, por quê e o saldo. */

const dia = (iso: string) => iso.split('-').reverse().join('/');
const comSinal = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n).replace('-', '−'));
const corDoSaldo = (n: number) => (n < 0 ? 'font-semibold text-destructive-strong' : '');

export function ExtratoDoGrau({
  linha,
  grau,
  onFechar,
}: {
  linha: LinhaLente;
  grau: GrauPower | null;
  onFechar: () => void;
}) {
  const q = usePowerExtratoQuery(grau?.[0] ?? null);
  return (
    <Dialog open={grau !== null} onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        {grau && (
          <>
            <DialogHeader>
              <DialogTitle>{nomeDoGrau(linha, grau)}</DialogTitle>
              <DialogDescription>{linha.nome}</DialogDescription>
            </DialogHeader>

            <dl className="grid grid-cols-4 gap-2 text-center">
              {(
                [
                  ['Saldo', grau[4]],
                  ['Vendeu 30d', grau[5]],
                  ['No ano', grau[6]],
                  ['Repor (pares)', paresDoGrau(grau)],
                ] as const
              ).map(([rotulo, n]) => (
                <div key={rotulo} className="rounded-xl border px-1 py-2.5">
                  <dt className="text-xs text-muted-foreground">{rotulo}</dt>
                  <dd className="text-xl font-bold tabular-nums">{fmt(n)}</dd>
                </div>
              ))}
            </dl>

            {q.isError ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-sm text-destructive-strong">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  Não foi possível carregar o extrato.
                </p>
                <Button variant="outline" onClick={() => q.refetch()}>
                  Tentar de novo
                </Button>
              </div>
            ) : !q.data ? (
              <div className="space-y-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-9" />
                ))}
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-border/80">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2.5 text-left">Data</th>
                      <th className="px-3 py-2.5 text-left">Movimento</th>
                      <th className="px-3 py-2.5 text-right">Qtd.</th>
                      <th className="px-3 py-2.5 text-right">Saldo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.movimentos.map((m) => (
                      <tr key={m.registro} className="border-t border-border/60">
                        <td className="px-3 py-2 tabular-nums">{dia(m.data)}</td>
                        <td className="px-3 py-2">
                          {m.movimento}
                          <span className="block text-xs text-muted-foreground">{m.documento}</span>
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-semibold tabular-nums ${
                            m.quantidade > 0 ? 'text-success-strong' : ''
                          }`}
                        >
                          {comSinal(m.quantidade)}
                        </td>
                        <td className={`px-3 py-2 text-right tabular-nums ${corDoSaldo(m.saldo)}`}>
                          {fmt(m.saldo)}
                        </td>
                      </tr>
                    ))}
                    <tr className="border-t border-border/60 bg-muted/40">
                      <td className="px-3 py-2 tabular-nums">
                        {q.data.desde ? dia(`${q.data.desde}-01`) : '—'}
                      </td>
                      <td className="px-3 py-2">Saldo inicial</td>
                      <td />
                      <td
                        className={`px-3 py-2 text-right tabular-nums ${corDoSaldo(q.data.saldo_inicial)}`}
                      >
                        {fmt(q.data.saldo_inicial)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
