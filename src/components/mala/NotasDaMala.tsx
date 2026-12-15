import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { NotaDoMovimento } from '@/hooks/useConsultaErpQuery';
import { diaDaNota, juntarPorNota, ROTULO_TIPO } from '@/lib/notasMala';

/**
 * As notas por trás da conferência, com o número para achar no Ciclone. Clicar numa nota
 * mostra as peças dela na aba Peças. Mora numa aba da conferência, sem moldura própria.
 *
 * O número se repete entre as lojas 1 e 2, então a loja vai sempre junto.
 */

const RESUMIDAS = 8;
const fmt = (n: number) => n.toLocaleString('pt-BR');

const VARIANTE = { remessa: 'secondary', venda: 'info', retorno: 'warning' } as const;

export function NotasDaMala({
  itens,
  notaAberta,
  onNota,
}: {
  itens: readonly NotaDoMovimento[];
  /** O que está na busca: marca a nota escolhida. */
  notaAberta: string;
  onNota: (numero: string) => void;
}) {
  const [todas, setTodas] = useState(false);
  const notas = useMemo(() => juntarPorNota(itens), [itens]);
  if (notas.length === 0) {
    return (
      <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
        Nenhuma nota no período.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <ul className="grid gap-2 md:grid-cols-2">
        {(todas ? notas : notas.slice(0, RESUMIDAS)).map((n) => (
          <li key={n.key}>
            <button
              type="button"
              aria-pressed={notaAberta === n.nota}
              onClick={() => onNota(n.nota)}
              className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors hover:border-primary/40 hover:bg-accent/60 ${
                notaAberta === n.nota ? 'border-primary bg-primary/5' : 'border-border/80'
              }`}
            >
              <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                <Badge variant={VARIANTE[n.tipo]}>{ROTULO_TIPO[n.tipo]}</Badge>
                <span className="font-semibold tabular-nums">
                  {/* Pedido sem nota marcado para contar já vem como "Ped. 3060". */}
                  {n.nota.startsWith('Ped.') ? n.nota : `Nota ${n.nota}`}
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {diaDaNota(n.data)} · Loja {n.loja}
                </span>
              </span>
              <span className="shrink-0 tabular-nums">{fmt(n.quantidade)} un</span>
            </button>
          </li>
        ))}
      </ul>
      {notas.length > RESUMIDAS && (
        <Button variant="outline" className="w-full" onClick={() => setTodas((v) => !v)}>
          {todas ? 'Mostrar menos' : `Ver todas as ${fmt(notas.length)} notas`}
        </Button>
      )}
      <p className="text-xs text-muted-foreground">Clique numa nota para ver as peças dela.</p>
    </div>
  );
}
