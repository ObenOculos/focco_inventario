import { Fragment, useCallback, useMemo, useState } from 'react';
import { ChevronRight, Hash, MapPin, Package, Receipt } from 'lucide-react';
import { CartaoResumo, type MetricaCartao } from '@/components/CartaoResumo';
import { FaturamentoFocco, FiltroPeriodo } from '@/components/central/FaturamentoFocco';
import { MesesPower } from '@/components/central/MesesPower';
import { VendaOticas } from '@/components/central/VendaOticas';
import { VendaPorProduto } from '@/components/central/VendaPorProduto';
import { Skeleton } from '@/components/ui/skeleton';
import { useFoccoPeriodoQuery } from '@/hooks/useFoccoMesQuery';
import { useOticasEstoqueQuery } from '@/hooks/useOticasEstoqueQuery';
import { usePowerEstoqueQuery } from '@/hooks/usePowerEstoqueQuery';
import { NOME_EMPRESA, type EmpresaGrupo, type LocalEstoque } from '@/lib/estoqueUnificado';
import {
  dataBr,
  faturada,
  mesesDoPeriodo,
  nomeCurto,
  periodoDoAtalho,
  porRepresentante,
  reais,
  somar,
  type Periodo,
} from '@/lib/faturamentoFocco';
import { fmt } from '@/lib/formatoEstoque';

/**
 * A aba Vendas no mesmo esqueleto da aba Estoque (Erick e Fábio, 21/12/2026): UM período no
 * topo para as três empresas, os cartões, a tabela "Venda por local" com as mesmas colunas
 * para todo mundo, e embaixo o detalhe de cada empresa.
 *
 * Cada sistema manda uma coisa, e a tabela diz isso com "—" em vez de inventar: o Ciclone
 * (Focco) dá venda, notas, unidades e custo; o SSótica (Óticas) dá venda e atendimentos, por
 * mês; o Microbit (Power) dá só as lentes vendidas, por mês.
 */

const PONTO: Record<EmpresaGrupo, string> = {
  focco: 'bg-empresa-focco',
  power: 'bg-empresa-power',
  oticas: 'bg-empresa-oticas',
};

const TH = 'px-3 py-3 text-right font-semibold';
const TD = 'px-3 py-2.5 text-right tabular-nums';

const semAcento = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

interface LinhaVenda {
  chave: string;
  nome: string;
  valor: number | null;
  documentos: number | null;
  unidades: number | null;
  custo: number | null;
}

const traco = (n: number | null, f: (n: number) => string) =>
  n === null ? <span className="text-muted-foreground">—</span> : f(n);

