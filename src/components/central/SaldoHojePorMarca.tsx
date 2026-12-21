import { useFoccoMesQuery, type SaldoHojeMarca } from '@/hooks/useFoccoMesQuery';
import { fmt } from '@/lib/formatoEstoque';
import { reais } from '@/lib/faturamentoFocco';

/**
 * O saldo de hoje por marca, cada número na sua coluna (Erick, 14/12/2026): peças (códigos
 * auxiliares), unidades com saldo, negativo, líquido, custo e preço de venda.
 *
 * "Estoque" é o líquido (Erick, 21/12/2026): na página só o 32.034 se chama estoque; o positivo
 * e o negativo são a decomposição dele, em cinza. A ordem das colunas é a de 14/12.
 *
 * O negativo vem à parte, como no PDF "Estoque por destino" do Fábio: somado, ele some dentro
 * do positivo e a marca parece em dia. A linha de grade sem cor (código geral) também vem à
 * parte: não é peça, e é ela que separa este total do "Estoque por ano de entrada".
 *
 * Usa a mesma consulta de Entradas e saídas (mesmo cache): não é outra ida ao Ciclone.
 */
export function SaldoHojePorMarca() {
  const consulta = useFoccoMesQuery();
  const linhas = consulta.data?.hoje_marcas;
  // Gateway antigo mandava só líquido e negativo: sem as colunas novas, não desenha.
  if (!linhas?.length || linhas[0].positivo === undefined) return null;

  const comCor = linhas.filter((l) => !l.sem_cor);
  const semCor = linhas.filter((l) => l.sem_cor);
  const total = linhas.reduce(
    (t, l) => ({
      pecas: t.pecas + l.pecas,
      positivo: t.positivo + l.positivo,
      negativo: t.negativo + l.negativo,
      liquido: t.liquido + l.liquido,
      custo: t.custo + l.custo,
      venda: t.venda + l.venda,
    }),
    { pecas: 0, positivo: 0, negativo: 0, liquido: 0, custo: 0, venda: 0 }
  );
  const celula = 'px-3 py-2.5 text-right tabular-nums';

  const colunas = (l: Omit<SaldoHojeMarca, 'marca' | 'sem_cor'>, semPeca = false) => (
    <>
      <td className={celula}>{semPeca ? '—' : fmt(l.pecas)}</td>
      <td className={`${celula} text-muted-foreground`}>{l.positivo ? fmt(l.positivo) : '—'}</td>
      <td
        className={`${celula} ${l.negativo < 0 ? 'font-semibold text-destructive-strong' : 'text-muted-foreground'}`}
      >
        {l.negativo < 0 ? fmt(l.negativo) : '—'}
      </td>
      <td
        className={`${celula} border-l font-bold ${l.liquido < 0 ? 'text-destructive-strong' : ''}`}
      >
        {fmt(l.liquido)}
      </td>
      <td className={`${celula} border-l`}>{reais(l.custo)}</td>
      <td className={`${celula} px-4`}>{reais(l.venda)}</td>
    </>
  );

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
              <th className="px-3 py-3 text-right">Peças</th>
              <th className="px-3 py-3 text-right">Positivo</th>
              <th className="px-3 py-3 text-right">Negativo</th>
              <th className="border-l px-3 py-3 text-right text-foreground">Estoque</th>
              <th className="border-l px-3 py-3 text-right">Custo</th>
              <th className="px-4 py-3 text-right">Preço de venda</th>
            </tr>
          </thead>
          <tbody>
            {comCor.map((l) => (
              <tr key={l.marca} className="border-t border-border/60">
                <td className="px-4 py-2.5 font-semibold">{l.marca}</td>
                {colunas(l)}
              </tr>
            ))}
            {semCor.length > 0 && (
              <tr className="border-t bg-warning-subtle/40">
                <td colSpan={7} className="px-4 py-2 text-xs font-semibold text-warning-strong">
                  Sem cor cadastrada (código geral, não é peça)
                </td>
              </tr>
            )}
            {semCor.map((l) => (
              <tr
                key={`${l.marca}-sem-cor`}
                className="border-t border-border/60 text-muted-foreground"
              >
                <td className="px-4 py-2.5 pl-8">{l.marca}</td>
                {colunas(l, true)}
              </tr>
            ))}
            <tr className="border-t-2 bg-muted/40 font-semibold">
              <td className="px-4 py-2.5">Total</td>
              {colunas(total)}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Depósito da Focco 02 e malas (a Focco 01 é o sistema antigo e fica fora). Peça é o código auxiliar (referência + cor); unidade é a quantidade.
        Estoque = positivo + negativo; negativo é saldo abaixo de zero no Ciclone: venda ou remessa
        lançada sem a peça ter entrado.
        Custo e preço de venda são os do cadastro, sobre o líquido.
        {semCor.length > 0 &&
          ' As linhas sem cor ficam fora do "Estoque por ano de entrada", que conta só peças.'}
      </p>
    </section>
  );
}
