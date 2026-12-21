import { Fragment, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  MapPin,
  Package,
  Search,
  Tag,
  Tags,
  Wallet,
} from 'lucide-react';
import { CartaoResumo, type MetricaCartao } from '@/components/CartaoResumo';
import { SeletorMarcas } from '@/components/SeletorMarcas';
import { Segmentado, type OpcaoSegmento } from '@/components/comparativo/Segmentado';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useContextoDaTela } from '@/contexts/ChatGestorContext';
import {
  ID_MALAS,
  NOME_EMPRESA,
  porLocal,
  porMarca,
  porReferencia,
  resumir,
  type EmpresaGrupo,
  type LinhaEstoque,
  type LocalEstoque,
  type Soma,
} from '@/lib/estoqueUnificado';
import { fmt } from '@/lib/formatoEstoque';
import { reais } from '@/lib/faturamentoFocco';
import type { Fonte } from '@/lib/resumoGrupo';
import { useReferenciasDasMalas, type useEstoqueDoGrupo } from '@/hooks/useEstoqueDoGrupo';

type EstoqueDoGrupo = ReturnType<typeof useEstoqueDoGrupo>;

const EMPRESAS: EmpresaGrupo[] = ['focco', 'power', 'oticas'];

/** Ponto da empresa: cor de identidade só no ponto e na barra, nunca no texto. */
const PONTO: Record<EmpresaGrupo, string> = {
  focco: 'bg-empresa-focco',
  power: 'bg-empresa-power',
  oticas: 'bg-empresa-oticas',
};

const pct = (parte: number, total: number) =>
  total > 0 ? `${Math.round((parte / total) * 100)}%` : '—';

const doisDigitos = (n: number) => String(n).padStart(2, '0');

/** "consultado 14:05" no Ciclone (ao vivo); "21/12 07:45" nas planilhas do robô. */
function quando(f: Fonte | null) {
  if (!f) return '—';
  const q = f.quando;
  const hora = `${doisDigitos(q.getHours())}:${doisDigitos(q.getMinutes())}`;
  return f.aoVivo
    ? `agora, ${hora}`
    : `${doisDigitos(q.getDate())}/${doisDigitos(q.getMonth() + 1)} ${hora}`;
}

/** Planilha de robô com mais de 30 h: o robô falhou (o Microbit travou por licença em 13/12). */
const velha = (f: Fonte | null) =>
  !!f && !f.aoVivo && Date.now() - f.quando.getTime() > 30 * 3_600_000;

