import { Fragment, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarRange,
  Check,
  ChevronRight,
  Scale,
  Wallet,
} from 'lucide-react';
import { CartaoResumo } from '@/components/CartaoResumo';
import { SeletorMarcas } from '@/components/SeletorMarcas';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { FiltroSelect } from '@/components/central/FiltroSelect';
import { MovimentoReferencia } from '@/components/central/MovimentoReferencia';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useFoccoMesQuery } from '@/hooks/useFoccoMesQuery';
import { useOticasEstoqueQuery, useOticasMovimentoQuery } from '@/hooks/useOticasEstoqueQuery';
import { usePowerEstoqueQuery } from '@/hooks/usePowerEstoqueQuery';
import { reais } from '@/lib/faturamentoFocco';
import { fmt } from '@/lib/formatoEstoque';
import {
  CATEGORIAS_OTICAS,
  diferenca,
  LUGAR_DEPOSITO,
  LUGAR_MALAS,
  movimentoFocco,
  movimentoOticas,
  movimentoPower,
  rotuloMes,
  somaRs,
  somaUn,
  type LinhaMotivo,
  type MesMovimento,
} from '@/lib/movimentacaoMensal';

type Operacao = 'focco' | 'oticas' | 'power';

/** Meses do kardex da Focco: a empresa 2 começa em set/2025. */
const MESES_FOCCO = 16;

const TH = 'px-3 py-3 text-right font-semibold';
const TD = 'px-3 py-2.5 text-right tabular-nums align-top';

/** Unidades em cima, R$ embaixo: as duas leituras do Fábio na mesma célula. */
function Celula({ un, rs, sinal }: { un: number; rs: number | null; sinal?: '+' | '−' | '±' }) {
  const prefixo = (n: number) =>
    sinal === '±' ? (n > 0 ? '+' : n < 0 ? '−' : '') : n ? (sinal ?? '') : '';
  const abs = (n: number) => (sinal ? Math.abs(n) : n);
  return (
    <>
      <span className="block font-semibold">
        {prefixo(un)}
        {fmt(Math.round(abs(un)))}
      </span>
      <span className="block text-xs text-muted-foreground">
        {rs === null ? '—' : `${prefixo(rs)}${reais(abs(rs))}`}
      </span>
    </>
  );
}

/**
 * Aba "Movimentação" da Visão geral (Fábio, 22/12/2026, ponto 3, e o PDF das Óticas de 21/12):
 * escolher os meses e conferir, mês a mês, inicial + entradas − saídas ± ajustes = final, e se
 * o final de um mês é a abertura do seguinte. Clicar no mês abre de onde veio e para onde foi.
 */
