import { Badge } from '@/components/ui/badge';
import type { MarcaMesFocco, MotivoEstoque } from '@/hooks/useFoccoMesQuery';
import { fmt } from '@/lib/formatoEstoque';
import { reais } from '@/lib/faturamentoFocco';
import { LUGARES, somaDe } from '@/lib/movimentoFocco';

/**
 * O estoque do período como um extrato de banco: começou, + cada entrada, − cada saída,
 * terminou, e onde está.
 *
 * Unidades e R$ ficam em COLUNAS lado a lado, sem botão que troca um pelo outro (Erick,
 * 14/12/2026: "deve ficar tudo claro por coluna"). A marca é filtro da seção, não coluna:
 * com marcas × (unidades, R$) a tabela não caberia. Os números em `pecas` do gateway são
 * quantidade, por isso aqui o rótulo é "unidades".
 */

// Contraste sutil entre entrada e saída (Erick, 14/12/2026): fundo leve na linha inteira,
// verde para o que entrou e vermelho para o que saiu. O azul de antes se confundia com o verde.
// Os NÚMEROS ficam na cor do texto (Erick, 21/12/2026): vermelho sobre rosa em quatro linhas
// virava um bloco pesado de ler. A cor fica no fundo e no sinal do rótulo; o "−" do número
// segue dizendo o sentido.
const LINHA_ENTRADA = 'border-t border-background bg-success-subtle';
const LINHA_SAIDA = 'border-t border-background bg-destructive-subtle';

const doMotivo = (l: MotivoEstoque[], motivo: string) =>
  l.find((m) => m.motivo === motivo)?.pecas ?? 0;

/** Os motivos, o que mais pesa primeiro. */
function motivos(c: MarcaMesFocco, k: 'entradas' | 'saidas') {
  return [...c[k]]
    .filter((m) => m.pecas)
    .sort((a, b) => b.pecas - a.pecas)
    .map((m) => ({ motivo: m.motivo, semNota: !!m.sem_nota }));
}

export function ExtratoEstoque({
  unidades,
  reais: emReais,
  venda,
  desde,
  ate,
}: {
  /**
   * Datas do saldo inicial e do final ("01/11", "30/11", "hoje"). Sem elas, "Terminou com
   * 28.294" ao pé da página lia como um segundo estoque (Erick, 21/12/2026).
   */
  desde?: string;
  ate?: string;
  /** O recorte (marca ou todas) em unidades… */
  unidades: MarcaMesFocco;
  /** …o mesmo recorte em R$ a custo (ver `emReais`)… */
  reais: MarcaMesFocco;
  /** …e a preço de venda do cadastro (ver `emVenda`). */
  venda: MarcaMesFocco;
}) {
  const entradas = motivos(unidades, 'entradas');
  const saidas = motivos(unidades, 'saidas');
  const n = (v: number, sinal = '') => (v ? `${sinal}${fmt(v)}` : '—');
  const r = (v: number, sinal = '') => (v ? `${sinal}${reais(v)}` : '—');
  const neg = (v: number) => (v < 0 ? 'text-destructive-strong' : '');
  const celula = 'px-4 py-2 text-right tabular-nums';

  const linha = (
    chave: string,
    rotulo: React.ReactNode,
    u: number,
    v: number,
    pv: number,
    opcoes: { sinal?: string; tom?: string; classe?: string; cabeca?: string } = {}
  ) => (
    <tr key={chave} className={opcoes.classe ?? 'border-t border-border/40'}>
      <th scope="row" className={`px-4 py-2 text-left ${opcoes.cabeca ?? 'font-normal'}`}>
        {rotulo}
      </th>
      <td className={`${celula} ${opcoes.tom ?? neg(u)}`}>{n(u, opcoes.sinal)}</td>
      <td className={`${celula} border-l ${opcoes.tom ?? neg(v)}`}>{r(v, opcoes.sinal)}</td>
      <td className={`${celula} ${opcoes.tom ?? neg(pv)}`}>{r(pv, opcoes.sinal)}</td>
    </tr>
  );

  const motivo = (m: { motivo: string; semNota: boolean }, sinal: '+' | '−') => (
    <>
      <span
        className={`font-bold ${sinal === '+' ? 'text-success-strong' : 'text-destructive-strong'}`}
      >
        {sinal}
      </span>{' '}
      {m.motivo}
      {m.semNota && (
        <Badge variant="warning" className="ml-2">
          sem nota
        </Badge>
      )}
    </>
  );

  return (
    <div className="overflow-x-auto rounded-xl border border-border/80">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="px-4 py-3 text-left">
              <span className="sr-only">Linha</span>
            </th>
            <th className="px-4 py-3 text-right">Unidades</th>
            <th className="border-l px-4 py-3 text-right">R$ a custo</th>
            <th className="px-4 py-3 text-right">R$ a preço de venda</th>
          </tr>
        </thead>
        <tbody>
          {linha(
            'inicio',
            desde ? `Começou com · ${desde}` : 'Começou com',
            somaDe(unidades.inicio),
            somaDe(emReais.inicio),
            somaDe(venda.inicio),
            {
              classe: 'border-t font-semibold',
              cabeca: 'font-semibold',
            }
          )}
          {entradas.map((m) =>
            linha(
              `e-${m.motivo}`,
              motivo(m, '+'),
              doMotivo(unidades.entradas, m.motivo),
              doMotivo(emReais.entradas, m.motivo),
              doMotivo(venda.entradas, m.motivo),
              { sinal: '+', tom: '', classe: LINHA_ENTRADA }
            )
          )}
          {saidas.map((m) =>
            linha(
              `s-${m.motivo}`,
              motivo(m, '−'),
              doMotivo(unidades.saidas, m.motivo),
              doMotivo(emReais.saidas, m.motivo),
              doMotivo(venda.saidas, m.motivo),
              { sinal: '−', tom: '', classe: LINHA_SAIDA }
            )
          )}
          {entradas.length + saidas.length === 0 &&
            linha(
              'nada',
              <span className="text-muted-foreground">Nada entrou nem saiu</span>,
              0,
              0,
              0
            )}
          {linha(
            'fim',
            ate ? `Terminou com · ${ate}` : 'Terminou com',
            somaDe(unidades.fim),
            somaDe(emReais.fim),
            somaDe(venda.fim),
            {
              classe: 'border-t-2 border-foreground/20 font-semibold',
              cabeca: 'font-semibold',
            }
          )}
          {LUGARES.map(({ lugar, rotulo }) =>
            linha(
              lugar,
              rotulo,
              unidades.fim[lugar] ?? 0,
              emReais.fim[lugar] ?? 0,
              venda.fim[lugar] ?? 0,
              {
                classe: 'text-xs text-muted-foreground',
                cabeca: 'pl-8 font-normal',
              }
            )
          )}
        </tbody>
      </table>
    </div>
  );
}
