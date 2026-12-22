import { useMemo, useState } from 'react';
import { ListOrdered, Search } from 'lucide-react';
import { CartaoResumo } from '@/components/CartaoResumo';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useFoccoExtratoQuery,
  useFoccoPecasQuery,
  type MovimentoFocco,
} from '@/hooks/useFoccoPecasQuery';
import { nomeCurto } from '@/lib/faturamentoFocco';
import { fmt } from '@/lib/formatoEstoque';
import { rotuloMes } from '@/lib/movimentacaoMensal';

/**
 * Cada movimento de UMA referência nos meses escolhidos (ponto 3 do Fábio, 22/12/2026: "por
 * unidade, mala e produto", e "cada movimento precisa ter data, motivo, origem, destino e
 * documento"). A tabela mês a mês acima é o agregado; esta é a linha a linha, em ordem de
 * data, como extrato de banco: começou com, cada movimento, terminou com.
 *
 * Vem do extrato da referência (`/focco/extrato`, o mesmo da Reposição), sempre da empresa 2:
 * a empresa 1 é o sistema antigo e fica fora do estoque.
 */

const LOJA = 2;

const dia = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

/** Último dia do mês AAAA-MM, como texto comparável com `quando` (AAAA-MM-DDTHH:MM). */
function fimDoMes(mes: string) {
  const [a, m] = mes.split('-').map(Number);
  const ultimo = new Date(a, m, 0).getDate();
  return `${mes}-${String(ultimo).padStart(2, '0')}T23:59`;
}

/**
 * Origem e destino de um movimento, pelo lado que perdeu e o que ganhou. A pessoa do documento
 * é o cliente da nota: o representante na remessa e no retorno, a ótica na venda, o
 * fornecedor na compra. Sem pessoa (acerto de inventário), o outro lado é o próprio motivo.
 */
function deOndeParaOnde(m: MovimentoFocco): [string, string] {
  const quem = m.pessoa ? nomeCurto(m.pessoa) : '';
  const mala = quem ? `Mala · ${quem}` : 'Mala';
  const outro = quem || m.motivo;
  if (m.deposito < 0 && m.mala > 0) return ['Depósito', mala];
  if (m.mala < 0 && m.deposito > 0) return [mala, 'Depósito'];
  if (m.deposito < 0) return ['Depósito', outro];
  if (m.deposito > 0) return [outro, 'Depósito'];
  if (m.mala < 0) return [mala, m.motivo];
  if (m.mala > 0) return [m.motivo, mala];
  return [outro, '—'];
}

function Delta({ n, riscado }: { n: number; riscado: boolean }) {
  if (!n) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      className={`font-semibold tabular-nums ${riscado ? 'line-through' : n > 0 ? 'text-success-strong' : ''}`}
    >
      {n > 0 ? `+${fmt(n)}` : `−${fmt(-n)}`}
    </span>
  );
}

const corDoSaldo = (n: number) => (n < 0 ? 'text-destructive-strong' : '');

