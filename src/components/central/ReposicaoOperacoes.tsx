import { Fragment, useMemo, useState } from 'react';
import { ArrowRightLeft, ChevronRight, PackageX, ShoppingCart, Truck } from 'lucide-react';
import { CartaoResumo } from '@/components/CartaoResumo';
import { SeletorMarcas } from '@/components/SeletorMarcas';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { FiltroSelect } from '@/components/central/FiltroSelect';
import { PecasFocco } from '@/components/central/PecasFocco';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useOticasEstoqueQuery } from '@/hooks/useOticasEstoqueQuery';
import { usePowerEstoqueQuery, type GrauPower } from '@/hooks/usePowerEstoqueQuery';
import { dataBr } from '@/lib/faturamentoFocco';
import { fmt } from '@/lib/formatoEstoque';

type Operacao = 'focco' | 'oticas' | 'power';

const TH = 'px-3 py-3 text-right font-semibold';
const TD = 'px-3 py-2.5 text-right tabular-nums';
const POR_PAGINA = 50;

/**
 * Aba "Reposição" da Visão geral (Fábio, 22/12/2026, ponto 5): o item em falta, o histórico
 * de venda e onde há saldo, antes de comprar.
 *
 *  - Focco: a tela de referências que já existia (depósito e malas, cor a cor).
 *  - Óticas: produto que vendeu numa loja e está zerado nela, com as lojas que TÊM — é o que
 *    permite avaliar transferência entre lojas antes de comprar.
 *  - Power: a falta pela grade de graus, com o alvo de 15 dias de venda, em pares.
 */
export function ReposicaoOperacoes() {
  const [operacao, setOperacao] = useState<Operacao>('focco');
  return (
    <div className="space-y-4">
      <Segmentado<Operacao>
        nome="Operação"
        opcoes={[
          { valor: 'focco', rotulo: 'Focco' },
          { valor: 'oticas', rotulo: 'Óticas' },
          { valor: 'power', rotulo: 'Power' },
        ]}
        valor={operacao}
        onValor={setOperacao}
      />
      {operacao === 'focco' && <PecasFocco />}
      {operacao === 'oticas' && <ReposicaoOticas />}
      {operacao === 'power' && <ReposicaoPower />}
    </div>
  );
}

// ── Óticas ────────────────────────────────────────────────────────────────────

interface FaltaOtica {
  chave: string;
  produto: string;
  grupo: string;
  marca: string;
  loja: string;
  lojaCodigo: string;
  saldo: number;
  vendaRecente: number;
  vendeuHistorico: number;
  /** Lojas com saldo positivo, a maior primeiro. */
  ondeTem: { loja: string; saldo: number }[];
}

