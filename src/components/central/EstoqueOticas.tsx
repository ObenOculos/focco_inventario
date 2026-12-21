import { VendaOticas } from './VendaOticas';
import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, FileSpreadsheet, Info } from 'lucide-react';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  useOticasEstoqueQuery,
  type EstoqueOticas as Dados,
  type ProdutoOtica,
  type SaldoAConferir,
} from '@/hooks/useOticasEstoqueQuery';
import { useIsMobile } from '@/hooks/use-mobile';
import { emFalta, faltasDasOticas, naLoja, type FaltaNaLoja } from '@/lib/estoqueOticas';
import { fmt, fmtReais } from '@/lib/formatoEstoque';
import { Local, Pendencia } from './estoqueGrupoUi';

/**
 * A Visão geral das Óticas, lida das exportações do SSótica: o que temos, em qual loja e
 * onde falta o que outra loja tem.
 *
 * O produto do SSótica é genérico ("Armação Oben Acetato Masculino"), sem modelo nem cor:
 * as comparações entre lojas valem nesse nível, e a tela não promete mais que isso.
 *
 * Saldo digitado errado fica FORA do total e à vista, como os negativos da Power. Um único
 * item de Quiterianópolis tinha 3.929 unidades, quase o mesmo que as oito lojas somadas.
 */

/** A planilha é baixada toda manhã: mais velha que isto, a tarefa agendada parou. */
const DIAS_FOTO_VELHA = 2;
const RESUMIDOS = 12;
const TODAS = 'todas';

const GRUPOS = [
  { valor: 'Armações', rotulo: 'Armações' },
  { valor: 'Óculos de sol', rotulo: 'Óculos de sol' },
  { valor: 'Acessórios', rotulo: 'Acessórios' },
] as const;
type Grupo = (typeof GRUPOS)[number]['valor'];

type Quadro = 'remanejar' | 'comprar' | 'conferir';

const diaMes = (iso: string) => iso.slice(5, 10).split('-').reverse().join('/');