export function MovimentacaoMensal() {
  const [operacao, setOperacao] = useState<Operacao>('focco');
  const [lugar, setLugar] = useState<string | null>(null);
  const [marcas, setMarcas] = useState<string[]>([]);
  const [loja, setLoja] = useState<string | null>(null);
  const [categoria, setCategoria] = useState<string | null>(null);
  const [de, setDe] = useState<string | null>(null);
  const [ate, setAte] = useState<string | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);

  const focco = useFoccoMesQuery(MESES_FOCCO);
  const oticas = useOticasEstoqueQuery();
  const oticasMov = useOticasMovimentoQuery(operacao === 'oticas');
  const power = usePowerEstoqueQuery();

  const todos = useMemo((): MesMovimento[] | null => {
    if (operacao === 'focco')
      return focco.data ? movimentoFocco(focco.data, { lugar, marcas }) : null;
    if (operacao === 'oticas')
      return oticas.data && oticasMov.data
        ? movimentoOticas(oticas.data, oticasMov.data, {
            lojas: loja ? [loja] : [],
            grupo: categoria,
          })
        : null;
    return power.data ? movimentoPower(power.data) : null;
  }, [
    operacao,
    focco.data,
    oticas.data,
    oticasMov.data,
    power.data,
    lugar,
    marcas,
    loja,
    categoria,
  ]);

  const carregando =
    operacao === 'focco'
      ? focco.isPending
      : operacao === 'oticas'
        ? oticas.isPending || oticasMov.isPending
        : power.isPending;
  const erro =
    operacao === 'focco'
      ? focco.error
      : operacao === 'oticas'
        ? (oticas.error ?? oticasMov.error)
        : power.error;
  const gatewayAntigo =
    operacao === 'focco' && !!focco.data && focco.data.meses.every((m) => !m.fluxo);

  const mesesDisponiveis = useMemo(() => (todos ?? []).map((m) => m.mes), [todos]);
  // De/Até fora da lista (trocou de operação) voltam ao padrão: os últimos 6 meses.
  const ultimo = mesesDisponiveis[mesesDisponiveis.length - 1] ?? null;
  const padraoDe = mesesDisponiveis[Math.max(0, mesesDisponiveis.length - 6)] ?? null;
  const deEf = de && mesesDisponiveis.includes(de) ? de : padraoDe;
  const ateEf = ate && mesesDisponiveis.includes(ate) ? ate : ultimo;
  const visiveis = useMemo(
    () => (todos ?? []).filter((m) => (!deEf || m.mes >= deEf) && (!ateEf || m.mes <= ateEf)),
    [todos, deEf, ateEf]
  );

  const opcoesMarca = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of focco.data?.hoje_marcas ?? [])
      if (!x.sem_cor) m.set(x.marca, (m.get(x.marca) ?? 0) + x.liquido);
    return [...m].sort((a, b) => b[1] - a[1]).map(([valor, total]) => ({ valor, total }));
  }, [focco.data]);

  const atalho = (n: number | 'ano' | 'tudo') => {
    if (!ultimo) return;
    if (n === 'tudo') {
      setDe(mesesDisponiveis[0]);
    } else if (n === 'ano') {
      setDe(mesesDisponiveis.find((m) => m.startsWith(ultimo.slice(0, 4))) ?? mesesDisponiveis[0]);
    } else {
      setDe(mesesDisponiveis[Math.max(0, mesesDisponiveis.length - n)]);
    }
    setAte(ultimo);
  };

  const periodo = useMemo(() => {
    if (visiveis.length === 0) return null;
    const juntar = (f: (m: MesMovimento) => LinhaMotivo[]) => visiveis.flatMap(f);
    return {
      inicial: visiveis[0].inicial,
      entradas: juntar((m) => m.entradas),
      saidas: juntar((m) => m.saidas),
      ajustes: juntar((m) => m.ajustes),
      final: visiveis[visiveis.length - 1].final,
    };
  }, [visiveis]);

  const trocarOperacao = (o: Operacao) => {
    setOperacao(o);
    setAberto(null);
    setDe(null);
    setAte(null);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Segmentado<Operacao>
          nome="Operação"
          opcoes={[
            { valor: 'focco', rotulo: 'Focco' },
            { valor: 'oticas', rotulo: 'Óticas' },
            { valor: 'power', rotulo: 'Power' },
          ]}
          valor={operacao}
          onValor={trocarOperacao}
        />
        {operacao === 'focco' && (
          <>
            <FiltroSelect
              rotulo="Local"
              valor={lugar}
              onValor={setLugar}
              rotuloTodos="Depósito + malas"
              opcoes={[
                { valor: LUGAR_DEPOSITO, rotulo: 'Depósito' },
                { valor: LUGAR_MALAS, rotulo: 'Malas' },
              ]}
            />
            <SeletorMarcas
              opcoes={opcoesMarca}
              marcas={marcas}
              onMarcas={setMarcas}
              formatarTotal={fmt}
            />
          </>
        )}
        {operacao === 'oticas' && (
          <>
            <FiltroSelect
              rotulo="Loja"
              valor={loja}
              onValor={setLoja}
              rotuloTodos="Todas"
              opcoes={(oticas.data?.lojas ?? [])
                .map((l) => ({ valor: l.codigo, rotulo: l.nome }))
                .sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR'))}
            />
            <FiltroSelect
              rotulo="Categoria"
              valor={categoria}
              onValor={setCategoria}
              rotuloTodos="Todas"
              opcoes={CATEGORIAS_OTICAS.map((c) => ({ valor: c, rotulo: c }))}
            />
          </>
        )}
      </div>

      {/* Período: De / Até, com atalhos ao lado (padrão das telas do Fábio). */}
      <div className="flex flex-wrap items-center gap-2">
        <FiltroSelect
          rotulo="De"
          valor={deEf}
          onValor={(v) => setDe(v)}
          semTodos
          className="sm:w-40"
          opcoes={mesesDisponiveis.map((m) => ({ valor: m, rotulo: rotuloMes(m) }))}
        />
        <FiltroSelect
          rotulo="Até"
          valor={ateEf}
          onValor={(v) => setAte(v)}
          semTodos
          className="sm:w-40"
          opcoes={mesesDisponiveis
            .filter((m) => !deEf || m >= deEf)
            .map((m) => ({ valor: m, rotulo: rotuloMes(m) }))}
        />
        <Button variant="ghost" onClick={() => atalho(3)}>
          Últimos 3 meses
        </Button>
        <Button variant="ghost" onClick={() => atalho('ano')}>
          No ano
        </Button>
        <Button variant="ghost" onClick={() => atalho('tudo')}>
          Tudo
        </Button>
      </div>

      {erro ? (
        <p className="rounded-2xl border border-destructive/40 bg-destructive-subtle p-4 text-sm text-destructive-strong">
          Não consegui ler a movimentação: {erro.message}
        </p>
      ) : gatewayAntigo ? (
        <p className="rounded-2xl border border-warning/40 bg-warning-subtle p-4 text-sm text-warning-strong">
          O servidor do Ciclone ainda está na versão antiga, sem o detalhe por local. Ele precisa
          ser reiniciado para esta tela aparecer.
        </p>
      ) : carregando || !periodo ? (
        carregando ? (
          <Skeleton className="h-96 rounded-2xl" />
        ) : (
          <p className="text-sm text-muted-foreground">Sem movimento para mostrar.</p>
        )
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <CartaoResumo
              icone={CalendarRange}
              titulo={`Começou ${rotuloMes(visiveis[0].mes)}`}
              numero={fmt(Math.round(periodo.inicial.un))}
              frase={
                periodo.inicial.rs === null ? 'unidades' : `${reais(periodo.inicial.rs)} a custo`
              }
            />
            <CartaoResumo
              icone={ArrowDownRight}
              titulo="Entrou"
              tom="sucesso"
              numero={fmt(Math.round(somaUn(periodo.entradas)))}
              frase={rsFrase(somaRs(periodo.entradas))}
            />
            <CartaoResumo
              icone={ArrowUpRight}
              titulo="Saiu"
              tom="atencao"
              numero={fmt(Math.round(somaUn(periodo.saidas)))}
              frase={rsFrase(somaRs(periodo.saidas))}
            />
            <CartaoResumo
              icone={Wallet}
              titulo={
                visiveis[visiveis.length - 1].parcial
                  ? 'Saldo agora'
                  : `Terminou ${rotuloMes(visiveis[visiveis.length - 1].mes)}`
              }
              numero={fmt(Math.round(periodo.final.un))}
              frase={periodo.final.rs === null ? 'unidades' : `${reais(periodo.final.rs)} a custo`}
            />
          </div>

          <CartaoResumo
            icone={Scale}
            titulo="Mês a mês"
            info={infoDaOperacao(operacao)}
            etiqueta={visiveis[0].reconstruido ? 'saldo inicial calculado' : 'kardex do Ciclone'}
          >
            <div className="overflow-x-auto rounded-xl border border-border/80">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold">Mês</th>
                    <th className={TH}>Saldo inicial</th>
                    <th className={TH}>Entradas</th>
                    <th className={TH}>Saídas</th>
                    <th className={TH}>Ajustes</th>
                    <th className={`${TH} text-foreground`}>Saldo final</th>
                    <th className="px-4 py-3 text-left font-semibold">Fechamento</th>
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map((m, i) => {
                    const proximo = (todos ?? []).find((x) => x.mes > m.mes);
                    const ehAberto = aberto === m.mes;
                    return (
                      <Fragment key={m.mes}>
                        <tr
                          onClick={() => setAberto(ehAberto ? null : m.mes)}
                          className={`cursor-pointer border-t border-border/60 hover:bg-muted/40 ${i % 2 ? 'bg-muted/10' : ''}`}
                        >
                          <td className="px-4 py-2.5 align-top">
                            <span className="flex items-center gap-1.5 font-semibold">
                              <ChevronRight
                                className={`h-4 w-4 transition-transform ${ehAberto ? 'rotate-90' : ''}`}
                                aria-hidden="true"
                              />
                              {rotuloMes(m.mes)}
                            </span>
                            {m.parcial && (
                              <span className="ml-6 text-xs text-muted-foreground">
                                em andamento
                              </span>
                            )}
                          </td>
                          <td className={TD}>
                            <Celula {...m.inicial} />
                          </td>
                          <td className={TD}>
                            <Celula un={somaUn(m.entradas)} rs={somaRs(m.entradas)} sinal="+" />
                          </td>
                          <td className={TD}>
                            <Celula un={somaUn(m.saidas)} rs={somaRs(m.saidas)} sinal="−" />
                          </td>
                          <td className={TD}>
                            <Celula un={somaUn(m.ajustes)} rs={somaRs(m.ajustes)} sinal="±" />
                          </td>
                          <td className={`${TD} font-bold`}>
                            <Celula {...m.final} />
                          </td>
                          <td className="px-4 py-2.5 align-top">
                            <Fechamento m={m} proximo={proximo} />
                          </td>
                        </tr>
                        {ehAberto && (
                          <tr className="border-t border-border/40 bg-muted/20">
                            <td colSpan={7} className="px-4 py-3">
                              <Composicao m={m} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
                <tfoot className="border-t bg-muted/40 font-bold">
                  <tr>
                    <td className="px-4 py-3 align-top">
                      Período
                      <span className="block text-xs font-normal text-muted-foreground">
                        {rotuloMes(visiveis[0].mes)} a{' '}
                        {rotuloMes(visiveis[visiveis.length - 1].mes)}
                      </span>
                    </td>
                    <td className={TD}>
                      <Celula {...periodo.inicial} />
                    </td>
                    <td className={TD}>
                      <Celula
                        un={somaUn(periodo.entradas)}
                        rs={somaRs(periodo.entradas)}
                        sinal="+"
                      />
                    </td>
                    <td className={TD}>
                      <Celula un={somaUn(periodo.saidas)} rs={somaRs(periodo.saidas)} sinal="−" />
                    </td>
                    <td className={TD}>
                      <Celula un={somaUn(periodo.ajustes)} rs={somaRs(periodo.ajustes)} sinal="±" />
                    </td>
                    <td className={TD}>
                      <Celula {...periodo.final} />
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </CartaoResumo>

          <ComposicaoPeriodo
            titulo={`De onde veio e para onde foi · ${rotuloMes(visiveis[0].mes)} a ${rotuloMes(visiveis[visiveis.length - 1].mes)}`}
            entradas={periodo.entradas}
            saidas={periodo.saidas}
            ajustes={periodo.ajustes}
          />

          {/* O linha a linha de uma referência nos mesmos meses (ponto 3: data, motivo,
              origem, destino e documento de cada movimento). */}
          {operacao === 'focco' && deEf && ateEf && <MovimentoReferencia de={deEf} ate={ateEf} />}
        </>
      )}
    </div>
  );
}

const rsFrase = (rs: number | null) => (rs === null ? 'unidades' : `${reais(rs)} a custo`);

function infoDaOperacao(o: Operacao) {
  if (o === 'focco')
    return 'Do kardex do Ciclone, só óculos e só a empresa 2 (depósito e malas). Saldo inicial + entradas − saídas ± ajustes = saldo final, e o final de um mês é o inicial do seguinte. Em "Depósito + malas", a remessa e o retorno não aparecem: a peça só mudou de lugar. No Ciclone a venda do representante baixa do DEPÓSITO; a mala do sistema só muda por remessa, retorno e ajuste. A conta de cada mala com as vendas do representante está no Extrato da mala (aba Malas). Ajustes = acerto de inventário, nota que só mexeu na mala e diferença de custo de nota cancelada.';
  if (o === 'oticas')
    return 'Do SSótica: entradas = compras e saídas = vendas de cada mês, a custo de hoje. O SSótica não dá o saldo de cada fim de mês: o saldo final do mês atual é a posição de hoje e os anteriores são calculados para trás. Transferência entre lojas e acerto de inventário não aparecem como compra nem venda; ficam embutidos no saldo inicial calculado. Só produto ativo, saldo positivo.';
  return 'Do Microbit: lentes compradas e vendidas por mês (sem serviço). O saldo final do mês atual é a planilha de estoque de hoje (só graus com saldo positivo); os anteriores são calculados para trás. O Microbit não dá custo por movimento, então os reais aparecem só no saldo de hoje. Mês sem relatório interrompe a conta.';
}

function Fechamento({ m, proximo }: { m: MesMovimento; proximo?: MesMovimento }) {
  const dif = Math.round(diferenca(m));
  if (dif !== 0)
    return (
      <span className="text-xs font-semibold text-destructive-strong">
        Não fecha: {dif > 0 ? '+' : ''}
        {fmt(dif)}
      </span>
    );
  if (m.parcial) return <span className="text-xs text-muted-foreground">Fecha no fim do mês</span>;
  const abre = proximo && Math.round(proximo.inicial.un) === Math.round(m.final.un);
  return (
    <span className="flex items-center gap-1 text-xs font-semibold text-success-strong">
      <Check className="h-3.5 w-3.5" aria-hidden="true" />
      {proximo ? (abre ? `Abre ${rotuloMes(proximo.mes)}` : 'Fecha') : 'Fecha'}
    </span>
  );
}

function ListaMotivos({
  titulo,
  linhas,
  sinal,
}: {
  titulo: string;
  linhas: LinhaMotivo[];
  sinal: '+' | '−' | '±';
}) {
  // O mesmo motivo de vários meses vira uma linha só no período.
  const juntas = useMemo(() => {
    const por = new Map<string, LinhaMotivo>();
    for (const l of linhas) {
      const k = `${l.motivo}|${l.origem}|${l.destino}`;
      const x = por.get(k);
      if (x) {
        x.un += l.un;
        x.rs = x.rs === null || l.rs === null ? null : x.rs + l.rs;
      } else por.set(k, { ...l });
    }
    return [...por.values()].sort((a, b) => Math.abs(b.un) - Math.abs(a.un));
  }, [linhas]);
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {titulo}
      </p>
      {juntas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nada.</p>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {juntas.map((l) => (
              <tr
                key={`${l.motivo}|${l.origem}|${l.destino}`}
                className="border-t border-border/40"
              >
                <td className="py-1.5 pr-2">
                  <span className="font-medium">{l.motivo}</span>
                  <span className="block text-xs text-muted-foreground">
                    {l.origem} → {l.destino}
                  </span>
                </td>
                <td className="py-1.5 text-right align-top tabular-nums">
                  <Celula un={l.un} rs={l.rs} sinal={sinal} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Composicao({ m }: { m: MesMovimento }) {
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <ListaMotivos titulo="Entradas" linhas={m.entradas} sinal="+" />
      <ListaMotivos titulo="Saídas" linhas={m.saidas} sinal="−" />
      <ListaMotivos titulo="Ajustes" linhas={m.ajustes} sinal="±" />
    </div>
  );
}

function ComposicaoPeriodo({
  titulo,
  entradas,
  saidas,
  ajustes,
}: {
  titulo: string;
  entradas: LinhaMotivo[];
  saidas: LinhaMotivo[];
  ajustes: LinhaMotivo[];
}) {
  return (
    <CartaoResumo
      icone={Scale}
      titulo={titulo}
      info="Cada motivo do período com a origem e o destino. Para ver cada movimento de uma referência, com data e documento, use o quadro Movimento de uma referência logo abaixo; para cada mala, o Extrato da mala."
    >
      <div className="grid gap-4 md:grid-cols-3">
        <ListaMotivos titulo="Entradas" linhas={entradas} sinal="+" />
        <ListaMotivos titulo="Saídas" linhas={saidas} sinal="−" />
        <ListaMotivos titulo="Ajustes" linhas={ajustes} sinal="±" />
      </div>
    </CartaoResumo>
  );
}