export function MovimentoReferencia({ de, ate }: { de: string; ate: string }) {
  const [busca, setBusca] = useState('');
  const pecas = useFoccoPecasQuery();
  const codigo = busca.trim().toUpperCase();
  const peca = useMemo(
    () => pecas.data?.pecas.find((p) => p.codigo.toUpperCase() === codigo) ?? null,
    [pecas.data, codigo]
  );
  const sugestoes = useMemo(() => {
    if (!codigo || peca) return [];
    return (pecas.data?.pecas ?? [])
      .filter((p) => p.codigo.toUpperCase().includes(codigo))
      .slice(0, 8);
  }, [pecas.data, codigo, peca]);

  const extrato = useFoccoExtratoQuery(peca?.codigo ?? '', `${de}-01`, LOJA);

  const conta = useMemo(() => {
    const d = extrato.data;
    if (!d) return null;
    const fim = fimDoMes(ate);
    // O servidor manda do mais novo ao mais antigo, até hoje; aqui vai do mais antigo ao fim
    // do mês "Até". O saldo final é o de hoje menos o que mexeu depois.
    const depois = d.movimentos.filter((m) => m.quando > fim);
    const noPeriodo = d.movimentos.filter((m) => m.quando <= fim).reverse();
    const finalDep = d.deposito - depois.reduce((s, m) => s + m.deposito, 0);
    const finalMala = d.nas_malas - depois.reduce((s, m) => s + m.mala, 0);
    const soma = (f: (m: MovimentoFocco) => number) => noPeriodo.reduce((s, m) => s + f(m), 0);
    return {
      movimentos: noPeriodo,
      inicial: d.inicial_deposito + d.inicial_mala,
      entrou: soma((m) => Math.max(0, m.deposito + m.mala)),
      saiu: soma((m) => Math.max(0, -(m.deposito + m.mala))),
      final: finalDep + finalMala,
      finalDep,
      finalMala,
      inicialDep: d.inicial_deposito,
      inicialMala: d.inicial_mala,
    };
  }, [extrato.data, ate]);

  return (
    <CartaoResumo
      icone={ListOrdered}
      titulo="Movimento de uma referência"
      etiqueta={`${rotuloMes(de)} a ${rotuloMes(ate)} · Focco 02`}
      info="Digite a referência para ver cada movimento dela nos meses escolhidos acima: data, motivo, documento, de onde saiu e para onde foi, no depósito e nas malas. Começou com + cada movimento = terminou com. Remessa e retorno só mudam a peça de lugar: tiram de um lado e põem no outro na mesma linha, uma vez só. A pessoa é o cliente da nota: o representante na remessa e no retorno, a ótica na venda, o fornecedor na compra. Linha riscada = nota cancelada, que volta na linha que a desfaz."
    >
      <div className="relative mb-3">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Referência (ex.: OB1108)"
          aria-label="Referência para ver o movimento"
          className="pl-9 sm:max-w-sm"
        />
      </div>
      {sugestoes.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {sugestoes.map((p) => (
            <button
              key={p.codigo}
              type="button"
              onClick={() => setBusca(p.codigo)}
              className="rounded-lg border border-border/80 px-2.5 py-1 text-sm hover:bg-muted"
            >
              <span className="font-semibold">{p.codigo}</span>
              <span className="ml-1.5 text-xs text-muted-foreground">{p.marca}</span>
            </button>
          ))}
        </div>
      )}

      {!codigo ? (
        <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
          Escolha uma referência para ver cada movimento com data, motivo, documento, origem e
          destino.
        </p>
      ) : !peca ? (
        pecas.isPending ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : sugestoes.length === 0 ? (
          <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
            Nenhuma referência de óculos da Focco com “{busca.trim()}”.
          </p>
        ) : null
      ) : extrato.isError ? (
        <p className="rounded-xl bg-destructive-subtle p-4 text-sm text-destructive-strong">
          Não consegui ler o movimento de {peca.codigo}: {extrato.error.message}
        </p>
      ) : !conta ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : (
        <>
          <p className="mb-3 text-sm">
            <span className="font-semibold">{peca.codigo}</span>
            <span className="text-muted-foreground"> · {peca.descricao || peca.marca}</span>
          </p>
          <div className="overflow-x-auto rounded-xl border border-border/80">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 text-left font-semibold">Data</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Motivo</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Documento</th>
                  <th className="px-3 py-2.5 text-left font-semibold">De → Para</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Cores</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Depósito</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Malas</th>
                  <th className="px-3 py-2.5 text-right font-semibold text-foreground">Saldo</th>
                </tr>
              </thead>
              <tbody>
                <tr className="bg-muted/40">
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                    01/{de.slice(5, 7)}/{de.slice(0, 4)}
                  </td>
                  <td className="px-3 py-2.5 font-semibold" colSpan={4}>
                    Começou com
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right tabular-nums ${corDoSaldo(conta.inicialDep)}`}
                  >
                    {fmt(conta.inicialDep)}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right tabular-nums ${corDoSaldo(conta.inicialMala)}`}
                  >
                    {fmt(conta.inicialMala)}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right font-bold tabular-nums ${corDoSaldo(conta.inicial)}`}
                  >
                    {fmt(conta.inicial)}
                  </td>
                </tr>
                {conta.movimentos.map((m, i) => {
                  const [origem, destino] = deOndeParaOnde(m);
                  const saldo = m.saldo_deposito + m.saldo_mala;
                  return (
                    <tr
                      key={`${m.quando}|${m.nota}|${i}`}
                      className={`border-t border-border/60 ${m.cancelada ? 'text-muted-foreground' : ''}`}
                    >
                      <td className="whitespace-nowrap px-3 py-2 align-top tabular-nums">
                        {dia(m.quando)}
                      </td>
                      <td
                        className={`px-3 py-2 align-top font-medium ${m.cancelada ? 'line-through' : ''}`}
                      >
                        {m.motivo}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 align-top tabular-nums">
                        {m.nota ? (
                          `Nota ${m.nota}`
                        ) : (
                          <span className="text-muted-foreground">sem documento</span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-top">
                        {origem} <span className="text-muted-foreground">→</span> {destino}
                      </td>
                      <td className="px-3 py-2 align-top text-xs text-muted-foreground">
                        {m.cores.length
                          ? m.cores.map(([c, q]) => (q > 1 ? `${c} (${fmt(q)})` : c)).join(', ')
                          : '—'}
                      </td>
                      <td className="px-3 py-2 text-right align-top">
                        <Delta n={m.deposito} riscado={m.cancelada} />
                      </td>
                      <td className="px-3 py-2 text-right align-top">
                        <Delta n={m.mala} riscado={m.cancelada} />
                      </td>
                      <td
                        className={`px-3 py-2 text-right align-top tabular-nums ${corDoSaldo(saldo)}`}
                      >
                        {fmt(saldo)}
                      </td>
                    </tr>
                  );
                })}
                {conta.movimentos.length === 0 && (
                  <tr className="border-t border-border/60">
                    <td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">
                      Nenhum movimento desta referência no período.
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot className="border-t bg-muted/40 font-bold">
                <tr>
                  <td className="px-3 py-3" colSpan={5}>
                    Terminou com
                    <span className="block text-xs font-normal text-muted-foreground tabular-nums">
                      {fmt(conta.inicial)} + {fmt(conta.entrou)} − {fmt(conta.saiu)} ={' '}
                      {fmt(conta.final)}
                    </span>
                  </td>
                  <td className={`px-3 py-3 text-right tabular-nums ${corDoSaldo(conta.finalDep)}`}>
                    {fmt(conta.finalDep)}
                  </td>
                  <td
                    className={`px-3 py-3 text-right tabular-nums ${corDoSaldo(conta.finalMala)}`}
                  >
                    {fmt(conta.finalMala)}
                  </td>
                  <td className={`px-3 py-3 text-right tabular-nums ${corDoSaldo(conta.final)}`}>
                    {fmt(conta.final)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </CartaoResumo>
  );
}