function ReposicaoOticas() {
  const q = useOticasEstoqueQuery();
  const [loja, setLoja] = useState<string | null>(null);
  const [grupo, setGrupo] = useState<string | null>(null);
  const [marcas, setMarcas] = useState<string[]>([]);
  const [caminho, setCaminho] = useState<string | null>(null);
  const [mostrar, setMostrar] = useState(POR_PAGINA);

  const faltas = useMemo((): FaltaOtica[] => {
    const d = q.data;
    if (!d) return [];
    const nome = new Map(d.lojas.map((l) => [l.codigo, l.nome]));
    const saida: FaltaOtica[] = [];
    for (const p of d.produtos) {
      const ondeTem = Object.entries(p.lojas)
        .filter(([cod, s]) => nome.has(cod) && s.saldo - (s.negativo ?? 0) > 0)
        .map(([cod, s]) => ({ loja: nome.get(cod) ?? cod, saldo: s.saldo - (s.negativo ?? 0) }))
        .sort((a, b) => b.saldo - a.saldo);
      for (const [cod, s] of Object.entries(p.lojas)) {
        if (!nome.has(cod)) continue;
        const saldo = s.saldo - (s.negativo ?? 0);
        // Em falta = vendeu nesta loja (no período recente ou no histórico) e está sem saldo.
        if (saldo > 0 || (s.venda <= 0 && s.vendeu <= 0)) continue;
        saida.push({
          chave: `${p.codigo}|${cod}`,
          produto: p.nome,
          grupo: p.grupo,
          marca: p.marca.toUpperCase(),
          loja: nome.get(cod) ?? cod,
          lojaCodigo: cod,
          saldo,
          vendaRecente: s.venda,
          vendeuHistorico: s.vendeu,
          ondeTem: ondeTem.filter((o) => o.loja !== nome.get(cod)),
        });
      }
    }
    return saida.sort(
      (a, b) => b.vendaRecente - a.vendaRecente || b.vendeuHistorico - a.vendeuHistorico
    );
  }, [q.data]);

  const opcoesMarca = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of faltas) m.set(f.marca, (m.get(f.marca) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]).map(([valor, total]) => ({ valor, total }));
  }, [faltas]);
  const filtradas = faltas.filter(
    (f) =>
      (!loja || f.lojaCodigo === loja) &&
      (!grupo || f.grupo === grupo) &&
      (marcas.length === 0 || marcas.includes(f.marca)) &&
      (!caminho || (caminho === 'transferir' ? f.ondeTem.length > 0 : f.ondeTem.length === 0))
  );
  const transferiveis = filtradas.filter((f) => f.ondeTem.length > 0).length;
  const periodo = q.data?.periodo_venda;

  if (q.isPending) return <Skeleton className="h-96 rounded-2xl" />;
  if (q.error)
    return (
      <p className="text-sm text-destructive-strong">
        Não consegui ler as Óticas: {q.error.message}
      </p>
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <FiltroSelect
          rotulo="Loja em falta"
          valor={loja}
          onValor={setLoja}
          rotuloTodos="Todas"
          opcoes={(q.data?.lojas ?? [])
            .map((l) => ({ valor: l.codigo, rotulo: l.nome }))
            .sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR'))}
        />
        <FiltroSelect
          rotulo="Categoria"
          valor={grupo}
          onValor={setGrupo}
          rotuloTodos="Todas"
          opcoes={['Armações', 'Óculos de sol', 'Acessórios'].map((g) => ({ valor: g, rotulo: g }))}
        />
        <SeletorMarcas
          opcoes={opcoesMarca}
          marcas={marcas}
          onMarcas={setMarcas}
          formatarTotal={fmt}
        />
        <FiltroSelect
          rotulo="Caminho"
          valor={caminho}
          onValor={setCaminho}
          rotuloTodos="Todos"
          opcoes={[
            { valor: 'transferir', rotulo: 'Outra loja tem' },
            { valor: 'comprar', rotulo: 'Nenhuma loja tem' },
          ]}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <CartaoResumo
          icone={PackageX}
          titulo="Em falta"
          tom="atencao"
          numero={fmt(filtradas.length)}
          frase="produto × loja que vendeu e zerou"
        />
        <CartaoResumo
          icone={ArrowRightLeft}
          titulo="Outra loja tem"
          tom="primario"
          numero={fmt(transferiveis)}
          frase="avaliar transferência"
        />
        <CartaoResumo
          icone={ShoppingCart}
          titulo="Nenhuma loja tem"
          numero={fmt(filtradas.length - transferiveis)}
          frase="avaliar compra"
        />
      </div>

      <CartaoResumo
        icone={Truck}
        titulo="Produto em falta e onde tem"
        info={`Produto que vendeu na loja e está sem saldo nela. "Venda recente" é a do período ${periodo ? `${dataBr(periodo.de)} a ${dataBr(periodo.ate)}` : 'mais recente baixado do SSótica'}; "Vendeu no histórico", desde o começo da exportação. "Onde tem" lista as outras lojas com saldo: transferir antes de comprar. O SSótica identifica o produto pelo nome do cadastro, sem cor separada.`}
      >
        <div className="max-h-[44rem] overflow-auto rounded-xl border border-border/80">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-muted text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Produto</th>
                <th className="px-3 py-3 text-left font-semibold">Loja em falta</th>
                <th className={TH}>Venda recente</th>
                <th className={TH}>Vendeu no histórico</th>
                <th className="px-4 py-3 text-left font-semibold">Onde tem</th>
              </tr>
            </thead>
            <tbody>
              {filtradas.slice(0, mostrar).map((f) => (
                <tr key={f.chave} className="border-t border-border/60">
                  <td className="px-4 py-2.5">
                    <span className="font-semibold">{f.produto}</span>
                    <span className="block text-xs text-muted-foreground">
                      {f.marca} · {f.grupo}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    {f.loja}
                    {f.saldo < 0 && (
                      <span className="block text-xs text-destructive-strong">
                        saldo {fmt(f.saldo)}
                      </span>
                    )}
                  </td>
                  <td className={`${TD} font-bold`}>{fmt(f.vendaRecente)}</td>
                  <td className={TD}>{fmt(f.vendeuHistorico)}</td>
                  <td className="px-4 py-2.5">
                    {f.ondeTem.length === 0 ? (
                      <span className="text-muted-foreground">Nenhuma loja — comprar</span>
                    ) : (
                      f.ondeTem.slice(0, 3).map((o) => (
                        <span key={o.loja} className="block tabular-nums">
                          {o.loja}: <strong>{fmt(o.saldo)}</strong>
                        </span>
                      ))
                    )}
                    {f.ondeTem.length > 3 && (
                      <span className="block text-xs text-muted-foreground">
                        e mais {f.ondeTem.length - 3} lojas
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {filtradas.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                    Nada em falta neste recorte.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {filtradas.length > mostrar && (
          <div className="mt-3 flex justify-center">
            <Button variant="outline" onClick={() => setMostrar((m) => m + POR_PAGINA)}>
              Mostrar mais {fmt(Math.min(POR_PAGINA, filtradas.length - mostrar))} de{' '}
              {fmt(filtradas.length - mostrar)}
            </Button>
          </div>
        )}
      </CartaoResumo>
    </div>
  );
}

// ── Power ─────────────────────────────────────────────────────────────────────

const grau = (n: number | null) =>
  n === null ? '' : `${n > 0 ? '+' : ''}${n.toFixed(2).replace('.', ',')}`;

function ReposicaoPower() {
  const q = usePowerEstoqueQuery();
  const [grupo, setGrupo] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [aberta, setAberta] = useState<string | null>(null);

  const lentes = useMemo(() => q.data?.venda.lentes ?? [], [q.data]);
  const grupos = useMemo(() => [...new Set(lentes.map((l) => l.grupo))].sort(), [lentes]);
  const filtradas = useMemo(
    () =>
      lentes
        .filter(
          (l) =>
            (!grupo || l.grupo === grupo) &&
            (!busca.trim() || l.nome.toLowerCase().includes(busca.trim().toLowerCase())) &&
            (l.zerados > 0 || l.repor > 0)
        )
        .sort((a, b) => b.repor - a.repor || b.zerados - a.zerados),
    [lentes, grupo, busca]
  );
  const tot = filtradas.reduce(
    (t, l) => ({
      zerados: t.zerados + l.zerados,
      repor: t.repor + l.repor,
      vendeu: t.vendeu + l.vendeu30,
    }),
    { zerados: 0, repor: 0, vendeu: 0 }
  );

  if (q.isPending) return <Skeleton className="h-96 rounded-2xl" />;
  if (q.error)
    return (
      <p className="text-sm text-destructive-strong">Não consegui ler a Power: {q.error.message}</p>
    );
  const v = q.data.venda;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <FiltroSelect
          rotulo="Grupo"
          valor={grupo}
          onValor={setGrupo}
          rotuloTodos="Todos"
          opcoes={grupos.map((g) => ({ valor: g, rotulo: g }))}
        />
        <Input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar lente (ex.: 1.56 FOTO)"
          aria-label="Buscar lente"
          className="sm:w-72"
        />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <CartaoResumo
          icone={PackageX}
          titulo="Graus zerados que vendem"
          tom="atencao"
          numero={fmt(tot.zerados)}
          frase="venderam em 30 dias, saldo zero"
        />
        <CartaoResumo
          icone={ShoppingCart}
          titulo="Lentes a repor"
          tom="primario"
          numero={fmt(tot.repor)}
          frase={`para ${v.dias_de_estoque} dias de venda, em pares`}
        />
        <CartaoResumo
          icone={Truck}
          titulo="Vendidas em 30 dias"
          numero={fmt(tot.vendeu)}
          frase={`${dataBr(v.de)} a ${dataBr(v.ate)}`}
        />
      </div>
      <CartaoResumo
        icone={Truck}
        titulo="Falta pela grade de graus"
        info={`Alvo = ${v.dias_de_estoque} dias de venda (a lente leva ${v.dias_para_chegar} dias para chegar), sempre em pares. Clique na lente para ver cada grau em falta. ${v.completa ? '' : 'Falta o relatório de um dos meses da janela: a venda sai menor que a real.'}`}
      >
        <div className="max-h-[44rem] overflow-auto rounded-xl border border-border/80">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-muted text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Lente</th>
                <th className={TH}>Vendeu 30 dias</th>
                <th className={TH}>Saldo</th>
                <th className={TH}>Graus zerados</th>
                <th className={TH}>Acabando</th>
                <th className={`${TH} pr-4 text-foreground`}>Repor</th>
              </tr>
            </thead>
            <tbody>
              {filtradas.map((l) => {
                const ehAberta = aberta === l.codigo;
                const emFalta = l.graus.filter((g) => g[8] > 0 || (g[4] <= 0 && g[5] > 0));
                return (
                  <Fragment key={l.codigo}>
                    <tr
                      onClick={() => setAberta(ehAberta ? null : l.codigo)}
                      className="cursor-pointer border-t border-border/60 hover:bg-muted/40"
                    >
                      <td className="px-4 py-2.5">
                        <span className="flex items-center gap-1.5 font-semibold">
                          <ChevronRight
                            className={`h-4 w-4 transition-transform ${ehAberta ? 'rotate-90' : ''}`}
                            aria-hidden="true"
                          />
                          {l.nome}
                        </span>
                        <span className="ml-6 text-xs text-muted-foreground">{l.grupo}</span>
                      </td>
                      <td className={TD}>{fmt(l.vendeu30)}</td>
                      <td className={TD}>{fmt(l.unidades)}</td>
                      <td
                        className={`${TD} ${l.zerados ? 'font-semibold text-warning-strong' : ''}`}
                      >
                        {fmt(l.zerados)}
                      </td>
                      <td className={TD}>{fmt(l.acabando)}</td>
                      <td className={`${TD} pr-4 font-bold`}>{fmt(l.repor)}</td>
                    </tr>
                    {ehAberta && (
                      <tr className="border-t border-border/40 bg-muted/20">
                        <td colSpan={6} className="px-4 py-3">
                          <TabelaGraus graus={emFalta} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {filtradas.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                    Nenhuma lente em falta neste recorte.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </CartaoResumo>
    </div>
  );
}

function TabelaGraus({ graus }: { graus: GrauPower[] }) {
  if (graus.length === 0)
    return <p className="text-sm text-muted-foreground">Nenhum grau em falta.</p>;
  return (
    <table className="w-full text-sm">
      <thead className="text-xs uppercase tracking-wider text-muted-foreground">
        <tr>
          <th className="py-1.5 text-left font-semibold">Grau</th>
          <th className="py-1.5 text-left font-semibold">Olho</th>
          <th className="py-1.5 text-right font-semibold">Saldo</th>
          <th className="py-1.5 text-right font-semibold">Vendeu 30 dias</th>
          <th className="py-1.5 text-right font-semibold">Alvo</th>
          <th className="py-1.5 text-right font-semibold">Repor</th>
        </tr>
      </thead>
      <tbody>
        {graus.map((g) => (
          <tr key={g[0]} className="border-t border-border/40">
            <td className="py-1.5 tabular-nums">
              {grau(g[1])}{' '}
              {g[2] !== null && <span className="text-muted-foreground">/ {grau(g[2])}</span>}
            </td>
            <td className="py-1.5">{g[3] ?? '—'}</td>
            <td
              className={`py-1.5 text-right tabular-nums ${g[4] < 0 ? 'text-destructive-strong' : ''}`}
            >
              {fmt(g[4])}
            </td>
            <td className="py-1.5 text-right tabular-nums">{fmt(g[5])}</td>
            <td className="py-1.5 text-right tabular-nums">{fmt(g[7])}</td>
            <td className="py-1.5 text-right font-bold tabular-nums">{fmt(g[8])}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
