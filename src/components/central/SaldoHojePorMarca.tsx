import { useFoccoMesQuery } from '@/hooks/useFoccoMesQuery';
import { fmt } from '@/lib/formatoEstoque';

/**
 * O saldo de hoje por marca com o negativo à parte, como no PDF "Estoque por destino" do
 * Fábio (12/12/2026). Somado, o negativo some dentro do positivo e a marca parece em dia:
 * a OBEN tinha −3.357 escondidos num líquido de 48.891.
 *
 * Usa a mesma consulta de Entradas e saídas (mesmo cache): não é outra ida ao Ciclone.
 */
export function SaldoHojePorMarca() {
  const consulta = useFoccoMesQuery();
  const linhas = consulta.data?.hoje_marcas;
  if (!linhas?.length) return null;

  const total = linhas.reduce(
    (t, l) => ({ liquido: t.liquido + l.liquido, negativo: t.negativo + l.negativo }),
    { liquido: 0, negativo: 0 }
  );
  const celula = 'px-4 py-2.5 text-right tabular-nums';

  return (
    <section
      aria-labelledby="saldo-hoje-marca"
      className="space-y-3 rounded-2xl border bg-card p-5"
    >
      <h2 id="saldo-hoje-marca" className="text-lg font-semibold">
        Saldo de hoje por marca
      </h2>
      <div className="overflow-x-auto rounded-xl border border-border/80">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3 text-left">Marca</th>
              <th className="px-4 py-3 text-right">Com saldo</th>
              <th className="px-4 py-3 text-right">Negativo</th>
              <th className="px-4 py-3 text-right">Líquido</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.marca} className="border-t border-border/60">
                <td className="px-4 py-2.5 font-semibold">{l.marca}</td>
                <td className={celula}>{fmt(l.liquido - l.negativo)}</td>
                <td
                  className={`${celula} ${l.negativo < 0 ? 'font-semibold text-destructive-strong' : 'text-muted-foreground'}`}
                >
                  {l.negativo < 0 ? fmt(l.negativo) : '—'}
                </td>
                <td
                  className={`${celula} font-bold ${l.liquido < 0 ? 'text-destructive-strong' : ''}`}
                >
                  {fmt(l.liquido)}
                </td>
              </tr>
            ))}
            <tr className="border-t border-border/60 bg-muted/40 font-semibold">
              <td className="px-4 py-2.5">Total</td>
              <td className={celula}>{fmt(total.liquido - total.negativo)}</td>
              <td className={`${celula} text-destructive-strong`}>{fmt(total.negativo)}</td>
              <td className={celula}>{fmt(total.liquido)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Em unidades, nas duas empresas e nas malas. Negativo é produto com saldo abaixo de zero no
        Ciclone: venda ou remessa lançada sem a peça ter entrado.
      </p>
    </section>
  );
}