export function EstoqueGrupo({
  estoque,
  excluidos,
}: {
  estoque: EstoqueDoGrupo;
  excluidos: string[];
}) {
  const { locais, linhas, situacao } = estoque;
  const ativos = useMemo(
    () => locais.filter((l) => !excluidos.includes(l.id)),
    [locais, excluidos]
  );
  const linhasAtivas = useMemo(() => {
    const ids = new Set(ativos.map((l) => l.id));
    return linhas.filter((l) => ids.has(l.local));
  }, [linhas, ativos]);
  // Empresa escolhida que ainda não chegou: sem ela o número do resumo seria parcial.
  // Empresa que ainda não respondeu não tem local nenhum na lista, então o filtro não sabe se
  // ela vai entrar: conta como carregando. Sem isto, recarregar com um filtro guardado na
  // sessão mostrava "0 de 2" e tudo zerado até a Power e as Óticas chegarem.
  const carregando = EMPRESAS.some(
    (e) =>
      situacao[e] === 'carregando' &&
      (ativos.some((l) => l.empresa === e) || !locais.some((l) => l.empresa === e))
  );
  const fora = EMPRESAS.filter((e) => situacao[e] === 'falhou');

  const resumo = useMemo(() => resumir(linhasAtivas, ativos), [linhasAtivas, ativos]);
  const locaisTab = useMemo(() => porLocal(linhasAtivas, ativos), [linhasAtivas, ativos]);
  const marcas = useMemo(() => porMarca(linhasAtivas, ativos), [linhasAtivas, ativos]);

  // O que o chat do gestor enxerga: o mesmo resumo e a mesma tabela "Onde está" da tela.
  useContextoDaTela({
    tela: 'Visão geral › Estoque',
    tabelas: [
      {
        titulo: 'Onde está o estoque (filtro de loja aplicado)',
        colunas: ['Empresa', 'Local', 'Unidades', 'R$ a custo', 'R$ a preço de venda'],
        linhas: locaisTab.map((l) => [
          NOME_EMPRESA[l.local.empresa],
          l.local.nome,
          l.unidades,
          Math.round(l.custo),
          l.venda === null ? null : Math.round(l.venda),
        ]),
      },
      {
        titulo: 'Estoque por marca',
        colunas: [
          'Marca',
          'Referências com saldo',
          'Unidades',
          'R$ a custo',
          'R$ a preço de venda',
        ],
        linhas: marcas.map((m) => [
          m.marca,
          m.referencias,
          m.unidades,
          Math.round(m.custo),
          m.venda === null ? null : Math.round(m.venda),
        ]),
      },
    ],
    indicadores: {
      Unidades: resumo.unidades,
      'R$ a custo': Math.round(resumo.custo),
      'R$ a preço de venda': resumo.venda === null ? null : Math.round(resumo.venda),
    },
    observacoes: [
      'Só a Focco tem preço de venda (tabela do Ciclone); Power e Óticas só custo.',
      'Power: o custo vem por grupo de lente, não por grau.',
      'Óticas: só saldo positivo; cadastros com erro ficam fora da soma.',
      ...fora.map((e) => `${NOME_EMPRESA[e]} fora do ar agora.`),
    ],
  });

  return (
    <div className="space-y-6">
      {fora.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive-subtle p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-destructive-strong">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            {fora.map((e) => NOME_EMPRESA[e]).join(' e ')} fora do ar agora: os números abaixo estão
            sem {fora.length === 1 ? 'ela' : 'elas'}.
          </p>
          <Button variant="outline" onClick={estoque.tentarDeNovo}>
            Tentar de novo
          </Button>
        </div>
      )}

      <Resumo resumo={resumo} linhas={linhasAtivas} ativos={ativos} carregando={carregando} />

      <OndeEsta locais={locaisTab} total={resumo} carregando={carregando} />

      {carregando ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : (
        <PorMarcaEReferencia
          marcas={marcas}
          linhas={linhasAtivas}
          ativos={ativos}
          total={resumo.unidades}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* 1. Resumo: unidades, custo, preço de venda — a primeira linha do pedido do Fábio.           */
/* ------------------------------------------------------------------------------------------ */

function Resumo({
  resumo,
  linhas,
  ativos,
  carregando,
}: {
  resumo: ReturnType<typeof resumir>;
  linhas: LinhaEstoque[];
  ativos: LocalEstoque[];
  carregando: boolean;
}) {
  const porEmpresa: MetricaCartao[] = EMPRESAS.filter((e) =>
    ativos.some((l) => l.empresa === e)
  ).map((e) => {
    const ids = new Set(ativos.filter((l) => l.empresa === e).map((l) => l.id));
    return {
      valor: fmt(linhas.filter((l) => ids.has(l.local)).reduce((s, l) => s + l.unidades, 0)),
      rotulo: NOME_EMPRESA[e],
    };
  });
  // Quantas vezes o custo: só sobre o que tem preço de venda, senão o custo da Power e das
  // Óticas entra no divisor e a Focco parece vender abaixo do que vende.
  const custoComVenda = linhas.reduce((s, l) => s + (l.venda === null ? 0 : l.custo), 0);
  const vezes =
    resumo.venda !== null && custoComVenda > 0
      ? (resumo.venda / custoComVenda).toLocaleString('pt-BR', { maximumFractionDigits: 1 })
      : null;
  const media = resumo.unidades > 0 ? resumo.custo / resumo.unidades : 0;
  // Só as empresas filtradas: com só as Óticas, citar a Power confundia.
  const semVenda = (['power', 'oticas'] as EmpresaGrupo[])
    .filter((e) => ativos.some((l) => l.empresa === e))
    .map((e) => NOME_EMPRESA[e])
    .join(' e ');

  return (
    <div className="grid gap-3 md:grid-cols-3">
      <CartaoResumo
        icone={Package}
        titulo="Unidades em estoque"
        tom="primario"
        numero={carregando ? null : fmt(resumo.unidades)}
        frase={carregando ? undefined : `${fmt(resumo.referencias)} referências com saldo`}
        metricas={porEmpresa.length > 1 ? porEmpresa : []}
        info="Unidade é a quantidade (cada óculos ou lente). Referência é o produto distinto: o mesmo modelo em 10 unidades conta 1 referência."
      />
      <CartaoResumo
        icone={Wallet}
        titulo="A preço de custo"
        tom="neutro"
        numero={carregando ? null : reais(resumo.custo)}
        frase={carregando ? undefined : `${reais(media)} por unidade, em média`}
        info="Custo do cadastro de hoje em cada sistema: Ciclone (Focco), Microbit (Power) e SSótica (Óticas)."
      />
      <CartaoResumo
        icone={Tag}
        titulo="A preço de venda"
        tom="sucesso"
        numero={carregando ? null : resumo.venda === null ? '—' : reais(resumo.venda)}
        frase={
          carregando
            ? undefined
            : resumo.venda === null
              ? `${semVenda} ${semVenda.includes(' e ') ? 'não têm' : 'não tem'} preço de venda no sistema`
              : resumo.vendaParcial
                ? `Só a Focco · ${vezes}× o custo dela`
                : `${vezes}× o custo`
        }
        info="Preço de tabela do Ciclone, que só a Focco tem. O Microbit (Power) e o SSótica (Óticas) mandam só o custo."
      />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* 2. Onde está: cada local, agrupado por empresa; as malas abrem por dono.                    */
/* ------------------------------------------------------------------------------------------ */

const TH = 'px-3 py-3 text-right font-semibold';
const TD = 'px-3 py-2.5 text-right tabular-nums';

function Fatia({ parte, total, empresa }: { parte: number; total: number; empresa: EmpresaGrupo }) {
  const p = total > 0 ? Math.max(0, Math.min(100, (parte / total) * 100)) : 0;
  return (
    <span className="flex items-center justify-end gap-2">
      <span
        className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:block"
        aria-hidden="true"
      >
        <span
          className={`block h-full rounded-full ${PONTO[empresa]}`}
          style={{ width: `${p}%` }}
        />
      </span>
      <span className="w-9 text-right text-muted-foreground">{pct(parte, total)}</span>
    </span>
  );
}

function OndeEsta({
  locais,
  total,
  carregando,
}: {
  locais: ReturnType<typeof porLocal>;
  total: Soma;
  carregando: boolean;
}) {
  const [malasAbertas, setMalasAbertas] = useState(false);
  // Parcial seria pior que esperar: sem a Power, o depósito aparecia com 100% de fatia.
  if (carregando) {
    return <Skeleton className="h-64 rounded-2xl" />;
  }
  const empresas = EMPRESAS.filter((e) => locais.some((l) => l.local.empresa === e));

  return (
    <CartaoResumo
      icone={MapPin}
      titulo="Onde está o estoque"
      tom="neutro"
      info="Cada local com o que tem agora. A coluna Atualizado diz de quando é o número: o Ciclone é consultado na hora; Power e Óticas vêm de planilhas que um robô baixa uma vez por dia."
    >
      <div className="overflow-x-auto rounded-xl border border-border/80">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3 text-left font-semibold">Local</th>
              <th className={`${TH} text-foreground`}>Unidades</th>
              <th className={TH}>Custo</th>
              <th className={TH}>Preço de venda</th>
              <th className={TH}>Fatia</th>
              <th className={`${TH} pr-4`}>Atualizado</th>
            </tr>
          </thead>
          <tbody>
            {empresas.map((e) => {
              const daEmpresa = locais.filter((l) => l.local.empresa === e);
              const sub = daEmpresa.reduce(
                (t, l) => ({
                  unidades: t.unidades + l.unidades,
                  custo: t.custo + l.custo,
                  venda: l.venda === null ? t.venda : (t.venda ?? 0) + l.venda,
                }),
                { unidades: 0, custo: 0, venda: null as number | null }
              );
              return (
                <Fragment key={e}>
                  {/* Subtotal da empresa só quando ela tem mais de um local. */}
                  {daEmpresa.length > 1 && (
                    <tr className="border-t bg-muted/30 font-semibold">
                      <td className="px-4 py-2.5">
                        <span className="flex items-center gap-2">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${PONTO[e]}`}
                            aria-hidden="true"
                          />
                          {NOME_EMPRESA[e]}
                        </span>
                      </td>
                      <td className={TD}>{fmt(sub.unidades)}</td>
                      <td className={TD}>{reais(sub.custo)}</td>
                      <td className={TD}>{sub.venda === null ? '—' : reais(sub.venda)}</td>
                      <td className={TD}>
                        <Fatia parte={sub.unidades} total={total.unidades} empresa={e} />
                      </td>
                      <td className={`${TD} pr-4`} />
                    </tr>
                  )}
                  {daEmpresa.map((l) => {
                    const ehMalas = l.local.id === ID_MALAS && l.subs.length > 0;
                    const recuo = daEmpresa.length > 1;
                    return (
                      <Fragment key={l.local.id}>
                        <tr className="border-t border-border/60">
                          <td className={`py-2.5 pr-3 ${recuo ? 'pl-9' : 'pl-4'}`}>
                            {ehMalas ? (
                              <button
                                type="button"
                                aria-expanded={malasAbertas}
                                onClick={() => setMalasAbertas((v) => !v)}
                                className="flex items-center gap-1 font-medium hover:underline"
                              >
                                <ChevronRight
                                  className={`h-4 w-4 transition-transform ${malasAbertas ? 'rotate-90' : ''}`}
                                  aria-hidden="true"
                                />
                                {l.local.nome}
                                <span className="font-normal text-muted-foreground">
                                  · {l.subs.length} {l.subs.length === 1 ? 'mala' : 'malas'}
                                </span>
                              </button>
                            ) : (
                              <span className="flex items-center gap-2 font-medium">
                                {!recuo && (
                                  <span
                                    className={`h-2.5 w-2.5 rounded-full ${PONTO[e]}`}
                                    aria-hidden="true"
                                  />
                                )}
                                {recuo ? l.local.nome : `${NOME_EMPRESA[e]} · ${l.local.nome}`}
                              </span>
                            )}
                          </td>
                          <td
                            className={`${TD} font-bold ${l.unidades < 0 ? 'text-destructive-strong' : ''}`}
                          >
                            {fmt(l.unidades)}
                          </td>
                          <td className={TD}>{reais(l.custo)}</td>
                          <td className={TD}>{l.venda === null ? '—' : reais(l.venda)}</td>
                          <td className={TD}>
                            <Fatia parte={l.unidades} total={total.unidades} empresa={e} />
                          </td>
                          <td
                            className={`${TD} pr-4 text-xs ${
                              velha(l.local.fonte)
                                ? 'font-semibold text-warning-strong'
                                : 'text-muted-foreground'
                            }`}
                          >
                            {quando(l.local.fonte)}
                          </td>
                        </tr>
                        {ehMalas &&
                          malasAbertas &&
                          l.subs.map((m) => (
                            <tr
                              key={m.nome}
                              className="border-t border-border/40 bg-muted/20 text-[13px]"
                            >
                              <td className="py-2 pl-16 pr-3 text-muted-foreground">{m.nome}</td>
                              <td className={`${TD} py-2`}>{fmt(m.unidades)}</td>
                              <td className={`${TD} py-2`}>{reais(m.custo)}</td>
                              <td className={`${TD} py-2`}>
                                {m.venda === null ? '—' : reais(m.venda)}
                              </td>
                              <td className={`${TD} py-2`}>
                                <Fatia parte={m.unidades} total={total.unidades} empresa={e} />
                              </td>
                              <td className={`${TD} py-2 pr-4`} />
                            </tr>
                          ))}
                      </Fragment>
                    );
                  })}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot className="border-t bg-muted/40 font-bold">
            <tr>
              <td className="px-4 py-3">Total</td>
              <td className={TD}>{fmt(total.unidades)}</td>
              <td className={TD}>{reais(total.custo)}</td>
              <td className={TD}>{total.venda === null ? '—' : reais(total.venda)}</td>
              <td className={TD} />
              <td className={`${TD} pr-4`} />
            </tr>
          </tfoot>
        </table>
      </div>
    </CartaoResumo>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* 3. Marca e referência numa seção só (Erick, 21/12/2026: "uma coisa só, com filtros").      */
/*    Os filtros desta seção são DELA: o Loja do topo diz qual estoque, estes dizem o recorte  */
/*    da tabela — se marca e busca valessem para a página, o resumo mudaria sem a pessoa       */
/*    entender por quê.                                                                         */
/* ------------------------------------------------------------------------------------------ */

const POR_PAGINA = 30;

type VerPor = 'marca' | 'referencia';

const VER_POR: readonly OpcaoSegmento<VerPor>[] = [
  { valor: 'marca', rotulo: 'Por marca' },
  { valor: 'referencia', rotulo: 'Por referência' },
];

const semAcento = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

function PorMarcaEReferencia({
  marcas,
  linhas,
  ativos,
  total,
}: {
  marcas: ReturnType<typeof porMarca>;
  linhas: LinhaEstoque[];
  ativos: LocalEstoque[];
  total: number;
}) {
  const [verPor, setVerPor] = useState<VerPor>('marca');
  // As malas por produto só quando a pessoa pede referência (a consulta é a lenta).
  const malasAtivas = ativos.some((l) => l.id === ID_MALAS);
  const malasPorProduto = useReferenciasDasMalas(verPor === 'referencia' && malasAtivas, null);
  const esperandoMalas = verPor === 'referencia' && malasAtivas && malasPorProduto === null;
  const referencias = useMemo(() => {
    if (!malasAtivas || !malasPorProduto) return porReferencia(linhas, ativos);
    return porReferencia(
      [...linhas.filter((l) => l.local !== ID_MALAS), ...malasPorProduto],
      ativos
    );
  }, [linhas, ativos, malasAtivas, malasPorProduto]);
  const [escolhidas, setEscolhidas] = useState<string[]>([]);
  const [busca, setBusca] = useState('');
  const [mostrar, setMostrar] = useState(POR_PAGINA);

  const termo = semAcento(busca.trim());
  const daMarca = (m: string) => escolhidas.length === 0 || escolhidas.includes(m);

  const marcasFiltradas = useMemo(
    () => marcas.filter((m) => daMarca(m.marca) && (!termo || semAcento(m.marca).includes(termo))),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `daMarca` só lê `escolhidas`
    [marcas, escolhidas, termo]
  );
  const refsFiltradas = useMemo(
    () =>
      referencias.filter(
        (r) => daMarca(r.marca) && (!termo || semAcento(`${r.ref} ${r.nome}`).includes(termo))
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `daMarca` só lê `escolhidas`
    [referencias, escolhidas, termo]
  );

  // Clicar numa marca abre as referências dela: é a pergunta seguinte natural.
  const abrirMarca = (m: string) => {
    setEscolhidas([m]);
    setBusca('');
    setVerPor('referencia');
    setMostrar(POR_PAGINA);
  };
  const empresaDaMarca = (m: string) => referencias.find((r) => r.marca === m)?.empresa ?? 'focco';
  const quantos =
    verPor === 'marca'
      ? `${fmt(marcasFiltradas.length)} ${marcasFiltradas.length === 1 ? 'marca' : 'marcas'}`
      : `${fmt(refsFiltradas.length)} referências`;

  return (
    <CartaoResumo
      icone={Tags}
      titulo="Marcas e referências"
      tom="neutro"
      etiqueta={quantos}
      info="Por marca: o total de cada uma; clique numa marca para ver as referências dela. Por referência: cada produto distinto, do que tem mais para o que tem menos. Na Power a referência é o grupo de lente (o Microbit dá o custo por grupo, não por grau)."
    >
      {/* Filtros da seção numa linha só, acima da tabela. */}
      <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-center">
        <Segmentado<VerPor>
          nome="Ver por"
          opcoes={VER_POR}
          valor={verPor}
          onValor={(v) => {
            setVerPor(v);
            setMostrar(POR_PAGINA);
          }}
        />
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={busca}
            onChange={(e) => {
              setBusca(e.target.value);
              setMostrar(POR_PAGINA);
            }}
            placeholder={verPor === 'marca' ? 'Buscar marca' : 'Buscar referência ou nome'}
            aria-label={verPor === 'marca' ? 'Buscar marca' : 'Buscar referência ou nome'}
            className="pl-9"
          />
        </div>
        <SeletorMarcas
          opcoes={marcas.map((m) => ({ valor: m.marca }))}
          marcas={escolhidas}
          onMarcas={(m) => {
            setEscolhidas(m);
            setMostrar(POR_PAGINA);
          }}
        />
      </div>

      {esperandoMalas ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Buscando no Ciclone em que mala está cada referência (leva uns 20 segundos)…
          </p>
          <Skeleton className="h-80 rounded-xl" />
        </div>
      ) : (
        <div className="max-h-[36rem] overflow-auto rounded-xl border border-border/80">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-muted text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">
                  {verPor === 'marca' ? 'Marca' : 'Referência'}
                </th>
                <th className={TH}>{verPor === 'marca' ? 'Referências' : 'Marca'}</th>
                <th className={`${TH} text-foreground`}>Unidades</th>
                <th className={TH}>Custo</th>
                <th className={TH}>Preço de venda</th>
                <th className={`${TH} pr-4 ${verPor === 'marca' ? '' : 'text-left'}`}>
                  {verPor === 'marca' ? 'Fatia' : 'Onde está'}
                </th>
              </tr>
            </thead>
            <tbody>
              {verPor === 'marca'
                ? marcasFiltradas.map((m) => (
                    <tr key={m.marca} className="border-t border-border/60 hover:bg-muted/40">
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => abrirMarca(m.marca)}
                          className="flex items-center gap-2 text-left font-semibold hover:underline"
                        >
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${PONTO[empresaDaMarca(m.marca)]}`}
                            aria-hidden="true"
                          />
                          {m.marca}
                          <ChevronRight
                            className="h-4 w-4 text-muted-foreground"
                            aria-hidden="true"
                          />
                        </button>
                      </td>
                      <td className={`${TD} text-muted-foreground`}>{fmt(m.referencias)}</td>
                      <td
                        className={`${TD} font-bold ${m.unidades < 0 ? 'text-destructive-strong' : ''}`}
                      >
                        {fmt(m.unidades)}
                      </td>
                      <td className={TD}>{reais(m.custo)}</td>
                      <td className={TD}>{m.venda === null ? '—' : reais(m.venda)}</td>
                      <td className={`${TD} pr-4`}>
                        <Fatia parte={m.unidades} total={total} empresa={empresaDaMarca(m.marca)} />
                      </td>
                    </tr>
                  ))
                : refsFiltradas.slice(0, mostrar).map((r) => (
                    <tr key={r.chave} className="border-t border-border/60 align-top">
                      <td className="px-4 py-2.5">
                        <span className="flex items-center gap-2 font-semibold">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${PONTO[r.empresa]}`}
                            aria-hidden="true"
                          />
                          {r.empresa === 'focco' ? r.ref : r.nome}
                        </span>
                        {r.empresa === 'focco' && r.nome && (
                          <span className="block pl-4 text-xs text-muted-foreground">{r.nome}</span>
                        )}
                      </td>
                      <td className={`${TD} text-muted-foreground`}>{r.marca}</td>
                      <td
                        className={`${TD} font-bold ${r.unidades < 0 ? 'text-destructive-strong' : ''}`}
                      >
                        {fmt(r.unidades)}
                      </td>
                      <td className={TD}>{reais(r.custo)}</td>
                      <td className={TD}>{r.venda === null ? '—' : reais(r.venda)}</td>
                      <td className="px-3 py-2.5 pr-4 text-xs text-muted-foreground">
                        {r.onde.slice(0, 3).map((o, i) => (
                          <span key={o.nome} className="whitespace-nowrap">
                            {i > 0 && ' · '}
                            {o.nome}{' '}
                            <b className="tabular-nums text-foreground">{fmt(o.unidades)}</b>
                          </span>
                        ))}
                        {r.onde.length > 3 && ` · +${r.onde.length - 3}`}
                      </td>
                    </tr>
                  ))}
              {(verPor === 'marca' ? marcasFiltradas : refsFiltradas).length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                    Nada com esse filtro.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {verPor === 'referencia' && !esperandoMalas && refsFiltradas.length > mostrar && (
        <Button
          variant="outline"
          className="mt-3 w-full"
          onClick={() => setMostrar((n) => n + POR_PAGINA * 2)}
        >
          Mostrar mais ({fmt(refsFiltradas.length - mostrar)} restantes)
        </Button>
      )}
    </CartaoResumo>
  );
}
