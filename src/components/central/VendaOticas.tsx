import { mesesDoPeriodo } from '@/lib/faturamentoFocco';
import { useMemo } from 'react';
import { Store } from 'lucide-react';
import { CartaoResumo } from '@/components/CartaoResumo';
import type { VendaLojaMes, VendasOticas } from '@/hooks/useOticasEstoqueQuery';
import { useIsMobile } from '@/hooks/use-mobile';
import { reais } from '@/lib/faturamentoFocco';
import { fmt } from '@/lib/formatoEstoque';

/**
 * Venda das Óticas por loja e por forma de pagamento, pedido do Fábio de 12/12/2026 (PDF
 * "Faturamento e conferência de estoque"). Tabela de agregados, uma linha por loja e o total
 * embaixo, que é como ele lê melhor.
 *
 * Crefaz, Campanha Varilux e o que não tem forma escrita vão juntos em "Outras": somam pouco
 * e cada um abriria uma coluna quase vazia.
 */

const COLUNAS = ['Boleto / crediário', 'Cartão', 'Dinheiro ou transferência'] as const;

interface Linha {
  loja: string;
  valor: number;
  vendas: number;
  formas: Record<string, number>;
}

function somar(loja: string, lista: VendaLojaMes[]): Linha {
  const l: Linha = { loja, valor: 0, vendas: 0, formas: {} };
  for (const v of lista) {
    l.valor += v.valor;
    l.vendas += v.vendas;
    for (const [forma, quanto] of Object.entries(v.formas)) {
      const coluna = (COLUNAS as readonly string[]).includes(forma) ? forma : 'Outras';
      l.formas[coluna] = (l.formas[coluna] ?? 0) + quanto;
    }
  }
  return l;
}

export function VendaOticas({
  vendas,
  periodo,
  lojaVale,
}: {
  vendas: VendasOticas;
  periodo: { de: string; ate: string };
  lojaVale: (loja: string) => boolean;
}) {
  const celular = useIsMobile();

  const { linhas, total } = useMemo(() => {
    const meses = mesesDoPeriodo(vendas.meses, periodo);
    const lojas = new Set(meses.flatMap((m) => Object.keys(m.lojas)).filter(lojaVale));
    const linhas = [...lojas]
      .map((loja) =>
        somar(
          loja,
          meses.flatMap((m) => (m.lojas[loja] ? [m.lojas[loja]] : []))
        )
      )
      .filter((l) => l.valor || l.vendas)
      .sort((a, b) => b.valor - a.valor);
    const total = somar(
      'Total',
      linhas.map((l) => ({ valor: l.valor, vendas: l.vendas, formas: l.formas }))
    );
    return { linhas, total };
  }, [vendas.meses, periodo, lojaVale]);

  const colunas = [...COLUNAS, 'Outras'].filter((c) => total.formas[c]);
  const ticket = (l: Linha) => (l.vendas ? reais(l.valor / l.vendas) : '—');

  return (
    // O total por loja já está em "Venda por local", no topo da aba: aqui fica o detalhe de
    // como cada loja recebeu.
    <CartaoResumo icone={Store} titulo="Óticas · como cada loja recebeu" tom="oticas">
      {linhas.length === 0 ? (
        <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">
          Nenhuma venda no período.
        </p>
      ) : celular ? (
        <ul className="space-y-1.5">
          {[...linhas, total].map((l) => (
            <li
              key={l.loja}
              className={`flex items-center justify-between gap-3 rounded-xl border p-3 text-sm ${l === total ? 'bg-muted/40 font-semibold' : ''}`}
            >
              <span>
                {l.loja}
                <span className="block text-xs font-normal text-muted-foreground">
                  {fmt(l.vendas)} vendas · ticket {ticket(l)}
                </span>
              </span>
              <b className="tabular-nums">{reais(l.valor)}</b>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border/80">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-left">Loja</th>
                <th className="px-3 py-3 text-right">Venda</th>
                <th className="px-3 py-3 text-right">Vendas</th>
                <th className="px-3 py-3 text-right">Ticket médio</th>
                {colunas.map((c) => (
                  <th key={c} className="border-l px-3 py-3 text-right">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...linhas, total].map((l) => (
                <tr
                  key={l.loja}
                  className={
                    l === total
                      ? 'border-t-2 bg-muted/40 font-semibold'
                      : 'border-t border-border/60'
                  }
                >
                  <td className="px-4 py-2.5 font-medium">{l.loja}</td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                    {reais(l.valor)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{fmt(l.vendas)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{ticket(l)}</td>
                  {colunas.map((c) => (
                    <td key={c} className="border-l px-3 py-2.5 text-right tabular-nums">
                      {l.formas[c] ? reais(l.formas[c]) : '—'}
                      {l === total && total.valor > 0 && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {Math.round((100 * (l.formas[c] ?? 0)) / total.valor)}%
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Valor líquido de cada venda no SSótica, pela data da venda. Base atualizada toda noite
        {vendas.atualizado && ` (última: ${vendas.atualizado.split('-').reverse().join('/')})`}.
        {vendas.falhou.length > 0 &&
          ` ${vendas.falhou.length} arquivos de anos anteriores não puderam ser lidos.`}
      </p>
    </CartaoResumo>
  );
}