export function VendasDoGrupo({
  ativos,
  empresas,
}: {
  ativos: LocalEstoque[];
  /** As empresas do filtro Loja, e as que ainda carregam ou falharam (para não sumirem). */
  empresas: EmpresaGrupo[];
}) {
  const [periodo, setPeriodo] = useState<Periodo>(() => periodoDoAtalho('mes-passado'));
  const temEmpresa = (e: EmpresaGrupo) => empresas.includes(e);
  const comFocco = temEmpresa('focco');
  const comOticas = temEmpresa('oticas');
  const comPower = temEmpresa('power');

  const focco = useFoccoPeriodoQuery(periodo.de, periodo.ate);
  const oticas = useOticasEstoqueQuery();
  const power = usePowerEstoqueQuery();

  // A venda do SSótica vem pelo NOME da loja; o filtro Loja tem os nomes do estoque. Com todas
  // as óticas marcadas vale tudo (inclusive nomes antigos, como "Externa Itapipoca").
  const lojasOticas = ativos.filter((l) => l.empresa === 'oticas');
  const todasOticas =
    (oticas.data?.lojas.length ?? 0) > 0 && lojasOticas.length === oticas.data?.lojas.length;
  const nomesAtivos = useMemo(
    () => new Set(lojasOticas.map((l) => semAcento(l.nome))),
    [lojasOticas]
  );
  const lojaVale = useCallback(
    (loja: string) => todasOticas || nomesAtivos.has(semAcento(loja)),
    [todasOticas, nomesAtivos]
  );

  const foccoLinhas = useMemo((): LinhaVenda[] | null => {
    const d = focco.data;
    if (!d) return null;
    return porRepresentante(d.notas, d.recebidos)
      .filter((r) => r.valor || r.notas)
      .sort((a, b) => b.valor - a.valor)
      .map((r) => ({
        chave: `focco:${r.codigo}`,
        nome: nomeCurto(r.nome),
        valor: r.valor,
        documentos: r.notas,
        unidades: r.pecas,
        custo: r.custo,
      }));
  }, [focco.data]);
  const foccoTotal = useMemo((): LinhaVenda | null => {
    const d = focco.data;
    if (!d) return null;
    const s = somar(d.notas.filter(faturada));
    return {
      chave: 'focco',
      nome: 'Focco',
      valor: s.valor,
      documentos: s.notas,
      unidades: s.pecas,
      custo: s.custo,
    };
  }, [focco.data]);

  const oticasLinhas = useMemo((): LinhaVenda[] | null => {
    const v = oticas.data?.vendas;
    if (!v) return null;
    const por = new Map<string, LinhaVenda>();
    for (const m of mesesDoPeriodo(v.meses, periodo))
      for (const [loja, x] of Object.entries(m.lojas)) {
        if (!lojaVale(loja)) continue;
        const l = por.get(loja) ?? {
          chave: `otica:${loja}`,
          nome: loja,
          valor: 0,
          documentos: 0,
          unidades: null,
          custo: null,
        };
        l.valor = (l.valor ?? 0) + x.valor;
        l.documentos = (l.documentos ?? 0) + x.vendas;
        por.set(loja, l);
      }
    return [...por.values()]
      .filter((l) => l.valor || l.documentos)
      .sort((a, b) => (b.valor ?? 0) - (a.valor ?? 0));
  }, [oticas.data, periodo, lojaVale]);

  const powerLinha = useMemo((): LinhaVenda | null => {
    const meses = power.data?.meses;
    if (!meses) return null;
    const noPeriodo = mesesDoPeriodo(meses, periodo);
    const vendidas = noPeriodo.reduce((s, m) => s + (m.vendidas ?? 0), 0);
    return {
      chave: 'power',
      nome: 'Power · Lentes',
      valor: null,
      documentos: null,
      unidades: noPeriodo.some((m) => m.vendidas !== null) ? vendidas : null,
      custo: null,
    };
  }, [power.data, periodo]);

  const soma = (ls: LinhaVenda[], campo: keyof Omit<LinhaVenda, 'chave' | 'nome'>) =>
    ls.some((l) => l[campo] !== null) ? ls.reduce((s, l) => s + (l[campo] ?? 0), 0) : null;
  const oticasTotal: LinhaVenda | null = oticasLinhas && {
    chave: 'oticas',
    nome: 'Óticas',
    valor: soma(oticasLinhas, 'valor'),
    documentos: soma(oticasLinhas, 'documentos'),
    unidades: null,
    custo: null,
  };

  const carregando =
    (comFocco && !foccoTotal && !focco.isError) ||
    (comOticas && !oticasLinhas && !oticas.isError) ||
    (comPower && !powerLinha && !power.isError);

  const totais = [comFocco && foccoTotal, comOticas && oticasTotal, comPower && powerLinha].filter(
    (x): x is LinhaVenda => !!x
  );
  const totalGeral: LinhaVenda = {
    chave: 'total',
    nome: 'Total',
    valor: soma(totais, 'valor'),
    documentos: soma(totais, 'documentos'),
    unidades: soma(totais, 'unidades'),
    custo: soma(totais, 'custo'),
  };
  const metrica = (campo: 'valor' | 'documentos' | 'unidades', f: (n: number) => string) =>
    totais
      .filter((t) => t[campo] !== null)
      .map(
        (t): MetricaCartao => ({
          valor: f(t[campo]!),
          rotulo: t.chave === 'power' ? 'Power' : t.nome,
        })
      );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FiltroPeriodo periodo={periodo} onPeriodo={setPeriodo} />
        <span className="text-sm text-muted-foreground tabular-nums">
          {dataBr(periodo.de)} a {dataBr(periodo.ate)}
        </span>
      </div>

      {/* 1 · Os números do período */}
      <div className="grid gap-3 md:grid-cols-3">
        <CartaoResumo
          icone={Receipt}
          titulo="Venda"
          tom="primario"
          numero={carregando ? null : traco(totalGeral.valor, reais)}
          metricas={carregando ? [] : metrica('valor', reais)}
          info="Focco: notas de venda do Ciclone que geram financeiro, sem as canceladas. Óticas: valor líquido de cada venda no SSótica. A Power não manda valor de venda, só as lentes vendidas."
        />
        <CartaoResumo
          icone={Hash}
          titulo="Vendas feitas"
          tom="neutro"
          numero={carregando ? null : traco(totalGeral.documentos, fmt)}
          metricas={carregando ? [] : metrica('documentos', fmt)}
          info="Focco: notas de venda. Óticas: atendimentos com venda no SSótica."
        />
        <CartaoResumo
          icone={Package}
          titulo="Unidades vendidas"
          tom="sucesso"
          numero={carregando ? null : traco(totalGeral.unidades, fmt)}
          metricas={carregando ? [] : metrica('unidades', fmt)}
          info="Focco: óculos das notas de venda. Power: lentes vendidas no Microbit. O SSótica não manda a quantidade de peças da venda."
        />
      </div>

      {/* 2 · Venda por local, as mesmas colunas para as três empresas */}
      {carregando ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : (
        <VendaPorLocal
          blocos={[
            ...(comFocco && foccoTotal
              ? [{ empresa: 'focco' as const, total: foccoTotal, linhas: foccoLinhas ?? [] }]
              : []),
            ...(comOticas && oticasTotal
              ? [{ empresa: 'oticas' as const, total: oticasTotal, linhas: oticasLinhas ?? [] }]
              : []),
            ...(comPower && powerLinha
              ? [{ empresa: 'power' as const, total: powerLinha, linhas: [] }]
              : []),
          ]}
          total={totalGeral}
        />
      )}

      {/* 3 · O que saiu, produto a produto (ponto 5 do Fábio, 22/12/2026). Só a Focco manda
          a venda por item; SSótica e Microbit exportam o total do mês. */}
      {comFocco && focco.data && <VendaPorProduto dados={focco.data} />}

      {/* 4 · O detalhe de cada empresa, no mesmo período */}
      {comFocco && (
        <Detalhe empresa="focco">
          <FaturamentoFocco periodo={periodo} onPeriodo={setPeriodo} />
        </Detalhe>
      )}
      {comOticas && oticas.data?.vendas && oticas.data.vendas.meses.length > 0 && (
        <Detalhe empresa="oticas">
          <VendaOticas vendas={oticas.data.vendas} periodo={periodo} lojaVale={lojaVale} />
        </Detalhe>
      )}
      {comPower && power.data && (
        <Detalhe empresa="power">
          <MesesPower meses={power.data.meses} />
        </Detalhe>
      )}
    </div>
  );
}

