import { useMemo } from 'react';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { type EstoqueExterno, type EstoqueInterno } from '@/hooks/usePanoramaQuery';
import { useFoccoMesQuery } from '@/hooks/useFoccoMesQuery';
import { resumirEstoqueFocco } from '@/lib/centralEstoque';
import { fmt, fmtReais } from '@/lib/formatoEstoque';
import { Local } from './estoqueGrupoUi';

/**
 * Estoque da Focco (Ciclone) por local — o topo da Visão geral quando a empresa é a Focco.
 *
 * Pedido do Fábio (2026-12-04): o total de peças de cada local. Só a Focco tem mala de
 * representante; a Power e as Óticas têm visão própria (ver `CentralEstoque`).
 */

interface Props {
  interno: EstoqueInterno[] | undefined;
  externo: EstoqueExterno[] | undefined;
  falhou: boolean;
  onTentarDeNovo: () => void;
  /** Quando o app buscou no Ciclone. A Focco é ao vivo (não há robô diário como na Power e
   *  nas Óticas), mas o cache de 10 minutos pode mostrar um número de alguns minutos atrás. */
  consultadoEm: Date | null;
}

const doisDigitos = (n: number) => String(n).padStart(2, '0');

function pct(parte: number, total: number) {
  return total > 0 ? `${Math.round((parte / total) * 100)}%` : '—';
}

export function EstoqueFocco({ interno, externo, falhou, onTentarDeNovo, consultadoEm }: Props) {
  const focco = useMemo(
    () => (interno && externo ? resumirEstoqueFocco(interno, externo) : null),
    [interno, externo]
  );

  // O mês em curso pelo MESMO kardex de "Entradas e saídas", logo abaixo (a consulta já está
  // em cache: é a mesma chave). Até 21/12/2026 isto lia as notas do Panorama, que não têm
  // acerto de inventário: dezembro mostrava "entrou 182" ao lado de uma tabela com +3.971 de
  // acerto, e as duas contas não fechavam com o total de cima.
  const consultaMes = useFoccoMesQuery();
  const fluxo = useMemo(() => {
    const meses = consultaMes.data?.meses;
    const atual = meses?.[meses.length - 1];
    if (!atual) return null;
    const soma = (l: { pecas: number }[]) => l.reduce((t, m) => t + m.pecas, 0);
    const acerto = atual.entradas
      .filter((m) => m.motivo.startsWith('Acerto'))
      .reduce((t, m) => t + m.pecas, 0);
    return { entrou: soma(atual.entradas), saiu: soma(atual.saidas), acerto };
  }, [consultaMes.data]);

  return (
    <section aria-labelledby="estoque-focco" className="space-y-4 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="estoque-focco" className="text-lg font-semibold">
          Estoque da Focco
        </h2>
        {consultadoEm && (
          <span className="text-xs text-muted-foreground">
            Ciclone · consultado às {doisDigitos(consultadoEm.getHours())}:
            {doisDigitos(consultadoEm.getMinutes())}
          </span>
        )}
      </div>

      {focco ? (
        <>
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
            <p className="text-4xl font-extrabold tabular-nums tracking-tight">
              {fmt(focco.total)}
              <span className="ml-2 text-base font-normal text-muted-foreground">óculos</span>
            </p>
            <p className="text-sm text-muted-foreground">
              A custo{' '}
              <span className="font-semibold text-foreground tabular-nums">
                {fmtReais(focco.custo)}
              </span>
            </p>
          </div>

          {/* Um quadro por local, lado a lado: desde que a Focco 01 saiu (21/12/2026) são dois,
              e a grade de três deixava um buraco à direita. Cada um traz o custo e a fatia do
              total — "onde está o dinheiro" de relance, sem fazer conta. */}
          <div className="grid grid-cols-2 gap-2.5">
            {focco.lojas.map((l) => (
              <Local
                key={l.rotulo}
                // "Focco 02", como em Referências e no extrato logo abaixo.
                rotulo={`Depósito · Focco ${String(l.codigo).padStart(2, '0')}`}
                valor={l.quantidade}
                custo={l.custo}
                apoio={`${pct(l.quantidade, focco.total)} das unidades`}
              />
            ))}
            <Local
              rotulo="Nas malas"
              valor={focco.malas}
              custo={focco.custoMalas}
              apoio={`${pct(focco.malas, focco.total)} das unidades · ${focco.quantasMalas} ${
                focco.quantasMalas === 1 ? 'mala' : 'malas'
              }`}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <span className="text-muted-foreground">Este mês</span>
              {fluxo ? (
                <>
                  <span className="flex items-center gap-1.5">
                    <ArrowDownLeft className="h-4 w-4 text-success-strong" aria-hidden="true" />
                    Entrou <b className="tabular-nums">{fmt(fluxo.entrou)}</b>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <ArrowUpRight className="h-4 w-4 text-destructive-strong" aria-hidden="true" />
                    Saiu <b className="tabular-nums">{fmt(fluxo.saiu)}</b>
                  </span>
                  {fluxo.acerto > 0 && (
                    <span className="text-muted-foreground">
                      a entrada inclui <b className="tabular-nums text-foreground">{fmt(fluxo.acerto)}</b>{' '}
                      de acerto de inventário
                    </span>
                  )}
                </>
              ) : consultaMes.isError ? (
                <span className="text-muted-foreground">ERP fora do ar</span>
              ) : (
                <Skeleton className="h-5 w-40" />
              )}
            </div>
          </div>
        </>
      ) : falhou ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm text-destructive-strong">
            <AlertTriangle className="h-4 w-4" />
            ERP fora do ar agora.
          </p>
          <Button variant="outline" onClick={onTentarDeNovo}>
            Tentar de novo
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <Skeleton className="h-10 w-48" />
          <div className="grid grid-cols-2 gap-2.5">
            {Array.from({ length: 2 }).map((_, i) => (
              <Skeleton key={i} className="h-20 rounded-2xl" />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
