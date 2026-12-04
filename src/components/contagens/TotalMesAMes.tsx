import { useMemo, useState } from 'react';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { InventarioXml } from '@/hooks/useInventariosParaXmlQuery';
import { totaisMesAMes, type TotalDoMes } from '@/lib/contagensMensais';

const fmt = (n: number) => n.toLocaleString('pt-BR');
const moeda = (v: number) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const rotuloMes = (mes: string) => {
  const [a, m] = mes.split('-');
  return `${MESES[Number(m) - 1]}/${a.slice(2)}`;
};

const GERAL = 'geral';

/**
 * Barras do total contado por mês, com a escolha "visão geral" ou um vendedor.
 *
 * Série única: a cor é a do tema (`primary`) e o título nomeia a série, sem legenda.
 * Passar o mouse (ou tocar) numa barra troca o resumo de baixo — o número de cada mês
 * fica no resumo e na tabela para leitor de tela, não escrito em cima de toda barra.
 */
export function TotalMesAMes({
  contagens,
  carregando,
}: {
  contagens: InventarioXml[] | undefined;
  carregando: boolean;
}) {
  const [vendedor, setVendedor] = useState(GERAL);
  const [foco, setFoco] = useState<string | null>(null);

  const vendedores = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of contagens ?? []) m.set(c.codigo_vendedor, c.nome_vendedor);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [contagens]);

  const serie = useMemo(
    () => totaisMesAMes(contagens ?? [], vendedor === GERAL ? null : vendedor),
    [contagens, vendedor]
  );
  const maximo = Math.max(1, ...serie.map((t) => t.unidades));
  const ultimoComDado = [...serie].reverse().find((t) => t.unidades > 0) ?? serie[serie.length - 1];
  const destaque: TotalDoMes = serie.find((t) => t.mes === foco) ?? ultimoComDado;

  return (
    <section aria-labelledby="mes-a-mes" className="space-y-4 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="mes-a-mes" className="text-lg font-semibold">
            Total contado por mês
          </h2>
          <p className="text-xs text-muted-foreground">
            Contagens aprovadas · a última de cada mala no mês
          </p>
        </div>
        <div className="w-full space-y-1.5 sm:w-64">
          <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Ver
          </Label>
          <Select value={vendedor} onValueChange={(v) => { setVendedor(v); setFoco(null); }}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={GERAL}>Visão geral</SelectItem>
              {vendedores.map(([codigo, nome]) => (
                <SelectItem key={codigo} value={codigo}>
                  {nome}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {carregando ? (
        <Skeleton className="h-44" />
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <p className="text-3xl font-extrabold tabular-nums">
              {fmt(destaque.unidades)}
              <span className="ml-2 text-base font-normal text-muted-foreground">
                unidades em {rotuloMes(destaque.mes)}
              </span>
            </p>
            <p className="text-sm text-muted-foreground tabular-nums">
              {moeda(destaque.valor)} · {destaque.malas} {destaque.malas === 1 ? 'mala' : 'malas'}
            </p>
          </div>

          <div
            className="flex h-32 items-end gap-1.5"
            onMouseLeave={() => setFoco(null)}
            aria-hidden="true"
          >
            {serie.map((t) => {
              const ativo = t.mes === destaque.mes;
              return (
                <button
                  key={t.mes}
                  type="button"
                  tabIndex={-1}
                  onMouseEnter={() => setFoco(t.mes)}
                  onClick={() => setFoco(t.mes)}
                  className="flex h-full min-w-0 flex-1 flex-col justify-end"
                >
                  <span
                    className={`block w-full rounded-t-[4px] transition-colors ${
                      t.unidades === 0 ? 'bg-muted' : ativo ? 'bg-primary' : 'bg-primary/40'
                    }`}
                    style={{ height: `${Math.max(2, (t.unidades / maximo) * 100)}%` }}
                  />
                </button>
              );
            })}
          </div>
          <div className="flex gap-1.5" aria-hidden="true">
            {serie.map((t) => (
              <span
                key={t.mes}
                className={`min-w-0 flex-1 text-center text-2xs ${
                  t.mes === destaque.mes ? 'font-semibold text-foreground' : 'text-muted-foreground'
                }`}
              >
                {/* No celular cabe só a inicial: 12 rótulos de "jan/26" viravam "ja…". */}
                <span className="sm:hidden">{rotuloMes(t.mes).charAt(0).toUpperCase()}</span>
                <span className="hidden sm:inline">{rotuloMes(t.mes)}</span>
              </span>
            ))}
          </div>

          <table className="sr-only">
            <caption>Total contado por mês</caption>
            <thead>
              <tr>
                <th>Mês</th>
                <th>Unidades</th>
                <th>Valor</th>
                <th>Malas</th>
              </tr>
            </thead>
            <tbody>
              {serie.map((t) => (
                <tr key={t.mes}>
                  <td>{rotuloMes(t.mes)}</td>
                  <td>{fmt(t.unidades)}</td>
                  <td>{moeda(t.valor)}</td>
                  <td>{t.malas}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
