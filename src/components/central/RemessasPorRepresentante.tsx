import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@/components/ui/table';
import { CabecalhoOrdenavel } from '@/components/CabecalhoOrdenavel';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { Skeleton } from '@/components/ui/skeleton';
import { useFoccoMesQuery, type MesFocco } from '@/hooks/useFoccoMesQuery';
import { useEstoqueExternoQuery } from '@/hooks/usePanoramaQuery';
import { useIsMobile } from '@/hooks/use-mobile';
import { fmt } from '@/lib/formatoEstoque';
import { nomeCurto } from '@/lib/faturamentoFocco';
import { alternarOrdem, type Ordenacao } from '@/lib/ordenacao';

/**
 * Remessas e retornos por representante, como no PDF "Estoque por destino" do Fábio
 * (12/12/2026), com duas correções de leitura:
 *
 * - Vendidas entra ao lado: "enviadas − devolvidas" não é o que deveria estar na mala,
 *   porque o representante vende o que levou. A conta completa mora na ficha de cada mala.
 * - O ajuste que só mexeu na mala fica em coluna própria. No PDF ele aparece como "retorno"
 *   (os 3.288 de agosto que AUMENTARAM as malas, pergunta 8), e não é devolução.
 *
 * Fechada por padrão: a aba Malas já é longa, e abrir é que dispara as consultas.
 */

/** Cadastros da própria Focco que receberam remessa: as 900 peças a localizar (pergunta 2). */
const CADASTROS_FOCCO = new Set([1, 100]);

type Intervalo = 'ano' | 'tres' | 'mes';
const INTERVALOS: { valor: Intervalo; rotulo: string }[] = [
  { valor: 'ano', rotulo: 'No ano' },
  { valor: 'tres', rotulo: '3 meses' },
  { valor: 'mes', rotulo: 'Mês passado' },
];

function doIntervalo(i: Intervalo, meses: MesFocco[]): MesFocco[] {
  const ultimo = meses.length - 1;
  if (i === 'mes') return meses.slice(Math.max(0, ultimo - 1), ultimo);
  if (i === 'tres') return meses.slice(Math.max(0, ultimo - 2));
  const ano = meses[ultimo]?.mes.slice(0, 4);
  return meses.filter((m) => m.mes.startsWith(ano));
}

interface Linha {
  codigo: number;
  nome: string;
  enviadas: number;
  devolvidas: number;
  ajuste: number;
  vendidas: number;
  /** Na mala hoje, pelo Ciclone. `null` enquanto a consulta não volta. */
  naMala: number | null;
}
type Campo = 'nome' | 'enviadas' | 'devolvidas' | 'ajuste' | 'vendidas' | 'naMala';

export function RemessasPorRepresentante() {
  const [aberta, setAberta] = useState(false);
  return (
    <section aria-labelledby="remessas-rep" className="rounded-2xl border bg-card">
      <button
        type="button"
        aria-expanded={aberta}
        onClick={() => setAberta((v) => !v)}
        className="flex w-full items-center justify-between gap-3 p-5 text-left"
      >
        <span>
          <span id="remessas-rep" className="block text-lg font-semibold">
            Remessas e retornos por representante
          </span>
          <span className="block text-sm text-muted-foreground">
            O que foi para cada mala, o que voltou e o que foi vendido
          </span>
        </span>
        {aberta ? (
          <ChevronDown className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
        )}
      </button>
      {aberta && (
        <div className="space-y-3 border-t p-5">
          <Conteudo />
        </div>
      )}
    </section>
  );
}

