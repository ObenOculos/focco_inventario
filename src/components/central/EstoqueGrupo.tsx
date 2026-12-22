import { Fragment, useMemo, useState, type ReactNode } from 'react';

type Agrupar = 'local' | 'categoria';
import {
  AlertTriangle,
  ChevronRight,
  MapPin,
  Package,
  Search,
  Tag,
  Tags,
  Wallet,
  X,
} from 'lucide-react';
import { CartaoResumo, DicaInfo, type MetricaCartao } from '@/components/CartaoResumo';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useContextoDaTela } from '@/contexts/ChatGestorContext';
import {
  arvoreEstoque,
  contarPecas,
  empresaDoLocal,
  grupoDoLocal,
  GRUPOS_LOCAL,
  type GrupoLocal,
  ID_DEPOSITO,
  ID_MALAS,
  ID_POWER,
  NIVEIS_ESTOQUE,
  somar,
  type NoEstoque,
  NOME_EMPRESA,
  porLocal,
  porMarca,
  porReferencia,
  resumir,
  type EmpresaGrupo,
  type LinhaEstoque,
  type LocalEstoque,
  type Soma,
  ROTULO_EMPRESA_FONTE,
} from '@/lib/estoqueUnificado';
import { fmt } from '@/lib/formatoEstoque';
import { nomeCurto, reais } from '@/lib/faturamentoFocco';
import type { Fonte } from '@/lib/resumoGrupo';
import type { useEstoqueDoGrupo } from '@/hooks/useEstoqueDoGrupo';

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
  onSoLocal,
  filtroLoja,
}: {
  estoque: EstoqueDoGrupo;
  excluidos: string[];
  /** O filtro Loja, dentro da seção (Erick, 22/12/2026); vale também para os cartões. */
  filtroLoja: ReactNode;
  /** Deixa só este local no filtro Loja da página (clique em "Onde está o estoque"). */
  onSoLocal: (id: string) => void;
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

  // Peças por empresa: produtos DISTINTOS, então não é a soma das lojas (o mesmo modelo em
  // duas óticas conta uma peça).
  const pecasEmpresa = useMemo(() => {
    const empresaDe = empresaDoLocal(ativos);
    const r = {} as Record<EmpresaGrupo, { pecas: number; incompleto: boolean }>;
    for (const e of EMPRESAS) {
      const p = contarPecas(
        linhasAtivas.filter((l) => empresaDe(l.local) === e),
        empresaDe
      );
      r[e] = { pecas: p.pecas, incompleto: p.incompleto };
    }
    return r;
  }, [linhasAtivas, ativos]);
  const [agrupar, setAgrupar] = useState<Agrupar>('local');
  /**
   * A mala aberta na visão Categoria (Erick, 22/12/2026): clicar na mala mostra marca › tipo ›
   * grupo dela. O Sistema × Teórico × Inventário saiu daqui: mora na aba "Malas e contagens".
   */
  const [malaEscolhida, setMalaEscolhida] = useState<{ codigo: string; nome: string } | null>(null);
  const linhasCategoria = useMemo(
    () =>
      malaEscolhida
        ? linhasAtivas.filter(
            (l) => l.local === ID_MALAS && String(l.subCodigo) === malaEscolhida.codigo
          )
        : linhasAtivas,
    [linhasAtivas, malaEscolhida]
  );
  const marcasFocco = useMemo(() => colunasDeMarca(linhasAtivas), [linhasAtivas]);
  const seletor = (
    <div className="flex flex-wrap items-center gap-2">
      {filtroLoja}
      <Segmentado<Agrupar>
        nome="Agrupar por"
        opcoes={[
          { valor: 'local', rotulo: 'Local' },
          { valor: 'categoria', rotulo: 'Categoria' },
        ]}
        valor={agrupar}
        onValor={(v) => {
          setAgrupar(v);
          if (v === 'local') setMalaEscolhida(null);
        }}
      />
      {agrupar === 'categoria' && malaEscolhida && (
        <Button variant="outline" onClick={() => setMalaEscolhida(null)}>
          Mala: {nomeCurto(malaEscolhida.nome)}
          <X className="ml-1 h-4 w-4" aria-hidden="true" />
          <span className="sr-only">Tirar o filtro de mala</span>
        </Button>
      )}
    </div>
  );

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

      {/* Uma tabela só (Erick, 22/12/2026): "Onde está" e "Por categoria" separadas mostravam
          os mesmos totais em dois quadros e confundiam. O seletor muda só o agrupamento. */}
      {agrupar === 'local' ? (
        <OndeEsta
          locais={locaisTab}
          total={resumo}
          pecasEmpresa={pecasEmpresa}
          carregando={carregando}
          onLocal={onSoLocal}
          onMala={(m) => {
            setMalaEscolhida(m);
            setAgrupar('categoria');
          }}
          seletor={seletor}
          linhas={linhasAtivas}
          marcas={marcasFocco}
        />
      ) : carregando ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : (
        <EstoquePorCategoria
          key={malaEscolhida?.codigo ?? 'todas'}
          linhas={linhasCategoria}
          ativos={ativos}
          seletor={seletor}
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

/** Peças com "…" enquanto as malas não chegam por produto: um número menor enganaria. */
function Pecas({ n, incompleto }: { n: number; incompleto: boolean }) {
  return incompleto ? (
    <span className="text-muted-foreground" title="Buscando no Ciclone as referências das malas">
      …
    </span>
  ) : (
    <>{fmt(n)}</>
  );
}

/**
 * Unidades; negativo em vermelho com a explicação no ⓘ. Sem ela, "POPULAR −170" parecia erro
 * do app (tela de 21/12/2026), quando é saldo negativo no Ciclone a acertar lá.
 */
function Unidades({ n }: { n: number }) {
  if (n >= 0) return <>{fmt(n)}</>;
  return (
    <span className="inline-flex items-center justify-end gap-1 text-destructive-strong">
      {fmt(n)}
      <DicaInfo>
        Saldo negativo no sistema: saiu mais do que entrou. É cadastro a acertar no Ciclone, não
        estoque de verdade.
      </DicaInfo>
    </span>
  );
}

/** As coleções da Focco com mais unidades viram colunas; o resto soma em "Outras". */
const COLUNAS_MARCA = 4;

function colunasDeMarca(linhas: LinhaEstoque[]): string[] {
  const por = new Map<string, number>();
  for (const l of linhas) {
    if (l.local !== ID_DEPOSITO && l.local !== ID_MALAS) continue;
    por.set(l.marca, (por.get(l.marca) ?? 0) + Math.max(0, l.unidades));
  }
  return [...por]
    .filter(([m]) => m && m !== 'SEM MARCA')
    .sort((a, b) => b[1] - a[1])
    .slice(0, COLUNAS_MARCA)
    .map(([m]) => m);
}

/** Unidades por marca de cada empresa, local, mala e do total, nas chaves que a tabela usa. */
function marcasPorLugar(linhas: LinhaEstoque[], marcas: string[]) {
  const por = new Map<string, Record<string, number>>();
  const somar = (chave: string, marca: string, n: number) => {
    const v = por.get(chave) ?? {};
    v[marca] = (v[marca] ?? 0) + n;
    por.set(chave, v);
  };
  const empresaDe = (local: string) =>
    local === ID_DEPOSITO || local === ID_MALAS ? 'focco' : local === ID_POWER ? 'power' : 'oticas';
  for (const l of linhas) {
    const m = marcas.includes(l.marca) ? l.marca : OUTRAS;
    somar('total', m, l.unidades);
    somar(`empresa:${empresaDe(l.local)}`, m, l.unidades);
    somar(`local:${l.local}`, m, l.unidades);
    if (l.sub) somar(`mala:${l.sub}`, m, l.unidades);
  }
  return por;
}
const OUTRAS = '__outras__';

function CelulasMarca({
  valores,
  marcas,
  py = 'py-2.5',
}: {
  valores: Record<string, number> | undefined;
  marcas: string[];
  py?: string;
}) {
  return (
    <>
      {[...marcas, OUTRAS].map((m, i) => {
        const n = valores?.[m] ?? 0;
        return (
          <td
            key={m}
            className={`${TD} ${py} ${i === 0 ? 'border-l border-border/60' : ''} ${
              m === OUTRAS ? 'border-r border-border/60' : ''
            } ${n === 0 ? 'text-muted-foreground/60' : ''}`}
          >
            {n === 0 ? '—' : <Unidades n={n} />}
          </td>
        );
      })}
    </>
  );
}

function OndeEsta({
  locais,
  total,
  pecasEmpresa,
  carregando,
  onLocal,
  onMala,
  seletor,
  linhas,
  marcas,
}: {
  seletor: ReactNode;
  /** As linhas do filtro Loja: dão as unidades de cada marca em cada local. */
  linhas: LinhaEstoque[];
  /** As colunas de marca (as da Focco, das que têm mais unidades), sem "Outras". */
  marcas: string[];
  locais: ReturnType<typeof porLocal>;
  total: Soma & { referencias: number };
  pecasEmpresa: Record<EmpresaGrupo, { pecas: number; incompleto: boolean }>;
  carregando: boolean;
  /** Clicar num local deixa só ele no filtro Loja da página. */
  onLocal: (id: string) => void;
  /** Clicar numa mala abre a visão Categoria só dela. */
  onMala: (mala: { codigo: string; nome: string }) => void;
}) {
  const [malasAbertas, setMalasAbertas] = useState(false);
  const porMarcaDe = useMemo(() => marcasPorLugar(linhas, marcas), [linhas, marcas]);
  const [fechadas, setFechadas] = useState<Set<EmpresaGrupo>>(new Set());
  const alternarEmpresa = (e: EmpresaGrupo) =>
    setFechadas((s) => {
      const n = new Set(s);
      if (n.has(e)) n.delete(e);
      else n.add(e);
      return n;
    });
  // Parcial seria pior que esperar: sem a Power, o depósito aparecia com 100% de fatia.
  if (carregando) {
    return <Skeleton className="h-64 rounded-2xl" />;
  }
  const empresas = EMPRESAS.filter((e) => locais.some((l) => l.local.empresa === e));
  const totalIncompleto = locais.some((l) => l.pecasIncompleto);

  return (
    <CartaoResumo
      icone={MapPin}
      titulo="Estoque"
      tom="neutro"
      info="Por Local: cada empresa (com o sistema de onde vem o número), e dentro dela cada local com o que tem agora. Clique na empresa para abrir ou fechar. Peças são os produtos diferentes; unidades, a quantidade. As colunas de marca são as coleções da Focco, em unidades; o resto (marcas das Óticas, lentes da Power) fica em Outras. Clique num local para ver só ele na página inteira; clique num representante para ver a mala dele por marca, tipo e grupo. Sistema × Teórico × Inventário fica na aba Malas e contagens. A coluna Atualizado diz de quando é o número: o Ciclone é consultado na hora; Power e Óticas vêm de planilhas que um robô baixa uma vez por dia."
    >
      <div className="mb-3">{seletor}</div>
      <div className="overflow-x-auto rounded-xl border border-border/80">
        <table className={TABELA_GRADE}>
          <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3 text-left font-semibold">Empresa › Local</th>
              <th className={TH}>Peças</th>
              <th className={`${TH} text-foreground`}>Unidades</th>
              <th className={TH}>Custo</th>
              <th className={TH}>Preço de venda</th>
              {marcas.map((m, i) => (
                <th key={m} className={`${TH} ${i === 0 ? 'border-l border-border/60' : ''}`}>
                  {m}
                </th>
              ))}
              <th className={`${TH} border-r border-border/60`}>Outras</th>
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
                  {/* A empresa sempre com linha própria: o sistema de onde vem o número e a
                      data da posição ficam nela, e ela abre e fecha os locais. */}
                  <tr
                    onClick={() => alternarEmpresa(e)}
                    className="cursor-pointer border-t bg-muted/30 font-semibold hover:bg-muted/50"
                  >
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        aria-expanded={!fechadas.has(e)}
                        className="flex items-center gap-2 text-left"
                      >
                        <ChevronRight
                          className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${fechadas.has(e) ? '' : 'rotate-90'}`}
                          aria-hidden="true"
                        />
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${PONTO[e]}`}
                          aria-hidden="true"
                        />
                        {ROTULO_EMPRESA_FONTE[e]}
                        <span className="font-normal text-muted-foreground">
                          · {daEmpresa.length} {daEmpresa.length === 1 ? 'local' : 'locais'}
                        </span>
                      </button>
                    </td>
                    <td className={TD}>
                      <Pecas n={pecasEmpresa[e].pecas} incompleto={pecasEmpresa[e].incompleto} />
                    </td>
                    <td className={TD}>
                      <Unidades n={sub.unidades} />
                    </td>
                    <td className={TD}>{reais(sub.custo)}</td>
                    <td className={TD}>{sub.venda === null ? '—' : reais(sub.venda)}</td>
                    <CelulasMarca valores={porMarcaDe.get(`empresa:${e}`)} marcas={marcas} />
                    <td
                      className={`${TD} pr-4 text-xs font-normal ${
                        velha(daEmpresa[0].local.fonte)
                          ? 'font-semibold text-warning-strong'
                          : 'text-muted-foreground'
                      }`}
                    >
                      {quando(daEmpresa[0].local.fonte)}
                    </td>
                  </tr>
                  {!fechadas.has(e) &&
                    daEmpresa.map((l) => {
                      const ehMalas = l.local.id === ID_MALAS && l.subs.length > 0;
                      return (
                        <Fragment key={l.local.id}>
                          <tr
                            onClick={() => onLocal(l.local.id)}
                            title="Ver só este local na página"
                            className="cursor-pointer border-t border-border/60 hover:bg-muted/40"
                          >
                            <td className="py-2.5 pl-10 pr-3">
                              {ehMalas ? (
                                <button
                                  type="button"
                                  aria-expanded={malasAbertas}
                                  aria-label={`${malasAbertas ? 'Fechar' : 'Abrir'} as malas por representante`}
                                  onClick={(ev) => {
                                    // A seta abre a lista; o resto da linha filtra a página.
                                    ev.stopPropagation();
                                    setMalasAbertas((v) => !v);
                                  }}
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
                                  {l.local.nome}
                                </span>
                              )}
                            </td>
                            <td className={TD}>
                              <Pecas n={l.pecas} incompleto={l.pecasIncompleto} />
                            </td>
                            <td className={`${TD} font-bold`}>
                              <Unidades n={l.unidades} />
                            </td>
                            <td className={TD}>{reais(l.custo)}</td>
                            <td className={TD}>{l.venda === null ? '—' : reais(l.venda)}</td>
                            <CelulasMarca
                              valores={porMarcaDe.get(`local:${l.local.id}`)}
                              marcas={marcas}
                            />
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
                                onClick={() =>
                                  m.codigo != null &&
                                  onMala({ codigo: String(m.codigo), nome: m.nome })
                                }
                                title="Ver esta mala por marca, tipo e grupo"
                                className="cursor-pointer border-t border-border/40 bg-muted/20 text-[13px] hover:bg-muted/50"
                              >
                                <td className="py-2 pl-16 pr-3 text-muted-foreground">{m.nome}</td>
                                <td className={`${TD} py-2`}>
                                  <Pecas n={m.pecas} incompleto={m.pecasIncompleto} />
                                </td>
                                <td className={`${TD} py-2`}>
                                  <Unidades n={m.unidades} />
                                </td>
                                <td className={`${TD} py-2`}>{reais(m.custo)}</td>
                                <td className={`${TD} py-2`}>
                                  {m.venda === null ? '—' : reais(m.venda)}
                                </td>
                                <CelulasMarca
                                  valores={porMarcaDe.get(`mala:${m.nome}`)}
                                  marcas={marcas}
                                  py="py-2"
                                />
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
              <td className={TD}>
                <Pecas n={total.referencias} incompleto={totalIncompleto} />
              </td>
              <td className={TD}>{fmt(total.unidades)}</td>
              <td className={TD}>{reais(total.custo)}</td>
              <td className={TD}>{total.venda === null ? '—' : reais(total.venda)}</td>
              <CelulasMarca valores={porMarcaDe.get('total')} marcas={marcas} />
              <td className={`${TD} pr-4`} />
            </tr>
          </tfoot>
        </table>
      </div>
    </CartaoResumo>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* 3. O estoque nas categorias do sistema: Marca › Tipo › Subtipo › Grupo e as referências.    */
/*    O local é o filtro Loja do topo (um filtro de local só — Erick, 21/12/2026); aqui fica    */
/*    só a busca. "Onde está" em COLUNAS numéricas (Depósito, Malas, Óticas, Power): o Fábio    */
/*    compara número em coluna de bate-pronto, texto corrido ele tem de ler.                    */
/* ------------------------------------------------------------------------------------------ */

/** Tabela com linha entre as colunas (Erick, 22/12/2026): com as marcas lado a lado, o número
 *  se perdia entre colunas vizinhas. */
const TABELA_GRADE =
  'w-full text-sm [&_td+td]:border-l [&_td+td]:border-border/50 [&_th+th]:border-l [&_th+th]:border-border/50';

const POR_PAGINA = 30;
const RECUO = ['pl-4', 'pl-9', 'pl-14', 'pl-[4.75rem]', 'pl-24'];

const semAcento = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/** "OCULOS RECEITUARIO" → "Oculos receituario": caixa alta inteira cansa numa árvore longa. */
const nomeCategoria = (v: string) => v.charAt(0) + v.slice(1).toLowerCase();

function Pontos({ empresas }: { empresas: EmpresaGrupo[] }) {
  return (
    <span className="flex shrink-0 gap-0.5" aria-hidden="true">
      {empresas.map((e) => (
        <span key={e} className={`h-2 w-2 rounded-full ${PONTO[e]}`} />
      ))}
    </span>
  );
}

function EstoquePorCategoria({
  linhas,
  ativos,
  seletor,
}: {
  linhas: LinhaEstoque[];
  ativos: LocalEstoque[];
  seletor: ReactNode;
}) {
  const [abertos, setAbertos] = useState<Set<string>>(() => new Set());
  const [busca, setBusca] = useState('');
  const [mostrar, setMostrar] = useState(POR_PAGINA);
  const termo = semAcento(busca.trim());

  const completa = useMemo(() => arvoreEstoque(linhas, ativos), [linhas, ativos]);
  // Uma empresa só (o filtro Loja, ou uma mala): a linha dela repetia o Total do rodapé.
  // A árvore começa direto na Marca (Erick, 22/12/2026).
  const semEmpresa = completa.length === 1 && completa[0].filhos.length > 0;
  const arvore = semEmpresa ? completa[0].filhos : completa;
  const total = useMemo(() => somar(linhas), [linhas]);
  const totalPecas = useMemo(() => contarPecas(linhas, empresaDoLocal(ativos)), [linhas, ativos]);
  const porGrupoTotal = useMemo(() => {
    const g: Record<GrupoLocal, number> = { deposito: 0, malas: 0, oticas: 0, power: 0 };
    for (const l of linhas) g[grupoDoLocal(l.local)] += l.unidades;
    return g;
  }, [linhas]);
  // As colunas de "onde está" só quando há DOIS lugares com saldo: com um só, a coluna dele
  // repetia a de Unidades e as outras ficavam em traço.
  const comSaldo = GRUPOS_LOCAL.filter(
    (g) => ativos.some((l) => grupoDoLocal(l.id) === g.chave) && porGrupoTotal[g.chave] !== 0
  );
  const colunas = comSaldo.length > 1 ? comSaldo : [];
  const achadas = useMemo(
    () =>
      termo
        ? porReferencia(linhas, ativos).filter((r) =>
            semAcento(`${r.ref} ${r.nome} ${r.marca}`).includes(termo)
          )
        : [],
    [termo, linhas, ativos]
  );

  const alternar = (k: string) =>
    setAbertos((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const nColunas = 5 + colunas.length;

  return (
    <CartaoResumo
      icone={Tags}
      titulo="Estoque"
      tom="neutro"
      etiqueta={
        termo
          ? `${fmt(achadas.length)} ${achadas.length === 1 ? 'referência' : 'referências'}`
          : semEmpresa
            ? `${fmt(arvore.length)} ${arvore.length === 1 ? 'marca' : 'marcas'}`
            : `${fmt(arvore.length)} ${arvore.length === 1 ? 'empresa' : 'empresas'}`
      }
      info="Primeiro a empresa e o sistema de onde vem o número; dentro dela, as categorias do sistema: Marca › Tipo › Subtipo › Grupo, e as referências dentro do grupo. Clique numa linha para abrir a seguinte. As Óticas só têm marca e tipo (Armações = Óculos receituário; Óculos de sol = Óculos solar). Na Power a peça é o grupo de lente: o Microbit dá o custo por grupo, não por grau. Com uma empresa só, a árvore começa na Marca; as colunas de onde está só aparecem quando há mais de um lugar com saldo. Para ver um local só, use o filtro Loja."
    >
      <div className="mb-3">{seletor}</div>
      <div className="relative mb-3">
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
          placeholder="Buscar referência (ex.: OB1108)"
          aria-label="Buscar referência"
          className="pl-9"
        />
      </div>

      <div className="max-h-[40rem] overflow-auto rounded-xl border border-border/80">
        <table className={TABELA_GRADE}>
          <thead className="sticky top-0 z-10 bg-muted text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3 text-left font-semibold">
                {termo
                  ? 'Referência'
                  : [
                      ...(semEmpresa ? [] : ['Empresa']),
                      ...NIVEIS_ESTOQUE.map((n) => n.rotulo),
                    ].join(' › ')}
              </th>
              <th className={TH}>Peças</th>
              <th className={`${TH} text-foreground`}>Unidades</th>
              <th className={TH}>Custo</th>
              <th className={TH}>Preço de venda</th>
              {colunas.map((c, i) => (
                <th
                  key={c.chave}
                  className={`${TH} ${i === 0 ? 'border-l border-border/60' : ''} ${
                    i === colunas.length - 1 ? 'pr-4' : ''
                  }`}
                >
                  {c.rotulo}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {termo
              ? achadas
                  .slice(0, mostrar)
                  .map((r) => (
                    <LinhaReferenciaEstoque
                      key={r.chave}
                      r={r}
                      recuo="pl-4"
                      colunas={colunas}
                      comMarca
                    />
                  ))
              : arvore.map((no) => (
                  <RamoEstoque
                    key={no.chave}
                    no={no}
                    nivel={0}
                    abertos={abertos}
                    onAlternar={alternar}
                    colunas={colunas}
                  />
                ))}
            {(termo ? achadas.length : arvore.length) === 0 && (
              <tr>
                <td colSpan={nColunas} className="px-4 py-8 text-center text-muted-foreground">
                  {termo ? 'Nenhuma referência com essa busca.' : 'Nada nas lojas escolhidas.'}
                </td>
              </tr>
            )}
          </tbody>
          {!termo && (
            <tfoot className="border-t bg-muted/40 font-bold">
              <tr>
                <td className="px-4 py-3">Total</td>
                <td className={TD}>
                  <Pecas n={totalPecas.pecas} incompleto={totalPecas.incompleto} />
                </td>
                <td className={TD}>{fmt(total.unidades)}</td>
                <td className={TD}>{reais(total.custo)}</td>
                <td className={TD}>{total.venda === null ? '—' : reais(total.venda)}</td>
                {colunas.map((c, i) => (
                  <td
                    key={c.chave}
                    className={`${TD} ${i === 0 ? 'border-l border-border/60' : ''} ${
                      i === colunas.length - 1 ? 'pr-4' : ''
                    }`}
                  >
                    {fmt(porGrupoTotal[c.chave])}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {termo && achadas.length > mostrar && (
        <Button
          variant="outline"
          className="mt-3 w-full"
          onClick={() => setMostrar((n) => n + POR_PAGINA * 2)}
        >
          Mostrar mais ({fmt(achadas.length - mostrar)} restantes)
        </Button>
      )}
    </CartaoResumo>
  );
}

/** As células de Depósito · Malas · Óticas · Power; zero vira traço para o olho achar o número. */
function CelulasDeLocal({
  porGrupo,
  colunas,
  py = 'py-2.5',
}: {
  porGrupo: Partial<Record<GrupoLocal, number>>;
  colunas: typeof GRUPOS_LOCAL;
  py?: string;
}) {
  return (
    <>
      {colunas.map((c, i) => {
        const n = porGrupo[c.chave] ?? 0;
        return (
          <td
            key={c.chave}
            className={`${TD} ${py} ${i === 0 ? 'border-l border-border/60' : ''} ${
              i === colunas.length - 1 ? 'pr-4' : ''
            } ${n === 0 ? 'text-muted-foreground/60' : ''}`}
          >
            {n === 0 ? '—' : <Unidades n={n} />}
          </td>
        );
      })}
    </>
  );
}

function RamoEstoque({
  no,
  nivel,
  abertos,
  onAlternar,
  colunas,
}: {
  no: NoEstoque;
  nivel: number;
  abertos: Set<string>;
  onAlternar: (k: string) => void;
  colunas: typeof GRUPOS_LOCAL;
}) {
  const aberto = abertos.has(no.chave);
  const [mostrar, setMostrar] = useState(POR_PAGINA);
  const recuoFilho = RECUO[Math.min(nivel + 1, RECUO.length - 1)];
  return (
    <>
      <tr
        onClick={() => onAlternar(no.chave)}
        className={`cursor-pointer border-t border-border/60 hover:bg-muted/40 ${
          nivel === 0 ? '' : 'text-[13px]'
        }`}
      >
        <td className={`py-2.5 pr-3 ${RECUO[Math.min(nivel, RECUO.length - 1)]}`}>
          <button
            type="button"
            aria-expanded={aberto}
            className={`flex items-center gap-1.5 text-left ${nivel === 0 ? 'font-semibold' : 'font-medium'}`}
          >
            <ChevronRight
              className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${aberto ? 'rotate-90' : ''}`}
              aria-hidden="true"
            />
            {nivel === 0 && <Pontos empresas={no.empresas} />}
            <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              {no.rotulo}
            </span>
            {nivel <= 1 ? no.valor : nomeCategoria(no.valor)}
          </button>
        </td>
        <td className={TD}>
          <Pecas n={no.pecas} incompleto={no.pecasIncompleto} />
        </td>
        <td className={`${TD} ${nivel === 0 ? 'font-bold' : 'font-semibold'}`}>
          <Unidades n={no.unidades} />
        </td>
        <td className={TD}>{reais(no.custo)}</td>
        <td className={TD}>{no.venda === null ? '—' : reais(no.venda)}</td>
        <CelulasDeLocal porGrupo={no.porGrupo} colunas={colunas} />
      </tr>
      {aberto && (
        <>
          {no.filhos.map((f) => (
            <RamoEstoque
              key={f.chave}
              no={f}
              nivel={nivel + 1}
              abertos={abertos}
              onAlternar={onAlternar}
              colunas={colunas}
            />
          ))}
          {/* Malas ainda por categoria não dizem a referência: avisar em vez de mostrar uma
              lista que parece completa e não é. */}
          {no.filhos.length === 0 && no.pecasIncompleto && (
            <tr className="border-t border-border/40 bg-muted/20">
              <td
                colSpan={5 + colunas.length}
                className={`py-2.5 pr-3 text-xs text-muted-foreground ${recuoFilho}`}
              >
                Buscando no Ciclone as referências das malas (leva uns 20 segundos)…
              </td>
            </tr>
          )}
          {no.referencias.slice(0, mostrar).map((r) => (
            <LinhaReferenciaEstoque key={r.chave} r={r} recuo={recuoFilho} colunas={colunas} />
          ))}
          {no.referencias.length > mostrar && (
            <tr className="border-t border-border/40">
              <td colSpan={5 + colunas.length} className="px-4 py-2">
                <Button variant="ghost" size="sm" onClick={() => setMostrar((n) => n + 60)}>
                  Mostrar mais {fmt(no.referencias.length - mostrar)} referências
                </Button>
              </td>
            </tr>
          )}
        </>
      )}
    </>
  );
}

function LinhaReferenciaEstoque({
  r,
  recuo,
  colunas,
  comMarca,
}: {
  r: ReturnType<typeof porReferencia>[number];
  recuo: string;
  colunas: typeof GRUPOS_LOCAL;
  /** Na busca a linha está fora da árvore: diz de que marca é. */
  comMarca?: boolean;
}) {
  return (
    <tr className="border-t border-border/40 bg-muted/20 align-top text-[13px]">
      <td className={`py-2 pr-3 ${recuo}`}>
        <span className="flex items-center gap-2 font-medium">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${PONTO[r.empresa]}`}
            aria-hidden="true"
          />
          <span className="tabular-nums">{r.empresa === 'focco' ? r.ref : r.nome}</span>
        </span>
        {(r.empresa === 'focco' && r.nome) || comMarca ? (
          <span className="block pl-4 text-xs text-muted-foreground">
            {[r.empresa === 'focco' ? r.nome : '', comMarca ? r.marca : '']
              .filter(Boolean)
              .join(' · ')}
          </span>
        ) : null}
      </td>
      <td className={`${TD} py-2 text-muted-foreground`}>1</td>
      <td className={`${TD} py-2 font-semibold`}>
        <Unidades n={r.unidades} />
      </td>
      <td className={`${TD} py-2`}>{reais(r.custo)}</td>
      <td className={`${TD} py-2`}>{r.venda === null ? '—' : reais(r.venda)}</td>
      <CelulasDeLocal porGrupo={r.porGrupo} colunas={colunas} py="py-2" />
    </tr>
  );
}