export function EstoqueOticas() {
  const q = useOticasEstoqueQuery();

  if (q.isPending) {
    return (
      <div className="space-y-3 rounded-2xl border bg-card p-5">
        <Skeleton className="h-10 w-48" />
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  if (q.isError) {
    if (q.error.status === 404) {
      return (
        <div className="flex items-center gap-3 rounded-2xl border bg-card p-5 text-sm text-muted-foreground">
          <FileSpreadsheet className="h-5 w-5 shrink-0" aria-hidden="true" />
          Ainda não há planilha de produtos do SSótica.
        </div>
      );
    }
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5">
        <p className="flex items-center gap-2 text-sm text-destructive-strong">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          {q.error.indisponivel ? 'Computador do escritório fora do ar.' : q.error.message}
        </p>
        <Button variant="outline" onClick={() => void q.refetch()}>
          Tentar de novo
        </Button>
      </div>
    );
  }

  return <Painel dados={q.data} />;
}

function Painel({ dados }: { dados: Dados }) {
  /** Só o recorte de loja atravessa a página: quadros, faltas e produtos seguem a escolhida. */
  const [loja, setLoja] = useState<string | null>(null);
  const [quadro, setQuadro] = useState<Quadro | null>('remanejar');

  const nomeDaLoja = useMemo(
    () => new Map(dados.lojas.map((l) => [l.codigo, l.nome] as const)),
    [dados.lojas]
  );
  const faltas = useMemo(
    () => faltasDasOticas(dados).filter((f) => !loja || f.loja === loja),
    [dados, loja]
  );
  const remanejar = faltas.filter((f) => f.outra);
  const comprar = faltas.filter((f) => !f.outra);
  const conferir = dados.a_conferir.filter((x) => !loja || x.loja === nomeDaLoja.get(loja));

  const alternar = (nova: Quadro) => setQuadro((atual) => (atual === nova ? null : nova));
  const doQuadro = quadro === 'remanejar' ? remanejar : quadro === 'comprar' ? comprar : [];
  const baseDaFalta = dados.periodo_venda
    ? 'abaixo da venda do período'
    : 'zerado que já vendeu bem';

  return (
    <>
      <Saldo dados={dados} loja={loja} onLoja={setLoja} />

      {dados.vendas && dados.vendas.meses.length > 0 && <VendaOticas vendas={dados.vendas} />}

      <section aria-labelledby="precisa-oticas" className="space-y-3">
        <h2 id="precisa-oticas" className="text-lg font-semibold">
          Precisa de você{loja && ` · ${nomeDaLoja.get(loja)}`}
        </h2>
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-3">
          <Pendencia
            numero={remanejar.length}
            titulo="Falta aqui, outra loja tem"
            apoio={baseDaFalta}
            tom="bg-primary/10 text-primary border-primary/30"
            ativo={quadro === 'remanejar'}
            onClick={() => alternar('remanejar')}
          />
          <Pendencia
            numero={comprar.length}
            titulo="Falta e nenhuma loja tem"
            apoio={baseDaFalta}
            tom="bg-destructive-subtle text-destructive-strong border-destructive/30"
            ativo={quadro === 'comprar'}
            onClick={() => alternar('comprar')}
          />
          <div className="col-span-2 grid lg:col-span-1">
            <Pendencia
              numero={conferir.length}
              titulo="Cadastros a conferir"
              apoio="a acertar no SSótica"
              tom="bg-warning-subtle text-warning-strong border-warning/30"
              ativo={quadro === 'conferir'}
              onClick={() => alternar('conferir')}
            />
          </div>
        </div>
        {quadro === 'conferir' && conferir.length > 0 && <AConferir itens={conferir} />}
        {doQuadro.length > 0 && (
          <Faltas
            key={`${quadro}-${loja}`}
            faltas={doQuadro}
            nomeDaLoja={nomeDaLoja}
            vendaRecente={dados.periodo_venda !== null}
          />
        )}
      </section>

      <Produtos dados={dados} loja={loja} />
    </>
  );
}

function Saldo({
  dados: d,
  loja,
  onLoja,
}: {
  dados: Dados;
  loja: string | null;
  onLoja: (loja: string | null) => void;
}) {
  const [explicar, setExplicar] = useState(false);
  const idade = Math.floor((Date.now() - new Date(d.foto).getTime()) / 86_400_000);
  const velha = idade > DIAS_FOTO_VELHA;
  const foraDoTotal = d.a_conferir
    .filter((x) => x.motivo === 'saldo')
    .reduce((s, x) => s + x.saldo, 0);

  return (
    <section aria-labelledby="estoque-oticas" className="space-y-4 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="estoque-oticas" className="text-lg font-semibold">
          Estoque das Óticas
        </h2>
        <span
          className={`text-xs ${velha ? 'font-semibold text-warning-strong' : 'text-muted-foreground'}`}
        >
          SSótica · {diaMes(d.foto)}
          {idade > 0 && ` · há ${idade} ${idade === 1 ? 'dia' : 'dias'}`}
        </span>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <p className="text-4xl font-extrabold tabular-nums tracking-tight">
          {fmt(d.unidades)}
          <span className="ml-2 text-base font-normal text-muted-foreground">unidades</span>
        </p>
        <p className="flex items-center gap-1 text-sm text-muted-foreground">
          A custo{' '}
          <span className="font-semibold text-foreground tabular-nums">{fmtReais(d.custo)}</span>
          <Button
            variant="ghost"
            size="iconSm"
            aria-label="O que entra no total"
            aria-expanded={explicar}
            onClick={() => setExplicar((v) => !v)}
          >
            <Info className="h-4 w-4" aria-hidden="true" />
          </Button>
        </p>
      </div>

      {explicar && (
        <div className="space-y-1.5 rounded-xl bg-muted p-4 text-sm text-muted-foreground">
          <p>
            <b className="text-foreground tabular-nums">{fmt(foraDoTotal)}</b> unidades ficam fora
            do total: são saldos altos demais e quase sem venda, com cara de erro de digitação.
            Estão em “Cadastros a conferir”, junto dos negativos.
          </p>
          <p>
            Custo do cadastro do SSótica.{' '}
            <b className="text-foreground tabular-nums">{fmt(d.sem_custo)}</b> unidades sem custo,
            ou com custo absurdo, ficam fora do valor. Lente não aparece: é sob encomenda.
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {d.grupos.map((g, i) => (
          <Local
            key={g.grupo}
            className={i === 2 ? 'col-span-2 sm:col-span-1' : ''}
            rotulo={g.grupo}
            valor={g.unidades}
            apoio={fmtReais(g.custo)}
          />
        ))}
      </div>

      <div className="space-y-2">
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-muted-foreground">Por loja</h3>
          {loja && (
            <Button variant="ghost" size="sm" onClick={() => onLoja(null)}>
              Ver todas as lojas
            </Button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {d.lojas.map((l) => (
            <button
              key={l.codigo}
              type="button"
              aria-pressed={loja === l.codigo}
              onClick={() => onLoja(loja === l.codigo ? null : l.codigo)}
              className={`rounded-2xl border p-3.5 text-left transition-colors hover:border-primary/40 ${
                loja === l.codigo ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'bg-card'
              }`}
            >
              <span className="block truncate text-sm font-semibold text-muted-foreground">
                {l.nome}
              </span>
              <span className="block text-2xl font-extrabold tabular-nums">{fmt(l.unidades)}</span>
              <span className="block text-xs text-muted-foreground">{fmtReais(l.custo)}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function Faltas({
  faltas,
  nomeDaLoja,
  vendaRecente,
}: {
  faltas: FaltaNaLoja[];
  nomeDaLoja: ReadonlyMap<string, string>;
  vendaRecente: boolean;
}) {
  const [todas, setTodas] = useState(false);
  const visiveis = todas ? faltas : faltas.slice(0, RESUMIDOS);
  return (
    <div className="space-y-1.5 rounded-2xl border bg-card p-4">
      <ul className="space-y-1.5">
        {visiveis.map((f) => (
          <li
            key={`${f.produto.codigo}|${f.loja}`}
            className="flex flex-col gap-2 rounded-xl border border-border/80 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="truncate font-semibold">{f.produto.nome}</p>
              <p className="text-xs tabular-nums text-muted-foreground">
                {nomeDaLoja.get(f.loja)} tem {fmt(f.saldo)} ·{' '}
                {vendaRecente ? 'vendeu no período' : 'já vendeu'} {fmt(f.vendeu)}
              </p>
            </div>
            {f.outra && (
              <p className="flex shrink-0 items-center gap-2 text-sm font-semibold tabular-nums">
                <span className="rounded-lg border border-success/30 bg-success-subtle px-2.5 py-1 text-success-strong">
                  {nomeDaLoja.get(f.outra.loja)} · {fmt(naLoja(f.produto, f.outra.loja).saldo)}
                </span>
                <ArrowRight className="h-4 w-4 text-muted-foreground" aria-label="para" />
                <span className="rounded-lg border border-destructive/30 bg-destructive-subtle px-2.5 py-1 text-destructive-strong">
                  {nomeDaLoja.get(f.loja)}
                </span>
              </p>
            )}
          </li>
        ))}
      </ul>
      {faltas.length > RESUMIDOS && (
        <Button variant="outline" className="w-full" onClick={() => setTodas((v) => !v)}>
          {todas ? 'Mostrar menos' : `Ver todas as ${fmt(faltas.length)}`}
        </Button>
      )}
    </div>
  );
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const fmtMes = (aaaaMm: string) => `${MESES[Number(aaaaMm.slice(5, 7)) - 1]}/${aaaaMm.slice(0, 4)}`;

/**
 * Cada item diz o que está errado, de onde veio e o que isso tira do painel (Erick,
 * 21/12/2026: "deixe claro o contexto"). Antes era só "Saldo de 3.952: comprou 3.929,
 * vendeu 3", que não dizia por que estava ali nem o que fazer.
 */
const CONTEXTO: Record<
  SaldoAConferir['motivo'],
  { rotulo: string; efeito: (x: SaldoAConferir) => string; explicar: (x: SaldoAConferir) => string }
> = {
  saldo: {
    rotulo: 'Saldo alto demais',
    explicar: (x) => {
      const l = x.lancamentos?.[0];
      const quando = l
        ? ` Entraram ${fmt(l.entrou)} de uma vez em ${fmtMes(l.mes)}: parece erro de digitação.`
        : ' Provável erro de digitação.';
      return `${fmt(x.saldo)} em estoque e só ${fmt(x.vendeu)} vendidas em toda a história.${quando}`;
    },
    efeito: (x) =>
      x.lancamentos?.length
        ? 'Fora do total de unidades e do movimento mensal.'
        : 'Fora do total de unidades.',
  },
  custo: {
    rotulo: 'Custo absurdo',
    explicar: (x) =>
      `Custo de ${fmtReais(x.custo)} por unidade no cadastro; o normal fica abaixo de R$ 300.`,
    efeito: (x) => `As ${fmt(x.saldo)} unidades contam no estoque, mas ficam fora do valor a custo.`,
  },
  negativo: {
    rotulo: 'Saldo negativo',
    explicar: (x) =>
      `Saldo de ${fmt(x.saldo)}: saiu mais do que entrou no sistema (entrada não lançada ou venda no produto errado).`,
    efeito: () => 'Fora do total; conta à parte como negativo.',
  },
};

const ORDEM_MOTIVO: SaldoAConferir['motivo'][] = ['saldo', 'custo', 'negativo'];

function AConferir({ itens }: { itens: SaldoAConferir[] }) {
  const ordenados = [...itens].sort(
    (a, b) => ORDEM_MOTIVO.indexOf(a.motivo) - ORDEM_MOTIVO.indexOf(b.motivo)
  );
  return (
    <div className="space-y-3 rounded-2xl border bg-card p-4">
      <p className="text-sm text-muted-foreground">
        Cadastros do SSótica com número que não fecha. Para o painel e o ChatGPT não somarem erro,
        eles ficam fora dos totais até serem corrigidos{' '}
        <b className="text-foreground">no próprio SSótica</b> (na loja indicada). A correção
        aparece aqui na manhã seguinte.
      </p>
      <ul className="space-y-1.5">
        {ordenados.map((x) => {
          const c = CONTEXTO[x.motivo];
          return (
            <li
              key={`${x.loja}|${x.produto}|${x.motivo}`}
              className="space-y-1 rounded-xl border border-border/80 px-3 py-2.5"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="rounded-lg bg-warning-subtle px-2 py-0.5 text-xs font-semibold text-warning-strong">
                  {c.rotulo}
                </span>
                <span className="text-sm font-semibold text-muted-foreground">{x.loja}</span>
              </div>
              <p className="font-semibold">{x.produto}</p>
              <p className="text-sm tabular-nums text-muted-foreground">{c.explicar(x)}</p>
              <p className="text-xs text-muted-foreground">{c.efeito(x)}</p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Produtos({ dados, loja }: { dados: Dados; loja: string | null }) {
  const isMobile = useIsMobile();
  const [grupo, setGrupo] = useState<Grupo>('Armações');
  const [marca, setMarca] = useState(TODAS);
  const [todos, setTodos] = useState(false);
  const comVenda = dados.periodo_venda !== null;
  const lojas = loja ? dados.lojas.filter((l) => l.codigo === loja) : dados.lojas;

  const doGrupo = useMemo(
    () => dados.produtos.filter((p) => p.grupo === grupo),
    [dados.produtos, grupo]
  );
  const marcas = useMemo(() => [...new Set(doGrupo.map((p) => p.marca))].sort(), [doGrupo]);
  const filtrados = useMemo(() => {
    const saldo = (p: ProdutoOtica) => (loja ? naLoja(p, loja).saldo : p.unidades);
    return doGrupo
      .filter((p) => (marca === TODAS || p.marca === marca) && (!loja || p.lojas[loja]))
      .sort((a, b) => saldo(b) - saldo(a));
  }, [doGrupo, marca, loja]);
  const visiveis = todos ? filtrados : filtrados.slice(0, RESUMIDOS);

  const celula = (p: ProdutoOtica, codigo: string) => {
    const s = p.lojas[codigo];
    if (!s) return { texto: '·', cor: 'text-muted-foreground' };
    return {
      texto: fmt(s.saldo),
      cor: emFalta(s, comVenda)
        ? 'bg-destructive-subtle font-semibold text-destructive-strong'
        : s.saldo === 0
          ? 'text-muted-foreground'
          : '',
    };
  };

  return (
    <section aria-labelledby="produtos-oticas" className="space-y-3 rounded-2xl border bg-card p-4">
      <h2 id="produtos-oticas" className="text-lg font-semibold">
        Onde está cada peça
      </h2>
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="max-w-full overflow-x-auto">
          <Segmentado<Grupo>
            nome="Tipo de produto"
            opcoes={GRUPOS}
            valor={grupo}
            onValor={(g) => {
              setGrupo(g);
              setMarca(TODAS); // a marca pode não existir no outro grupo
            }}
          />
        </div>
        <div className="w-full sm:w-52">
          <Select value={marca} onValueChange={setMarca}>
            <SelectTrigger aria-label="Marca">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TODAS}>Todas as marcas</SelectItem>
              {marcas.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {filtrados.length === 0 ? (
        <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
          Nenhum produto com esses filtros.
        </p>
      ) : isMobile ? (
        <ul className="space-y-1.5">
          {visiveis.map((p) => (
            <li key={p.codigo} className="space-y-2 rounded-xl border border-border/80 p-3">
              <p className="flex items-start justify-between gap-3 font-semibold">
                <span>{p.nome}</span>
                <span className="tabular-nums">
                  {fmt(loja ? naLoja(p, loja).saldo : p.unidades)}
                </span>
              </p>
              {!loja && (
                <p className="flex flex-wrap gap-1.5 text-xs tabular-nums">
                  {lojas
                    .filter((l) => p.lojas[l.codigo])
                    .map((l) => {
                      const c = celula(p, l.codigo);
                      return (
                        <span key={l.codigo} className={`rounded-lg border px-2 py-1 ${c.cor}`}>
                          {l.nome} {c.texto}
                        </span>
                      );
                    })}
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border/80">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs font-semibold text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-left">Peça</th>
                {!loja && <th className="px-3 py-3 text-right">Total</th>}
                {lojas.map((l) => (
                  <th key={l.codigo} className="px-3 py-3 text-right">
                    {l.nome}
                  </th>
                ))}
                {loja && (
                  <th className="px-3 py-3 text-right">
                    {comVenda ? 'Vendeu no período' : 'Já vendeu'}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {visiveis.map((p) => (
                <tr key={p.codigo} className="border-t border-border/60 hover:bg-muted/30">
                  <td className="px-4 py-2.5">{p.nome}</td>
                  {!loja && (
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                      {fmt(p.unidades)}
                    </td>
                  )}
                  {lojas.map((l) => {
                    const c = celula(p, l.codigo);
                    return (
                      <td key={l.codigo} className={`px-3 py-2.5 text-right tabular-nums ${c.cor}`}>
                        {c.texto}
                      </td>
                    );
                  })}
                  {loja && (
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {fmt(comVenda ? naLoja(p, loja).venda : naLoja(p, loja).vendeu)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {filtrados.length > RESUMIDOS && (
        <Button variant="outline" className="w-full" onClick={() => setTodos((v) => !v)}>
          {todos ? 'Mostrar menos' : `Ver todas as ${fmt(filtrados.length)} peças`}
        </Button>
      )}
      <p className="text-xs text-muted-foreground">
        Em vermelho:{' '}
        {comVenda ? 'saldo menor que a venda do período.' : 'zerado, e a loja já vendeu bem.'}
      </p>
    </section>
  );
}