function Detalhe({ empresa, children }: { empresa: EmpresaGrupo; children: React.ReactNode }) {
  return (
    <section className="space-y-3 pt-2">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <span className={`h-3 w-3 rounded-full ${PONTO[empresa]}`} aria-hidden="true" />
        {NOME_EMPRESA[empresa]} · detalhe
      </h2>
      {children}
    </section>
  );
}

function VendaPorLocal({
  blocos,
  total,
}: {
  blocos: { empresa: EmpresaGrupo; total: LinhaVenda; linhas: LinhaVenda[] }[];
  total: LinhaVenda;
}) {
  const [abertos, setAbertos] = useState<Set<EmpresaGrupo>>(new Set(['oticas']));
  const totalValor = total.valor ?? 0;
  const pct = (n: number | null) =>
    n === null || totalValor <= 0 ? '—' : `${Math.round((n / totalValor) * 100)}%`;
  const celulas = (l: LinhaVenda, forte?: boolean) => (
    <>
      <td className={`${TD} ${forte ? 'font-bold' : 'font-semibold'}`}>{traco(l.valor, reais)}</td>
      <td className={TD}>{traco(l.documentos, fmt)}</td>
      <td className={TD}>{traco(l.unidades, fmt)}</td>
      <td className={TD}>{traco(l.custo, reais)}</td>
      <td className={`${TD} pr-4 text-muted-foreground`}>{pct(l.valor)}</td>
    </>
  );

  return (
    <CartaoResumo
      icone={MapPin}
      titulo="Venda por local"
      tom="neutro"
      info="Cada empresa com o que vendeu no período; clique na empresa para abrir os representantes (Focco) ou as lojas (Óticas). Óticas e Power fecham por mês: entra o mês inteiro que o período toca. Fatia é a parte de cada um na venda em R$."
    >
      <div className="overflow-x-auto rounded-xl border border-border/80">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3 text-left font-semibold">Local</th>
              <th className={`${TH} text-foreground`}>Venda</th>
              <th className={TH}>Vendas feitas</th>
              <th className={TH}>Unidades</th>
              <th className={TH}>Custo</th>
              <th className={`${TH} pr-4`}>Fatia</th>
            </tr>
          </thead>
          <tbody>
            {blocos.map((b) => {
              const aberto = abertos.has(b.empresa);
              const abre = b.linhas.length > 0;
              return (
                <Fragment key={b.empresa}>
                  <tr
                    onClick={() =>
                      abre &&
                      setAbertos((s) => {
                        const n = new Set(s);
                        if (n.has(b.empresa)) n.delete(b.empresa);
                        else n.add(b.empresa);
                        return n;
                      })
                    }
                    className={`border-t bg-muted/30 ${abre ? 'cursor-pointer hover:bg-muted/50' : ''}`}
                  >
                    <td className="px-4 py-2.5">
                      <span className="flex items-center gap-2 font-semibold">
                        {abre && (
                          <ChevronRight
                            className={`h-4 w-4 text-muted-foreground transition-transform ${aberto ? 'rotate-90' : ''}`}
                            aria-hidden="true"
                          />
                        )}
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${PONTO[b.empresa]}`}
                          aria-hidden="true"
                        />
                        {b.total.nome}
                        {abre && (
                          <span className="font-normal text-muted-foreground">
                            · {b.linhas.length}{' '}
                            {b.empresa === 'focco'
                              ? b.linhas.length === 1
                                ? 'representante'
                                : 'representantes'
                              : b.linhas.length === 1
                                ? 'loja'
                                : 'lojas'}
                          </span>
                        )}
                      </span>
                    </td>
                    {celulas(b.total, true)}
                  </tr>
                  {aberto &&
                    b.linhas.map((l) => (
                      <tr key={l.chave} className="border-t border-border/60 text-[13px]">
                        <td className="py-2 pl-14 pr-3">{l.nome}</td>
                        {celulas(l)}
                      </tr>
                    ))}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot className="border-t bg-muted/40 font-bold">
            <tr>
              <td className="px-4 py-3">Total</td>
              <td className={TD}>{traco(total.valor, reais)}</td>
              <td className={TD}>{traco(total.documentos, fmt)}</td>
              <td className={TD}>{traco(total.unidades, fmt)}</td>
              <td className={TD}>{traco(total.custo, reais)}</td>
              <td className={`${TD} pr-4`} />
            </tr>
          </tfoot>
        </table>
      </div>
    </CartaoResumo>
  );
}
