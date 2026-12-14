import { Badge } from '@/components/ui/badge';
import type { MarcaMesFocco, MotivoEstoque } from '@/hooks/useFoccoMesQuery';
import { formatador, LUGARES, somaDe, type Unidade } from '@/lib/movimentoFocco';

/**
 * O estoque do período como um extrato de banco: começou, + cada entrada, − cada saída,
 * terminou. As colunas são as marcas ou os meses; as linhas são sempre as mesmas.
 *
 * Substitui (14/12/2026) as quatro tabelas que havia aqui (saldo por marca, saldo por mês,
 * entradas por mês, saídas por mês): o Erick achou confuso para o Fábio, que precisava
 * juntar de cabeça números de tabelas diferentes. Aqui toda coluna fecha sozinha de cima
 * para baixo, e a última é o total.
 */

const doMotivo = (l: MotivoEstoque[], motivo: string) =>
  l.find((m) => m.motivo === motivo)?.pecas ?? 0;

/** Os motivos de todas as colunas, o que mais pesa no total primeiro. */
function motivos(total: MarcaMesFocco, k: 'entradas' | 'saidas') {
  return [...total[k]]
    .filter((m) => m.pecas)
    .sort((a, b) => b.pecas - a.pecas)
    .map((m) => ({ motivo: m.motivo, semNota: !!m.sem_nota }));
}

export function ExtratoEstoque({
  colunas,
  total,
  unidade,
}: {
  /** Uma por marca ou por mês, já na unidade da tela (ver `emReais`). */
  colunas: MarcaMesFocco[];
  total: MarcaMesFocco;
  unidade: Unidade;
}) {
  const fmt = formatador(unidade);
  const todas = colunas.length > 1 ? [...colunas, total] : [total];
  const entradas = motivos(total, 'entradas');
  const saidas = motivos(total, 'saidas');
  const n = (v: number, sinal = '') => (v ? `${sinal}${fmt(v)}` : '—');

  const celulas = (valor: (c: MarcaMesFocco) => number, sinal = '', tom = '') =>
    todas.map((c, i) => {
      const v = valor(c);
      const ultima = i === todas.length - 1 && todas.length > 1;
      return (
        <td
          key={c.marca}
          className={`px-3 py-2 text-right tabular-nums ${tom} ${v < 0 && !sinal ? 'text-destructive-strong' : ''} ${ultima ? 'border-l bg-muted/30 font-semibold' : ''}`}
        >
          {n(v, sinal)}
        </td>
      );
    });

  const primeira = 'sticky left-0 z-10 bg-card px-4 py-2 text-left';

  return (
    <div className="overflow-x-auto rounded-xl border border-border/80">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className={`${primeira} bg-muted/40`}>
              <span className="sr-only">Linha</span>
            </th>
            {todas.map((c, i) => (
              <th
                key={c.marca}
                className={`whitespace-nowrap px-3 py-3 text-right ${i === todas.length - 1 && todas.length > 1 ? 'border-l' : ''}`}
              >
                {c.marca}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="border-t font-semibold">
            <th scope="row" className={primeira}>
              Começou com
            </th>
            {celulas((c) => somaDe(c.inicio))}
          </tr>

          {entradas.map((m) => (
            <tr key={`e-${m.motivo}`} className="border-t border-border/40">
              <th scope="row" className={`${primeira} font-normal`}>
                <span className="text-success-strong">+</span> {m.motivo}
                {m.semNota && (
                  <Badge variant="warning" className="ml-2">
                    sem nota
                  </Badge>
                )}
              </th>
              {celulas((c) => doMotivo(c.entradas, m.motivo), '+', 'text-success-strong')}
            </tr>
          ))}

          {saidas.map((m) => (
            <tr key={`s-${m.motivo}`} className="border-t border-border/40">
              <th scope="row" className={`${primeira} font-normal`}>
                <span className="text-info-strong">−</span> {m.motivo}
                {m.semNota && (
                  <Badge variant="warning" className="ml-2">
                    sem nota
                  </Badge>
                )}
              </th>
              {celulas((c) => doMotivo(c.saidas, m.motivo), '−', 'text-info-strong')}
            </tr>
          ))}

          {entradas.length + saidas.length === 0 && (
            <tr className="border-t border-border/40">
              <th scope="row" className={`${primeira} font-normal text-muted-foreground`}>
                Nada entrou nem saiu
              </th>
              {celulas(() => 0)}
            </tr>
          )}

          <tr className="border-t-2 border-foreground/20 font-semibold">
            <th scope="row" className={primeira}>
              Terminou com
            </th>
            {celulas((c) => somaDe(c.fim))}
          </tr>
          {LUGARES.map(({ lugar, rotulo }) => (
            <tr key={lugar} className="text-xs text-muted-foreground">
              <th scope="row" className={`${primeira} pl-8 font-normal`}>
                {rotulo}
              </th>
              {celulas((c) => c.fim[lugar] ?? 0)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
