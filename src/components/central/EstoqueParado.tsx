import { useMemo, useState } from 'react';
import { CalendarClock, Hourglass, Package, Percent, Tag, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { CartaoResumo } from '@/components/CartaoResumo';
import { SeletorMarcas } from '@/components/SeletorMarcas';
import { FiltroSelect } from '@/components/central/FiltroSelect';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useFoccoMesQuery } from '@/hooks/useFoccoMesQuery';
import { useFoccoPecasQuery } from '@/hooks/useFoccoPecasQuery';
import { useOticasEstoqueQuery } from '@/hooks/useOticasEstoqueQuery';
import { useEstoqueExternoQuery, useEstoqueInternoQuery } from '@/hooks/usePanoramaQuery';
import { LOJA_PADRAO } from '@/lib/centralEstoque';
import {
  casaFaixa,
  FAIXAS_PARADO,
  lerDinheiro,
  lerQuantidade,
  montarParado,
  ordemParado,
  paraPromocao,
  type ItemParado,
  type ItemPromocao,
} from '@/lib/estoqueParado';
import { dataBr, reais } from '@/lib/faturamentoFocco';
import { fmt } from '@/lib/formatoEstoque';
import { imprimirRelatorio } from '@/lib/imprimir';
import { usePromocaoItens } from '@/hooks/usePromocaoItens';
import { rotuloMes } from '@/lib/movimentacaoMensal';

const TH = 'px-3 py-3 text-right font-semibold';
const TD = 'px-3 py-2.5 text-right tabular-nums';
const POR_PAGINA = 50;
/** Meses do kardex: a mesma consulta da aba Movimentação, para não ir duas vezes ao ERP. */
const MESES_FOCCO = 16;

const rotuloTipo = (t: string) =>
  t === 'OCULOS RECEITUARIO'
    ? 'Armação'
    : t === 'OCULOS SOLAR'
      ? 'Solar'
      : t
        ? t.charAt(0) + t.slice(1).toLowerCase()
        : '—';

/**
 * Aba "Parado e promoção" da Visão geral (Fábio, 22/12/2026, ponto 6).
 *
 * Em cima, o estoque da Focco pelo ANO DA COMPRA. Embaixo, cada peça em cada local com o
 * cadastro e a última venda ali, para escolher o que entra em promoção. A promoção é preparada
 * aqui (quantidade e preço por loja ou mala) com custo e margem à vista, e sai num relatório
 * para o vendedor que mostra SÓ referência, cor, quantidade e preço promocional.
 */
export function EstoqueParado() {
  const pecas = useFoccoPecasQuery();
  const deposito = useEstoqueInternoQuery({ empresas: [LOJA_PADRAO], nivel: 'produto' });
  const malas = useEstoqueExternoQuery({ nivel: 'produto' });
  const oticas = useOticasEstoqueQuery();

  const itens = useMemo(
    () =>
      montarParado({
        pecas: pecas.data?.pecas,
        vendasDesde: pecas.data?.vendas_desde,
        deposito: deposito.data,
        malas: malas.data,
        oticas: oticas.data,
      }),
    [pecas.data, deposito.data, malas.data, oticas.data]
  );
  const semDatas = !!pecas.data && pecas.data.pecas.every((p) => p.vendas === undefined);

  return (
    <div className="space-y-6">
      <PorAnoDaCompra />
      {semDatas && (
        <p className="rounded-2xl border border-warning/40 bg-warning-subtle p-4 text-sm text-warning-strong">
          O servidor do Ciclone ainda está na versão antiga, sem as datas de cadastro e de venda.
          Ele precisa ser reiniciado.
        </p>
      )}
      <CadastroEUltimaVenda
        itens={itens}
        carregando={pecas.isPending || deposito.isPending || malas.isPending || oticas.isPending}
        vendasDesde={pecas.data?.vendas_desde ?? null}
        oticasDesde={oticas.data?.ultima_venda_desde ?? null}
      />
    </div>
  );
}

// ── Estoque por ano da compra ─────────────────────────────────────────────────