function Conteudo() {
  const consulta = useFoccoMesQuery();
  const externo = useEstoqueExternoQuery({ nivel: 'categoria' });
  const [intervalo, setIntervalo] = useState<Intervalo>('ano');
  const [ordem, setOrdem] = useState<Ordenacao<Campo>>({ campo: 'enviadas', direcao: 'desc' });
  const celular = useIsMobile();

  const linhas = useMemo(() => {
    const d = consulta.data;
    if (!d) return null;
    const naMala = new Map<number, number>();
    for (const r of externo.data ?? []) {
      if (r.terceiro_cod !== null)
        naMala.set(r.terceiro_cod, (naMala.get(r.terceiro_cod) ?? 0) + r.quantidade);
    }
    const por = new Map<number, Linha>();
    const linha = (codigo: number, nome?: string) => {
      let l = por.get(codigo);
      if (!l) {
        l = {
          codigo,
          nome: nome ?? d.nomes_malas?.[String(codigo)] ?? `Cadastro ${codigo}`,
          enviadas: 0,
          devolvidas: 0,
          ajuste: 0,
          vendidas: 0,
          naMala: externo.data ? (naMala.get(codigo) ?? 0) : null,
        };
        por.set(codigo, l);
      }
      return l;
    };
    const meses = doIntervalo(intervalo, d.meses);
    for (const m of meses) {
      for (const x of m.malas ?? []) {
        const l = linha(x.codigo);
        l.enviadas += x.remessa;
        l.devolvidas += x.retorno;
        l.ajuste += x.ajuste;
      }
    }
    // Vendidas só de quem teve mala no período: a lista é das malas, não do faturamento.
    for (const m of meses) {
      for (const v of m.vendedores) {
        const l = por.get(v.codigo);
        if (l) l.vendidas += v.pecas ?? 0;
      }
    }
    return [...por.values()];
  }, [consulta.data, externo.data, intervalo]);

  const ordenadas = useMemo(() => {
    if (!linhas) return [];
    const sinal = ordem.direcao === 'asc' ? 1 : -1;
    return [...linhas].sort((a, b) => {
      const x = a[ordem.campo];
      const y = b[ordem.campo];
      if (typeof x === 'string' || typeof y === 'string')
        return String(x).localeCompare(String(y), 'pt-BR') * sinal;
      return ((x ?? 0) - (y ?? 0)) * sinal;
    });
  }, [linhas, ordem]);

  if (consulta.isError) {
    return (
      <p className="text-sm text-destructive-strong">
        ERP fora do ar agora. Tente de novo daqui a pouco.
      </p>
    );
  }
  if (!linhas) return <Skeleton className="h-64 rounded-xl" />;

  const focco = linhas.filter((l) => CADASTROS_FOCCO.has(l.codigo));
  const semVolta = focco.reduce((t, l) => t + l.enviadas - l.devolvidas, 0);
  const total = linhas.reduce(
    (t, l) => ({
      enviadas: t.enviadas + l.enviadas,
      devolvidas: t.devolvidas + l.devolvidas,
      ajuste: t.ajuste + l.ajuste,
      vendidas: t.vendidas + l.vendidas,
      naMala: t.naMala + (l.naMala ?? 0),
    }),
    { enviadas: 0, devolvidas: 0, ajuste: 0, vendidas: 0, naMala: 0 }
  );
  const onOrdenar = (c: Campo) =>
    setOrdem((o) => alternarOrdem(o, c, c === 'nome' ? 'asc' : 'desc'));
  const nome = (l: Linha) => (
    <>
      {nomeCurto(l.nome)}
      {CADASTROS_FOCCO.has(l.codigo) && (
        <span className="ml-2 inline-block rounded-lg bg-warning-subtle px-2 py-0.5 text-xs font-semibold text-warning-strong">
          cadastro da Focco
        </span>
      )}
    </>
  );
  const naMala = (l: Linha) => (l.naMala === null ? '…' : fmt(l.naMala));

  return (
    <>
      <Segmentado<Intervalo>
        nome="Período"
        opcoes={INTERVALOS}
        valor={intervalo}
        onValor={setIntervalo}
      />

      {semVolta > 0 && (
        <p className="flex items-start gap-2 rounded-xl bg-warning-subtle p-3 text-sm text-warning-strong">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <b className="tabular-nums">{fmt(semVolta)}</b> unidades foram em remessa para cadastros
            da própria Focco e não voltaram. Onde elas estão?
          </span>
        </p>
      )}

      {celular ? (
        <ul className="space-y-1.5">
          {ordenadas.map((l) => (
            <li key={l.codigo} className="rounded-xl border p-3">
              <span className="block text-sm font-semibold">{nome(l)}</span>
              <span className="mt-1 grid grid-cols-3 gap-2 text-xs text-muted-foreground">
                <span>
                  Enviadas{' '}
                  <b className="block text-base tabular-nums text-foreground">{fmt(l.enviadas)}</b>
                </span>
                <span>
                  Devolvidas{' '}
                  <b className="block text-base tabular-nums text-foreground">
                    {fmt(l.devolvidas)}
                  </b>
                </span>
                <span>
                  Na mala{' '}
                  <b className="block text-base tabular-nums text-foreground">{naMala(l)}</b>
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border/80">
          <Table>
            <TableHeader className="bg-muted/40 text-xs uppercase tracking-wider">
              <TableRow>
                <CabecalhoOrdenavel
                  rotulo="Representante"
                  campo="nome"
                  ordenacao={ordem}
                  onOrdenar={onOrdenar}
                />
                <CabecalhoOrdenavel
                  rotulo="Enviadas"
                  campo="enviadas"
                  ordenacao={ordem}
                  onOrdenar={onOrdenar}
                  alinhamento="right"
                />
                <CabecalhoOrdenavel
                  rotulo="Devolvidas"
                  campo="devolvidas"
                  ordenacao={ordem}
                  onOrdenar={onOrdenar}
                  alinhamento="right"
                />
                <CabecalhoOrdenavel
                  rotulo="Ajuste só na mala"
                  campo="ajuste"
                  ordenacao={ordem}
                  onOrdenar={onOrdenar}
                  alinhamento="right"
                />
                <CabecalhoOrdenavel
                  rotulo="Vendidas"
                  campo="vendidas"
                  ordenacao={ordem}
                  onOrdenar={onOrdenar}
                  alinhamento="right"
                />
                <CabecalhoOrdenavel
                  rotulo="Na mala hoje"
                  campo="naMala"
                  ordenacao={ordem}
                  onOrdenar={onOrdenar}
                  alinhamento="right"
                />
              </TableRow>
            </TableHeader>
            <TableBody>
              {ordenadas.map((l) => (
                <TableRow key={l.codigo}>
                  <TableCell className="font-medium">{nome(l)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {l.enviadas ? fmt(l.enviadas) : '—'}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {l.devolvidas ? fmt(l.devolvidas) : '—'}
                  </TableCell>
                  <TableCell
                    className={`text-right tabular-nums ${l.ajuste ? 'text-warning-strong' : ''}`}
                  >
                    {l.ajuste ? `${l.ajuste > 0 ? '+' : ''}${fmt(l.ajuste)}` : '—'}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {l.vendidas ? fmt(l.vendidas) : '—'}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {naMala(l)}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="bg-muted/40 font-semibold hover:bg-muted/40">
                <TableCell>Total</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(total.enviadas)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(total.devolvidas)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(total.ajuste)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(total.vendidas)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(total.naMala)}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Em unidades de óculos. Enviadas e devolvidas contam quando o depósito confirma; remessa
        cancelada fica fora. "Na mala hoje" é o saldo do Ciclone; a conta peça a peça fica na ficha
        de cada mala.
      </p>
    </>
  );
}
