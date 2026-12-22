import { useMemo, useState } from 'react';
import { Glasses } from 'lucide-react';
import { CartaoResumo } from '@/components/CartaoResumo';
import { FiltroSelect } from '@/components/central/FiltroSelect';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { usePowerEstoqueQuery } from '@/hooks/usePowerEstoqueQuery';
import { fmt } from '@/lib/formatoEstoque';

/**
 * A Power por GRAU (ponto 1 do Fábio, 22/12/2026: "na Power Lens, permitir consulta por
 * grau"). O estoque da Power no resto da tela é por grupo de lente, porque o Microbit dá o
 * custo por grupo; aqui é a pergunta do balcão: "tem +2,00 / −0,50 em 1.56 FOTO?". Mostra
 * cada lente com esse grau, o saldo e quanto vendeu.
 *
 * Só a lente com saldo ou venda vem na planilha (ver `erp-gateway/power.py`): grau que não
 * aparece aqui está zerado e sem venda no ano.
 */

const LIMITE = 200;

const grau = (n: number | null) =>
  n === null ? '' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2).replace('.', ',')}`;

/** "+2,00", "-1.5", "2" → número; vazio ou ilegível → null (não filtra). */
function lerGrau(t: string): number | null {
  const s = t.trim().replace(',', '.').replace('−', '-');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const igual = (a: number | null, b: number | null) =>
  a !== null && b !== null && Math.abs(a - b) < 0.001;

const dataHora = (iso: string) =>
  `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 16)}`;

export function ConsultaGrauPower() {
  const q = usePowerEstoqueQuery();
  const [lente, setLente] = useState('');
  const [grupo, setGrupo] = useState<string | null>(null);
  const [textoA, setTextoA] = useState('');
  const [textoB, setTextoB] = useState('');
  const [soComSaldo, setSoComSaldo] = useState<string | null>('sim');

  const lentes = useMemo(() => q.data?.venda.lentes ?? [], [q.data]);
  const grupos = useMemo(() => [...new Set(lentes.map((l) => l.grupo))].sort(), [lentes]);
  const a = lerGrau(textoA);
  const b = lerGrau(textoB);
  const termo = lente.trim().toLowerCase();
  const pergunta = a !== null || b !== null || !!termo;

  const linhas = useMemo(() => {
    if (!pergunta) return [];
    const r = [];
    for (const l of lentes) {
      if (grupo && l.grupo !== grupo) continue;
      if (termo && !l.nome.toLowerCase().includes(termo)) continue;
      for (const g of l.graus) {
        if (a !== null && !igual(g[1], a)) continue;
        if (b !== null && !igual(g[2], b)) continue;
        if (soComSaldo === 'sim' && g[4] <= 0) continue;
        r.push({ lente: l, g });
      }
    }
    return r.sort((x, y) => y.g[4] - x.g[4] || x.lente.nome.localeCompare(y.lente.nome, 'pt-BR'));
  }, [lentes, grupo, termo, a, b, soComSaldo, pergunta]);

  const total = linhas.reduce((s, { g }) => s + Math.max(0, g[4]), 0);

  return (
    <CartaoResumo
      icone={Glasses}
      titulo="Power · consulta por grau"
      etiqueta={q.data?.gerado_em ? `Microbit, ${dataHora(q.data.gerado_em)}` : undefined}
      info="Digite o grau (esférico na visão simples; base nas multifocais, bifocais e blocos) e, se quiser, o cilíndrico ou a adição. Aparece cada lente com esse grau, o saldo e a venda. Vem da planilha de estoque que o robô baixa do Microbit uma vez por dia: a data está no canto. Grau que não aparece está zerado e sem venda no ano."
    >
      {q.isPending ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : q.error ? (
        <p className="rounded-xl bg-destructive-subtle p-4 text-sm text-destructive-strong">
          Não consegui ler a Power: {q.error.message}
        </p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Input
              value={textoA}
              onChange={(e) => setTextoA(e.target.value)}
              placeholder="Esférico / base (ex.: +2,00)"
              aria-label="Esférico ou base"
              aria-invalid={!!textoA.trim() && a === null}
              inputMode="decimal"
              className="w-full tabular-nums sm:w-52"
            />
            <Input
              value={textoB}
              onChange={(e) => setTextoB(e.target.value)}
              placeholder="Cilíndrico / adição"
              aria-label="Cilíndrico ou adição"
              aria-invalid={!!textoB.trim() && b === null}
              inputMode="decimal"
              className="w-full tabular-nums sm:w-48"
            />
            <Input
              value={lente}
              onChange={(e) => setLente(e.target.value)}
              placeholder="Lente (ex.: 1.56 FOTO)"
              aria-label="Nome da lente"
              className="w-full sm:w-56"
            />
            <FiltroSelect
              rotulo="Grupo"
              valor={grupo}
              onValor={setGrupo}
              opcoes={grupos.map((g) => ({ valor: g, rotulo: g }))}
              className="sm:w-52"
            />
            <FiltroSelect
              rotulo="Saldo"
              valor={soComSaldo}
              onValor={setSoComSaldo}
              opcoes={[{ valor: 'sim', rotulo: 'Com saldo' }]}
              rotuloTodos="Tudo"
              className="sm:w-44"
            />
          </div>

          {!pergunta ? (
            <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
              Digite um grau ou o nome de uma lente.
            </p>
          ) : (
            <div className="max-h-[32rem] overflow-auto rounded-xl border border-border/80">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-muted text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold">Lente</th>
                    <th className="px-3 py-3 text-left font-semibold">Grau</th>
                    <th className="px-3 py-3 text-left font-semibold">Olho</th>
                    <th className="px-3 py-3 text-right font-semibold text-foreground">Saldo</th>
                    <th className="px-3 py-3 text-right font-semibold">Vendeu 30 dias</th>
                    <th className="px-3 py-3 pr-4 text-right font-semibold">Vendeu no ano</th>
                  </tr>
                </thead>
                <tbody>
                  {linhas.slice(0, LIMITE).map(({ lente: l, g }) => (
                    <tr key={`${l.codigo}|${g[0]}`} className="border-t border-border/60">
                      <td className="px-4 py-2">
                        <span className="font-semibold">{l.nome}</span>
                        <span className="block text-xs text-muted-foreground">{l.grupo}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                        {grau(g[1])}
                        {g[2] !== null && (
                          <span className="text-muted-foreground"> / {grau(g[2])}</span>
                        )}
                      </td>
                      <td className="px-3 py-2">{g[3] ?? '—'}</td>
                      <td
                        className={`px-3 py-2 text-right font-bold tabular-nums ${g[4] < 0 ? 'text-destructive-strong' : ''}`}
                      >
                        {fmt(g[4])}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmt(g[5])}</td>
                      <td className="px-3 py-2 pr-4 text-right tabular-nums">{fmt(g[6])}</td>
                    </tr>
                  ))}
                  {linhas.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                        Nenhuma lente com esse grau{soComSaldo === 'sim' ? ' e com saldo' : ''}.
                      </td>
                    </tr>
                  )}
                </tbody>
                {linhas.length > 0 && (
                  <tfoot className="border-t bg-muted/40 font-bold">
                    <tr>
                      <td className="px-4 py-3" colSpan={3}>
                        {fmt(linhas.length)} {linhas.length === 1 ? 'grau' : 'graus'}
                        {linhas.length > LIMITE && (
                          <span className="ml-1 font-normal text-muted-foreground">
                            (mostrando {fmt(LIMITE)}; afine a busca)
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{fmt(total)}</td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </>
      )}
    </CartaoResumo>
  );
}