function PorAnoDaCompra() {
  const consulta = useFoccoMesQuery(MESES_FOCCO);
  const [marcas, setMarcas] = useState<string[]>([]);
  const [de, setDe] = useState<string | null>(null);
  const [ate, setAte] = useState<string | null>(null);

  const idade = useMemo(() => consulta.data?.idade ?? [], [consulta.data]);
  const anos = useMemo(() => [...new Set(idade.map((x) => x.ano))].sort(), [idade]);
  const opcoesMarca = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of idade) m.set(x.marca, (m.get(x.marca) ?? 0) + x.unidades);
    return [...m].sort((a, b) => b[1] - a[1]).map(([valor, total]) => ({ valor, total }));
  }, [idade]);
  const rotuloAno = (a: string) => (a === 'sem_compra' ? 'Sem nota de compra' : a);
  const anoOk = (a: string) =>
    a === 'sem_compra' ? !de && !ate : (!de || a >= de) && (!ate || a <= ate);

  const linhas = useMemo(() => {
    const por = new Map<
      string,
      { pecas: number; unidades: number; custo: number; venda: number; comprado: number }
    >();
    for (const x of idade) {
      if (marcas.length && !marcas.includes(x.marca)) continue;
      if (!anoOk(x.ano)) continue;
      const v = por.get(x.ano) ?? { pecas: 0, unidades: 0, custo: 0, venda: 0, comprado: 0 };
      v.pecas += x.pecas;
      v.unidades += x.unidades;
      v.custo += x.custo;
      v.venda += x.venda;
      v.comprado += x.comprado ?? 0;
      por.set(x.ano, v);
    }
    return [...por].sort(([a], [b]) =>
      a === 'sem_compra' ? 1 : b === 'sem_compra' ? -1 : a.localeCompare(b)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idade, marcas, de, ate]);
  const total = linhas.reduce(
    (t, [, v]) => ({
      pecas: t.pecas + v.pecas,
      unidades: t.unidades + v.unidades,
      custo: t.custo + v.custo,
      venda: t.venda + v.venda,
    }),
    { pecas: 0, unidades: 0, custo: 0, venda: 0 }
  );
  const anosNumericos = anos.filter((a) => a !== 'sem_compra');

  return (
    <CartaoResumo
      icone={CalendarClock}
      titulo="Estoque da Focco pelo ano da compra"
      info="O estoque de hoje (depósito + malas, empresa 2, só óculos) dividido pelo ano da nota de compra. O Ciclone não diz qual unidade é de qual compra, então vale 'a primeira que entra é a primeira que sai': o que sobrou de cada referência são as compras mais recentes dela. 'Sem nota de compra' = entrou por acerto de inventário ou antes de 2021, sem ano a afirmar. 'Comprado no ano' inclui o que já saiu."
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <FiltroSelect
          rotulo="Ano de"
          valor={de}
          onValor={setDe}
          className="sm:w-40"
          opcoes={anosNumericos.map((a) => ({ valor: a, rotulo: a }))}
        />
        <FiltroSelect
          rotulo="Até"
          valor={ate}
          onValor={setAte}
          className="sm:w-36"
          opcoes={anosNumericos.filter((a) => !de || a >= de).map((a) => ({ valor: a, rotulo: a }))}
        />
        <SeletorMarcas
          opcoes={opcoesMarca}
          marcas={marcas}
          onMarcas={setMarcas}
          formatarTotal={fmt}
        />
        {(de || ate || marcas.length > 0) && (
          <Button
            variant="ghost"
            onClick={() => {
              setDe(null);
              setAte(null);
              setMarcas([]);
            }}
          >
            Limpar filtros
          </Button>
        )}
      </div>
      {consulta.isPending ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : consulta.error ? (
        <p className="text-sm text-destructive-strong">
          Não consegui ler: {consulta.error.message}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border/80">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Ano da compra</th>
                <th className={TH}>Peças</th>
                <th className={`${TH} text-foreground`}>Unidades hoje</th>
                <th className={TH}>Custo</th>
                <th className={TH}>Preço de venda</th>
                <th className={TH}>Fatia</th>
                <th className={`${TH} pr-4`}>Comprado no ano</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map(([ano, v]) => (
                <tr key={ano} className="border-t border-border/60">
                  <td className="px-4 py-2.5 font-semibold">{rotuloAno(ano)}</td>
                  <td className={TD}>{fmt(v.pecas)}</td>
                  <td className={`${TD} font-bold`}>{fmt(Math.round(v.unidades))}</td>
                  <td className={TD}>{reais(v.custo)}</td>
                  <td className={TD}>{reais(v.venda)}</td>
                  <td className={TD}>
                    {total.unidades > 0
                      ? `${Math.round((v.unidades / total.unidades) * 100)}%`
                      : '—'}
                  </td>
                  <td className={`${TD} pr-4 text-muted-foreground`}>
                    {ano === 'sem_compra' ? '—' : fmt(Math.round(v.comprado))}
                  </td>
                </tr>
              ))}
              {linhas.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                    Nada neste recorte.
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot className="border-t bg-muted/40 font-bold">
              <tr>
                <td className="px-4 py-3">Total</td>
                <td className={TD}>{fmt(total.pecas)}</td>
                <td className={TD}>{fmt(Math.round(total.unidades))}</td>
                <td className={TD}>{reais(total.custo)}</td>
                <td className={TD}>{reais(total.venda)}</td>
                <td className={TD}>100%</td>
                <td className={`${TD} pr-4`} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </CartaoResumo>
  );
}

// ── Cadastro e última venda por local ─────────────────────────────────────────

function textoVenda(i: ItemParado) {
  if (i.ultimaVenda)
    return i.ultimaVenda.length === 7 ? rotuloMes(i.ultimaVenda) : dataBr(i.ultimaVenda);
  return i.situacao === 'nunca' ? 'Nunca vendeu aqui' : 'Sem venda no histórico';
}

function CadastroEUltimaVenda({
  itens,
  carregando,
  vendasDesde,
  oticasDesde,
}: {
  itens: ItemParado[];
  carregando: boolean;
  vendasDesde: string | null;
  oticasDesde: string | null;
}) {
  const [empresa, setEmpresa] = useState<string | null>('focco');
  const [local, setLocal] = useState<string | null>(null);
  const [marcas, setMarcas] = useState<string[]>([]);
  const [tipo, setTipo] = useState<string | null>(null);
  const [faixa, setFaixa] = useState<string | null>('180');
  const [cadDe, setCadDe] = useState('');
  const [cadAte, setCadAte] = useState('');
  const [mostrar, setMostrar] = useState(POR_PAGINA);
  const { rascunho, setRascunho, pronto: promocaoPronta, noBanco } = usePromocaoItens();
  const [revisando, setRevisando] = useState(false);
  const reiniciar = () => setMostrar(POR_PAGINA);

  const daEmpresa = useMemo(
    () => itens.filter((i) => !empresa || i.empresa === empresa),
    [itens, empresa]
  );
  const opcoesLocal = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of daEmpresa) m.set(i.localId, i.local);
    return [...m]
      .map(([valor, rotulo]) => ({ valor, rotulo }))
      .sort((a, b) =>
        a.valor === 'deposito'
          ? -1
          : b.valor === 'deposito'
            ? 1
            : a.rotulo.localeCompare(b.rotulo, 'pt-BR')
      );
  }, [daEmpresa]);
  const doLocal = useMemo(
    () => daEmpresa.filter((i) => !local || i.localId === local),
    [daEmpresa, local]
  );
  const opcoesMarca = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of doLocal) m.set(i.marca, (m.get(i.marca) ?? 0) + i.unidades);
    return [...m].sort((a, b) => b[1] - a[1]).map(([valor, total]) => ({ valor, total }));
  }, [doLocal]);
  const opcoesTipo = useMemo(
    () =>
      [...new Set(doLocal.map((i) => i.tipo))]
        .sort()
        .map((t) => ({ valor: t, rotulo: rotuloTipo(t) })),
    [doLocal]
  );

  const cadastroAtivo = !!(cadDe || cadAte);
  const filtrados = useMemo(
    () =>
      doLocal
        .filter(
          (i) =>
            (marcas.length === 0 || marcas.includes(i.marca)) &&
            (!tipo || i.tipo === tipo) &&
            casaFaixa(i, faixa) &&
            (!cadastroAtivo ||
              (i.cadastro !== null &&
                (!cadDe || i.cadastro >= cadDe) &&
                (!cadAte || i.cadastro <= cadAte)))
        )
        .sort(ordemParado),
    [doLocal, marcas, tipo, faixa, cadDe, cadAte, cadastroAtivo]
  );
  // Com período de cadastro, quem não tem cadastro (Óticas) fica fora — e é contado à parte.
  const semCadastro = cadastroAtivo ? doLocal.filter((i) => i.cadastro === null).length : 0;

  const totais = useMemo(
    () => ({
      refs: new Set(filtrados.map((i) => `${i.empresa}|${i.ref}`)).size,
      unidades: filtrados.reduce((s, i) => s + i.unidades, 0),
      custo: filtrados.reduce((s, i) => s + i.custo, 0),
    }),
    [filtrados]
  );
  const porLocal = useMemo(() => {
    const m = new Map<
      string,
      { local: string; refs: Set<string>; unidades: number; custo: number }
    >();
    for (const i of filtrados) {
      const v = m.get(i.localId) ?? {
        local: i.local,
        refs: new Set<string>(),
        unidades: 0,
        custo: 0,
      };
      v.refs.add(i.ref);
      v.unidades += i.unidades;
      v.custo += i.custo;
      m.set(i.localId, v);
    }
    return [...m.values()].sort((a, b) => b.custo - a.custo);
  }, [filtrados]);

  const marcados = Object.keys(rascunho).length;
  const alternar = (i: ItemParado) => {
    const novo = { ...rascunho };
    if (novo[i.id]) delete novo[i.id];
    else novo[i.id] = paraPromocao(i);
    setRascunho(novo);
  };
  const limpar = () => {
    setLocal(null);
    setMarcas([]);
    setTipo(null);
    setFaixa(null);
    setCadDe('');
    setCadAte('');
    reiniciar();
  };

  return (
    <CartaoResumo
      icone={Hourglass}
      titulo="Cadastro e última venda em cada local"
      info={`Cada referência + cor em cada local, com a data de cadastro e a última venda NAQUELE local. Na Focco, "vendeu na mala" é a nota em que o representante é o vendedor (no Ciclone a venda dele baixa do depósito); no depósito vale qualquer venda da Focco daquela cor. O histórico de vendas começa em ${vendasDesde ? dataBr(vendasDesde) : '—'}: sem venda e com cadastro depois disso = "Nunca vendeu aqui" (dias contados do cadastro); cadastro anterior = "Sem venda no histórico" (não dá para afirmar). Nas Óticas o SSótica não tem data de cadastro e a venda é por mês, desde ${oticasDesde ? rotuloMes(oticasDesde) : '—'}. Marque as peças para montar a promoção.`}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <FiltroSelect
          rotulo="Operação"
          valor={empresa}
          onValor={(v) => {
            setEmpresa(v);
            setLocal(null);
            reiniciar();
          }}
          rotuloTodos="Todas"
          className="sm:w-44"
          opcoes={[
            { valor: 'focco', rotulo: 'Focco' },
            { valor: 'oticas', rotulo: 'Óticas' },
          ]}
        />
        <FiltroSelect
          rotulo="Local"
          valor={local}
          onValor={(v) => {
            setLocal(v);
            reiniciar();
          }}
          className="sm:w-60"
          opcoes={opcoesLocal}
        />
        <SeletorMarcas
          opcoes={opcoesMarca}
          marcas={marcas}
          onMarcas={setMarcas}
          formatarTotal={fmt}
        />
        <FiltroSelect
          rotulo="Tipo"
          valor={tipo}
          onValor={setTipo}
          className="sm:w-44"
          opcoes={opcoesTipo}
        />
        <FiltroSelect
          rotulo="Sem vender"
          valor={faixa}
          onValor={(v) => {
            setFaixa(v);
            reiniciar();
          }}
          className="sm:w-64"
          opcoes={FAIXAS_PARADO.map((f) => ({ valor: f.valor, rotulo: f.rotulo }))}
        />
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Cadastro de:</span>
          <Input
            type="date"
            value={cadDe}
            onChange={(e) => setCadDe(e.target.value)}
            className="w-44"
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Até:</span>
          <Input
            type="date"
            value={cadAte}
            onChange={(e) => setCadAte(e.target.value)}
            className="w-44"
          />
        </label>
        <Button variant="ghost" onClick={limpar}>
          Limpar filtros
        </Button>
        <div className="ml-auto">
          <Button onClick={() => setRevisando(true)} disabled={marcados === 0}>
            <Percent className="h-4 w-4" aria-hidden="true" />
            Montar promoção ({fmt(marcados)})
          </Button>
        </div>
      </div>

      {carregando && itens.length === 0 ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <CartaoResumo
              icone={Tag}
              titulo="Referências"
              numero={fmt(totais.refs)}
              frase="no recorte"
            />
            <CartaoResumo
              icone={Package}
              titulo="Unidades paradas"
              numero={fmt(totais.unidades)}
              frase="somando os locais"
            />
            <CartaoResumo
              icone={Wallet}
              titulo="Valor a custo"
              numero={reais(totais.custo)}
              frase="capital parado no recorte"
            />
          </div>

          {porLocal.length > 1 && (
            <div className="overflow-x-auto rounded-xl border border-border/80">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold">Resumo por local</th>
                    <th className={TH}>Referências</th>
                    <th className={`${TH} text-foreground`}>Unidades</th>
                    <th className={`${TH} pr-4`}>Valor a custo</th>
                  </tr>
                </thead>
                <tbody>
                  {porLocal.map((l) => (
                    <tr key={l.local} className="border-t border-border/60">
                      <td className="px-4 py-2">{l.local}</td>
                      <td className={TD}>{fmt(l.refs.size)}</td>
                      <td className={`${TD} font-bold`}>{fmt(l.unidades)}</td>
                      <td className={`${TD} pr-4`}>{reais(l.custo)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {semCadastro > 0 && (
            <p className="text-xs text-muted-foreground">
              {fmt(semCadastro)} {semCadastro === 1 ? 'peça sem' : 'peças sem'} data de cadastro
              ficaram fora do filtro de cadastro (as Óticas não informam essa data).
            </p>
          )}

          <div className="max-h-[44rem] overflow-auto rounded-xl border border-border/80">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-muted text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="w-12 px-3 py-3 text-left font-semibold">
                    <span className="sr-only">Promoção</span>
                  </th>
                  <th className="px-3 py-3 text-left font-semibold">Referência · cor</th>
                  <th className="px-3 py-3 text-left font-semibold">Local</th>
                  <th className="px-3 py-3 text-left font-semibold">Cadastro</th>
                  <th className="px-3 py-3 text-left font-semibold">Última venda aqui</th>
                  <th className={TH}>Dias sem vender</th>
                  <th className={`${TH} text-foreground`}>Unidades</th>
                  <th className={`${TH} pr-4`}>Custo</th>
                </tr>
              </thead>
              <tbody>
                {filtrados.slice(0, mostrar).map((i) => (
                  <tr key={i.id} className="border-t border-border/60 hover:bg-muted/30">
                    <td className="px-3 py-2.5">
                      <Checkbox
                        checked={!!rascunho[i.id]}
                        onCheckedChange={() => alternar(i)}
                        disabled={!promocaoPronta}
                        aria-label={`Marcar para promoção: ${i.ref} ${i.cor} em ${i.local}`}
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="font-semibold">
                        {i.ref}
                        {i.cor && <span className="font-normal"> · {i.cor}</span>}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {i.marca} · {rotuloTipo(i.tipo)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">{i.local}</td>
                    <td className="px-3 py-2.5 tabular-nums">
                      {i.cadastro ? dataBr(i.cadastro) : '—'}
                    </td>
                    <td
                      className={`px-3 py-2.5 ${i.ultimaVenda ? 'tabular-nums' : i.situacao === 'nunca' ? 'font-semibold text-warning-strong' : 'text-muted-foreground'}`}
                    >
                      {textoVenda(i)}
                    </td>
                    <td className={`${TD} font-semibold`}>
                      {i.dias === null ? '—' : fmt(i.dias)}
                      {i.situacao === 'nunca' && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          desde o cadastro
                        </span>
                      )}
                    </td>
                    <td className={`${TD} font-bold`}>{fmt(i.unidades)}</td>
                    <td className={`${TD} pr-4`}>{reais(i.custo)}</td>
                  </tr>
                ))}
                {filtrados.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                      Nada neste recorte.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {filtrados.length > mostrar && (
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => setMostrar((m) => m + POR_PAGINA)}>
                Mostrar mais {fmt(Math.min(POR_PAGINA, filtrados.length - mostrar))} de{' '}
                {fmt(filtrados.length - mostrar)}
              </Button>
            </div>
          )}
        </div>
      )}

      <RevisarPromocao
        aberto={revisando}
        onFechar={() => setRevisando(false)}
        rascunho={rascunho}
        onRascunho={setRascunho}
        noBanco={noBanco}
      />
    </CartaoResumo>
  );
}

// ── Promoção ──────────────────────────────────────────────────────────────────

function RevisarPromocao({
  aberto,
  onFechar,
  rascunho,
  onRascunho,
  noBanco,
}: {
  aberto: boolean;
  onFechar: () => void;
  rascunho: Record<string, ItemPromocao>;
  onRascunho: (r: Record<string, ItemPromocao>) => void;
  /** false = a tabela ainda não existe no banco e o rascunho fica neste navegador. */
  noBanco: boolean;
}) {
  const itens = Object.values(rascunho);
  const locais = useMemo(
    () =>
      [...new Map(itens.map((i) => [i.localId, i.local]))]
        .map(([valor, rotulo]) => ({ valor, rotulo }))
        .sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR')),
    [itens]
  );
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const local = locais.some((l) => l.valor === escolhido) ? escolhido : (locais[0]?.valor ?? null);
  const nomeLocal = locais.find((l) => l.valor === local)?.rotulo ?? '';
  const doLocal = itens
    .filter((i) => i.localId === local)
    .sort((a, b) => a.ref.localeCompare(b.ref, 'pt-BR') || a.cor.localeCompare(b.cor, 'pt-BR'));

  const editar = (id: string, campo: 'quantidade' | 'preco', valor: string) =>
    onRascunho({ ...rascunho, [id]: { ...rascunho[id], [campo]: valor } });
  const remover = (id: string) => {
    const novo = { ...rascunho };
    delete novo[id];
    onRascunho(novo);
  };

  const conta = doLocal.map((i) => {
    const q = lerQuantidade(i.quantidade, i.saldo);
    const p = lerDinheiro(i.preco);
    const custo = q === null ? null : q * i.custoUnitario;
    const venda = q === null || p === null ? null : q * p;
    return {
      i,
      q,
      p,
      custo,
      venda,
      margem: custo === null || venda === null ? null : venda - custo,
    };
  });
  const completo = conta.length > 0 && conta.every((c) => c.margem !== null);
  const tot = conta.reduce(
    (t, c) => ({
      pecas: t.pecas + (c.q ?? 0),
      custo: t.custo + (c.custo ?? 0),
      venda: t.venda + (c.venda ?? 0),
    }),
    { pecas: 0, custo: 0, venda: 0 }
  );
  const pct = (m: number, v: number) =>
    v > 0 ? `${((m / v) * 100).toFixed(1).replace('.', ',')}%` : '—';

  const gerar = () => {
    if (!completo) {
      toast.error('Preencha quantidade (até o saldo) e preço de todas as peças deste local.');
      return;
    }
    const ok = imprimirRelatorio({
      titulo: 'Produtos em promoção',
      subtitulo: `${nomeLocal} · posição de ${new Date().toLocaleDateString('pt-BR')}`,
      secoes: [
        {
          colunas: ['Referência', 'Cor', 'Quantidade', 'Preço promocional'],
          numericas: [2, 3],
          linhas: conta.map((c) => [c.i.ref, c.i.cor || '—', c.q ?? 0, reais(c.p ?? 0)]),
          total: ['Total', '', tot.pecas, ''],
        },
      ],
    });
    if (!ok)
      toast.error('O navegador bloqueou a janela do relatório. Libere pop-ups para este site.');
  };

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Promoção por loja ou mala</DialogTitle>
          <DialogDescription>
            Visão interna, com custo e margem. O relatório do vendedor sai só com referência, cor,
            quantidade e preço promocional.{' '}
            {noBanco
              ? 'A seleção é gravada sozinha e aparece para os outros gerentes.'
              : 'A seleção fica guardada neste navegador até a tabela da promoção existir no banco.'}
          </DialogDescription>
        </DialogHeader>

        {locais.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma peça marcada.</p>
        ) : (
          <div className="space-y-4">
            <FiltroSelect
              rotulo="Loja ou mala"
              valor={local}
              onValor={setEscolhido}
              semTodos
              className="sm:w-72"
              opcoes={locais}
            />
            <div className="overflow-x-auto rounded-xl border border-border/80">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-3 py-3 text-left font-semibold">Referência · cor</th>
                    <th className={TH}>Saldo</th>
                    <th className={TH}>Custo/peça</th>
                    <th className={TH}>Tabela</th>
                    <th className={TH}>Quantidade</th>
                    <th className={TH}>Preço promo</th>
                    <th className={TH}>Margem bruta</th>
                    <th className="px-3 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {conta.map(({ i, q, p, margem, venda }) => (
                    <tr key={i.id} className="border-t border-border/60">
                      <td className="px-3 py-2">
                        <span className="font-semibold">{i.ref}</span>
                        {i.cor && <span> · {i.cor}</span>}
                      </td>
                      <td className={TD}>{fmt(i.saldo)}</td>
                      <td className={TD}>{reais(i.custoUnitario)}</td>
                      <td className={TD}>{i.precoTabela ? reais(i.precoTabela) : '—'}</td>
                      <td className="px-3 py-2 text-right">
                        <Input
                          inputMode="numeric"
                          value={i.quantidade}
                          onChange={(e) => editar(i.id, 'quantidade', e.target.value)}
                          aria-label={`Quantidade em promoção de ${i.ref} ${i.cor}`}
                          aria-invalid={q === null}
                          className="ml-auto w-20 text-right tabular-nums"
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Input
                          inputMode="decimal"
                          placeholder="0,00"
                          value={i.preco}
                          onChange={(e) => editar(i.id, 'preco', e.target.value)}
                          aria-label={`Preço promocional de ${i.ref} ${i.cor}`}
                          aria-invalid={i.preco !== '' && p === null}
                          className="ml-auto w-28 text-right tabular-nums"
                        />
                      </td>
                      <td
                        className={`${TD} ${margem !== null && margem < 0 ? 'text-destructive-strong' : ''}`}
                      >
                        {margem === null || venda === null
                          ? '—'
                          : `${reais(margem)} (${pct(margem, venda)})`}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button variant="ghost" onClick={() => remover(i.id)}>
                          Tirar
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <CartaoResumo
                icone={Package}
                titulo="Custo das peças"
                numero={reais(tot.custo)}
                frase={`${fmt(tot.pecas)} peças`}
              />
              <CartaoResumo
                icone={Tag}
                titulo="Venda ao preço promocional"
                numero={completo ? reais(tot.venda) : '—'}
                frase="se todas venderem"
              />
              <CartaoResumo
                icone={Percent}
                titulo="Margem bruta"
                tom={completo && tot.venda - tot.custo < 0 ? 'alerta' : 'neutro'}
                numero={completo ? reais(tot.venda - tot.custo) : '—'}
                frase={
                  completo
                    ? `${pct(tot.venda - tot.custo, tot.venda)} sobre a venda, antes de impostos e comissão`
                    : 'preencha todos os preços'
                }
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="ghost"
                onClick={() => {
                  const novo = { ...rascunho };
                  for (const i of doLocal) delete novo[i.id];
                  onRascunho(novo);
                }}
              >
                Desmarcar este local
              </Button>
              <Button onClick={gerar}>Relatório do vendedor</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
