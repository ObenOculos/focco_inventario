import { useMemo, useState, type ReactNode } from 'react';
import { differenceInCalendarDays } from 'date-fns';
import { AlertTriangle, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { CabecalhoOrdenavel } from '@/components/CabecalhoOrdenavel';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { DetalheFaturamento, type Detalhe } from '@/components/central/DetalheFaturamento';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  useFoccoMesQuery,
  useFoccoPeriodoQuery,
  type MesFocco as Mes,
  type NotaFocco,
} from '@/hooks/useFoccoMesQuery';
import { alternarOrdem, type Ordenacao } from '@/lib/ordenacao';
import { fmt } from '@/lib/formatoEstoque';
import {
  ATALHOS,
  FORMAS,
  FORMAS_FORA,
  atalhoDe,
  dataBr,
  faturada,
  nomeCurto,
  pctCusto,
  periodoDoAtalho,
  periodoDoMes,
  porRepresentante,
  reais,
  somar,
  somarRecebido,
  type Atalho,
  type LinhaRepresentante,
  type Periodo,
} from '@/lib/faturamentoFocco';

/**
 * Faturamento da Focco: quanto vendeu, a que custo, quantas peças, quanto entrou de
 * dinheiro, e como foi faturado.
 *
 * Pedidos de 12/12/2026 (o número do Ciclone no lugar da planilha "Resumo Gerencial") e de
 * 14/12/2026: blocos em cima e gráfico embaixo, filtro de datas, recebimento ao lado do
 * faturamento, custo × venda × peças em todo número, e o detalhe num modal ao clicar.
 *
 * Os números saem da lista de notas e títulos do período (`/focco/periodo`), somada aqui:
 * filtrar por representante ou forma não volta ao Ciclone. O gráfico é o mês a mês
 * (`/focco/mes`), que traz venda e recebido por representante: com um escolhido, a seção
 * INTEIRA (blocos, formas, gráfico e tabela) fala só dele — pedido do Erick, 14/12/2026.
 */

const NOMES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const curto = (mes: string) => NOMES[Number(mes.slice(5, 7)) - 1];

/** Sentinela do Select: o Radix trata `''` como "sem valor". */
const TODOS = 'todos';
/** O gateway recusa mais que isso: é o teto de uma consulta que ainda volta rápido. */
const MAX_DIAS = 400;

export function FaturamentoFocco() {
  const [periodo, setPeriodo] = useState<Periodo>(() => periodoDoAtalho('mes-passado'));
  const [representante, setRepresentante] = useState<number | null>(null);
  const [detalhe, setDetalhe] = useState<Detalhe | null>(null);
  const [explicar, setExplicar] = useState(false);

  const consulta = useFoccoPeriodoQuery(periodo.de, periodo.ate);
  const meses = useFoccoMesQuery();

  const dados = useMemo(() => {
    const d = consulta.data;
    if (!d) return null;
    const notas = representante === null ? d.notas : d.notas.filter((n) => n[4] === representante);
    const recebidos =
      representante === null ? d.recebidos : d.recebidos.filter((r) => r[3] === representante);
    const faturadas = notas.filter(faturada);
    return {
      notas,
      faturadas,
      soma: somar(faturadas),
      dinheiro: recebidos.filter((r) => r[6]),
      semDinheiro: recebidos.filter((r) => !r[6]),
      canceladas: notas.filter((n) => n[7]),
      representantes: porRepresentante(d.notas, d.recebidos),
    };
  }, [consulta.data, representante]);

  const nomeDoRepresentante = (codigo: number) =>
    nomeCurto(dados?.representantes.find((r) => r.codigo === codigo)?.nome ?? `Vendedor ${codigo}`);
  const quem = representante === null ? '' : ` · ${nomeDoRepresentante(representante)}`;
  const textoPeriodo = `${dataBr(periodo.de)} a ${dataBr(periodo.ate)}`;

  const abrirNotas = (titulo: string, notas: NotaFocco[]) =>
    setDetalhe({ tipo: 'notas', titulo, descricao: `${textoPeriodo}${quem}`, notas });

  return (
    <section
      aria-labelledby="faturamento-focco"
      className="space-y-5 rounded-2xl border bg-card p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex items-center gap-1">
          <h2 id="faturamento-focco" className="text-lg font-semibold">
            Faturamento
          </h2>
          <Button
            variant="ghost"
            size="iconSm"
            aria-label="O que entra em cada número"
            aria-expanded={explicar}
            onClick={() => setExplicar((v) => !v)}
          >
            <Info className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        <p className="text-sm text-muted-foreground tabular-nums">{textoPeriodo}</p>
      </div>

      {explicar && <Explicacao />}

      <Filtros
        periodo={periodo}
        onPeriodo={setPeriodo}
        representante={representante}
        onRepresentante={setRepresentante}
        representantes={dados?.representantes ?? []}
      />

      {consulta.isError && !consulta.data ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-destructive-subtle p-4">
          <p className="flex items-center gap-2 text-sm text-destructive-strong">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Faturamento indisponível: ERP fora do ar agora.
          </p>
          <Button variant="outline" onClick={() => consulta.refetch()}>
            Tentar de novo
          </Button>
        </div>
      ) : !dados ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-28 rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      ) : (
        <div className="space-y-5" aria-busy={consulta.isFetching}>
          {/* 1 · Os quatro números do período */}
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <Bloco
              rotulo="Venda"
              valor={reais(dados.soma.valor)}
              apoio={`${fmt(dados.soma.notas)} ${dados.soma.notas === 1 ? 'documento' : 'documentos'}`}
              onClick={() => abrirNotas('Venda do período', dados.faturadas)}
            />
            <Bloco
              rotulo="Custo"
              valor={reais(dados.soma.custo)}
              apoio={
                pctCusto(dados.soma) === null ? 'sem venda' : `${pctCusto(dados.soma)}% da venda`
              }
              onClick={() => abrirNotas('Custo do que foi vendido', dados.faturadas)}
            />
            <Bloco
              rotulo="Unidades"
              valor={fmt(dados.soma.pecas)}
              unidade="óculos"
              apoio={
                dados.soma.pecas > 0
                  ? `média ${reais(dados.soma.valor / dados.soma.pecas)} por peça`
                  : 'nenhuma peça'
              }
              onClick={() => abrirNotas('Unidades vendidas', dados.faturadas)}
            />
            <Bloco
              rotulo="Recebido"
              valor={reais(somarRecebido(dados.dinheiro))}
              apoio={
                dados.semDinheiro.length > 0
                  ? `+ ${reais(somarRecebido(dados.semDinheiro))} baixados sem dinheiro`
                  : 'dinheiro que entrou'
              }
              tom="text-success-strong"
              onClick={() =>
                setDetalhe({
                  tipo: 'recebidos',
                  titulo: 'Recebido no período',
                  descricao: `${textoPeriodo}${quem} · títulos baixados, com a forma de pagamento`,
                  recebidos: [...dados.dinheiro, ...dados.semDinheiro],
                })
              }
            />
          </div>

          {/* 2 · Como foi faturado: tabela (o Fábio lê melhor assim). Em cima o que entra na
              venda, com o total; embaixo o que fica de fora e por quê. */}
          <ComoFoiFaturado notas={dados.notas} onAbrir={abrirNotas} />

          {/* 3 · Gráfico: o ano mês a mês, embaixo dos blocos */}
          {meses.data && (
            <Grafico
              meses={meses.data.meses}
              periodo={periodo}
              onMes={(m) => setPeriodo(periodoDoMes(m))}
              representante={representante}
              nome={representante === null ? null : nomeDoRepresentante(representante)}
            />
          )}

          {/* 4 · Por representante */}
          <Representantes
            linhas={
              representante === null
                ? dados.representantes
                : dados.representantes.filter((r) => r.codigo === representante)
            }
            onLimpar={representante === null ? null : () => setRepresentante(null)}
            onAbrir={(r) =>
              setDetalhe({
                tipo: 'notas',
                titulo: nomeCurto(r.nome),
                descricao: `${textoPeriodo} · notas que entram na venda`,
                notas: (consulta.data?.notas ?? []).filter((n) => n[4] === r.codigo && faturada(n)),
              })
            }
          />
        </div>
      )}

      <DetalheFaturamento detalhe={detalhe} onFechar={() => setDetalhe(null)} />
    </section>
  );
}

function Explicacao() {
  return (
    <div className="space-y-1.5 rounded-xl bg-muted p-4 text-sm text-muted-foreground">
      <p>
        <b className="text-foreground">Venda</b>: notas de venda do Ciclone que geram financeiro,
        sem as canceladas. É a conta da planilha “Resumo Gerencial”: Core é a coleção CORE EYES,
        OB+PW é o resto. Custo e unidades são dessas mesmas notas; o custo é o que a nota guardou no
        dia da venda.
      </p>
      <p>
        <b className="text-foreground">Bloco junto da nota</b> é a outra parte de uma nota fiscal
        (operação “bloco 50%”): mesmo cliente e mesmas unidades. O valor soma; unidades e custo
        contam uma vez, na nota. <b className="text-foreground">Sem financeiro</b> (operação 51027)
        fica fora da venda, como na planilha.
      </p>
      <p>
        <b className="text-foreground">Recebido</b>: títulos pagos no período, em dinheiro, PIX,
        boleto, cartão ou cheque. Paga vendas de meses anteriores, por isso não bate com a venda.
        Renegociação, desconto e perda também baixam título, mas não são dinheiro: aparecem à parte.
      </p>
    </div>
  );
}

function Filtros({
  periodo,
  onPeriodo,
  representante,
  onRepresentante,
  representantes,
}: {
  periodo: Periodo;
  onPeriodo: (p: Periodo) => void;
  representante: number | null;
  onRepresentante: (r: number | null) => void;
  representantes: LinhaRepresentante[];
}) {
  const atalho = atalhoDe(periodo);
  // Data inválida, invertida ou longa demais não vai ao Ciclone: o campo mostra o que se
  // digitou e o período fica como estava.
  const trocarData = (campo: keyof Periodo, valor: string) => {
    const novo = { ...periodo, [campo]: valor };
    if (!novo.de || !novo.ate || novo.ate < novo.de) return;
    if (differenceInCalendarDays(new Date(novo.ate), new Date(novo.de)) > MAX_DIAS) return;
    onPeriodo(novo);
  };
  const opcoes = [...representantes].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Segmentado<Atalho>
        nome="Período"
        opcoes={ATALHOS}
        valor={atalho}
        onValor={(a) => onPeriodo(periodoDoAtalho(a))}
      />
      <div className="flex items-center gap-1.5">
        <Input
          type="date"
          aria-label="Período: de"
          value={periodo.de}
          onChange={(e) => trocarData('de', e.target.value)}
          className="w-40 tabular-nums"
        />
        <span className="text-sm text-muted-foreground">até</span>
        <Input
          type="date"
          aria-label="Período: até"
          value={periodo.ate}
          onChange={(e) => trocarData('ate', e.target.value)}
          className="w-40 tabular-nums"
        />
      </div>
      <Select
        value={representante === null ? TODOS : String(representante)}
        onValueChange={(v) => onRepresentante(v === TODOS ? null : Number(v))}
      >
        <SelectTrigger
          aria-label="Representante"
          className={`w-full font-normal sm:w-56 ${representante !== null ? 'border-primary/60' : ''}`}
        >
          <span className="truncate">
            <span className="text-muted-foreground">Representante: </span>
            <SelectValue />
          </span>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={TODOS}>Todos</SelectItem>
          <SelectSeparator />
          {opcoes.map((r) => (
            <SelectItem key={r.codigo} value={String(r.codigo)}>
              {nomeCurto(r.nome)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Bloco({
  rotulo,
  valor,
  unidade,
  apoio,
  tom = '',
  onClick,
}: {
  rotulo: string;
  valor: string;
  unidade?: string;
  apoio: string;
  tom?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-w-0 flex-col gap-1 rounded-2xl border bg-card p-4 text-left transition-shadow hover:shadow-md"
    >
      <span className="text-sm font-semibold text-muted-foreground">{rotulo}</span>
      <span className={`text-3xl font-extrabold tabular-nums tracking-tight ${tom}`}>
        {valor}
        {unidade && (
          <span className="ml-1.5 text-sm font-normal text-muted-foreground">{unidade}</span>
        )}
      </span>
      <span className="truncate text-xs text-muted-foreground">{apoio}</span>
    </button>
  );
}

/** Peças, custo e documentos sempre com o rótulo ao lado: número solto não diz o que é. */
function TresNumeros({
  pecas,
  custo,
  documentos,
}: {
  pecas: number | null;
  custo: number | null;
  documentos: number;
}) {
  const item = (rotulo: string, valor: ReactNode) => (
    <span className="flex justify-between gap-2">
      <span className="text-muted-foreground">{rotulo}</span>
      <b className="tabular-nums">{valor}</b>
    </span>
  );
  return (
    <span className="flex flex-col gap-0.5 border-t pt-1.5 text-xs">
      {item('Unidades', pecas === null ? '—' : fmt(pecas))}
      {item('Custo', custo === null ? '—' : reais(custo))}
      {item('Documentos', fmt(documentos))}
    </span>
  );
}

function Grafico({
  meses,
  periodo,
  onMes,
  representante,
  nome,
}: {
  meses: Mes[];
  periodo: Periodo;
  onMes: (mes: string) => void;
  /** Com um representante, as barras são só dele. */
  representante: number | null;
  nome: string | null;
}) {
  const barras = meses.map((m) =>
    representante === null
      ? { mes: m.mes, venda: m.faturado, recebido: m.recebido }
      : {
          mes: m.mes,
          venda: m.vendedores.find((v) => v.codigo === representante)?.total ?? 0,
          recebido: m.recebido_vendedores?.[String(representante)] ?? 0,
        }
  );
  const maior = Math.max(1, ...barras.flatMap((m) => [m.venda, m.recebido]));
  const mesDoPeriodo = (m: string) => {
    const p = periodoDoMes(m);
    return p.de === periodo.de && p.ate === periodo.ate;
  };

  return (
    <div className="space-y-2 rounded-2xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="text-sm font-semibold">Mês a mês{nome && ` · ${nome}`}</h3>
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-primary" aria-hidden="true" />
            Venda
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-success" aria-hidden="true" />
            Recebido
          </span>
          <span>Toque num mês para ver</span>
        </div>
      </div>
      <div className="flex">
        {barras.map((m) => {
          const ativo = mesDoPeriodo(m.mes);
          return (
            <button
              key={m.mes}
              type="button"
              onClick={() => onMes(m.mes)}
              aria-pressed={ativo}
              aria-label={`${curto(m.mes)}: venda ${reais(m.venda)}, recebido ${reais(m.recebido)}`}
              className={`flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-lg pt-2 ${
                ativo ? 'bg-muted/60' : 'hover:bg-muted/30'
              }`}
            >
              <span className="flex h-28 w-full items-end justify-center gap-0.5 border-b">
                <span
                  className="w-1/4 max-w-4 rounded-t bg-primary"
                  style={{ height: `${(m.venda / maior) * 100}%` }}
                />
                <span
                  className="w-1/4 max-w-4 rounded-t bg-success"
                  style={{ height: `${(m.recebido / maior) * 100}%` }}
                />
              </span>
              <span className={`pb-1 text-xs ${ativo ? 'font-semibold' : 'text-muted-foreground'}`}>
                {curto(m.mes)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

type CampoRep = 'nome' | 'pecas' | 'obpw' | 'valor' | 'custo' | 'core' | 'pecasCore' | 'recebido';

const VALOR_REP: Record<CampoRep, (l: LinhaRepresentante) => string | number> = {
  nome: (l) => l.nome,
  pecas: (l) => l.pecas,
  // OB+PW = o que não é Core: a primeira coluna do Resumo Gerencial do Fábio.
  obpw: (l) => l.valor - l.core,
  valor: (l) => l.valor,
  custo: (l) => l.custo,
  core: (l) => l.core,
  pecasCore: (l) => l.pecasCore,
  recebido: (l) => l.recebido,
};

const ORDENS_CELULAR: { valor: CampoRep; rotulo: string }[] = [
  { valor: 'valor', rotulo: 'Venda' },
  { valor: 'pecas', rotulo: 'Unidades' },
  { valor: 'recebido', rotulo: 'Recebido' },
];

/** As colunas do Resumo Gerencial do Fábio (OB+PW, Core, peças Core, total) mais custo e recebido. */
function Representantes({
  linhas,
  onLimpar,
  onAbrir,
}: {
  linhas: LinhaRepresentante[];
  /** Com o filtro ativo, a tabela tem só a linha dele e oferece voltar à equipe. */
  onLimpar: (() => void) | null;
  onAbrir: (l: LinhaRepresentante) => void;
}) {
  const celular = useIsMobile();
  const [ordem, setOrdem] = useState<Ordenacao<CampoRep>>({ campo: 'valor', direcao: 'desc' });
  const ordenadas = useMemo(() => {
    const f = VALOR_REP[ordem.campo];
    const sinal = ordem.direcao === 'asc' ? 1 : -1;
    return [...linhas].sort((a, b) => {
      const x = f(a);
      const y = f(b);
      return (
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), 'pt-BR')) * sinal
      );
    });
  }, [linhas, ordem]);
  const onOrdenar = (c: CampoRep) =>
    setOrdem((o) => alternarOrdem(o, c, c === 'nome' ? 'asc' : 'desc'));

  if (linhas.length === 0) return null;
  const total = linhas.reduce(
    (s, l) => ({
      pecas: s.pecas + l.pecas,
      valor: s.valor + l.valor,
      custo: s.custo + l.custo,
      core: s.core + l.core,
      pecasCore: s.pecasCore + l.pecasCore,
      recebido: s.recebido + l.recebido,
    }),
    { pecas: 0, valor: 0, custo: 0, core: 0, pecasCore: 0, recebido: 0 }
  );
  const titulo = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">Por representante</h3>
      {onLimpar && (
        <Button variant="ghost" size="sm" onClick={onLimpar}>
          Ver a equipe toda
        </Button>
      )}
    </div>
  );

  if (celular) {
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {titulo}
          <Segmentado<CampoRep>
            nome="Ordenar por"
            tamanho="sm"
            opcoes={ORDENS_CELULAR}
            valor={ordem.campo}
            onValor={(c) => setOrdem({ campo: c, direcao: 'desc' })}
          />
        </div>
        <ul className="space-y-1.5">
          {ordenadas.map((l) => (
            <li key={l.codigo}>
              <button
                type="button"
                onClick={() => onAbrir(l)}
                className={`w-full rounded-xl border p-3 text-left`}
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate text-sm font-semibold">
                    {nomeCurto(l.nome)}
                  </span>
                  <span className="font-bold tabular-nums">{reais(l.valor)}</span>
                </span>
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {fmt(l.pecas)} unidades · custo {reais(l.custo)} · recebeu {reais(l.recebido)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {titulo}
      <div className="overflow-hidden rounded-xl border border-border/80">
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
                rotulo="OB+PW"
                campo="obpw"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
                alinhamento="right"
              />
              <CabecalhoOrdenavel
                rotulo="Core"
                campo="core"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
                alinhamento="right"
              />
              <CabecalhoOrdenavel
                rotulo="Unidades Core"
                campo="pecasCore"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
                alinhamento="right"
              />
              <CabecalhoOrdenavel
                rotulo="Venda"
                campo="valor"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
                alinhamento="right"
              />
              <CabecalhoOrdenavel
                rotulo="Unidades"
                campo="pecas"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
                alinhamento="right"
                className="border-l"
              />
              <CabecalhoOrdenavel
                rotulo="Custo"
                campo="custo"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
                alinhamento="right"
              />
              <CabecalhoOrdenavel
                rotulo="Recebido"
                campo="recebido"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
                alinhamento="right"
              />
            </TableRow>
          </TableHeader>
          <TableBody>
            {ordenadas.map((l) => (
              <TableRow
                key={l.codigo}
                onClick={() => onAbrir(l)}
                className={`cursor-pointer hover:bg-muted/30`}
              >
                <TableCell>
                  <button
                    type="button"
                    className="text-left font-medium hover:underline"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAbrir(l);
                    }}
                  >
                    {nomeCurto(l.nome)}
                  </button>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {l.valor - l.core ? reais(l.valor - l.core) : '—'}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {l.core ? reais(l.core) : '—'}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {l.pecasCore ? fmt(l.pecasCore) : '—'}
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">
                  {l.valor ? reais(l.valor) : '—'}
                </TableCell>
                <TableCell className="border-l text-right tabular-nums">
                  {l.pecas ? fmt(l.pecas) : '—'}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {l.custo ? reais(l.custo) : '—'}
                </TableCell>
                <TableCell className="text-right tabular-nums text-success-strong">
                  {l.recebido ? reais(l.recebido) : '—'}
                </TableCell>
              </TableRow>
            ))}
            {linhas.length > 1 && (
              <TableRow className="bg-muted/40 font-semibold hover:bg-muted/40">
                <TableCell>Equipe</TableCell>
                <TableCell className="text-right tabular-nums">
                  {reais(total.valor - total.core)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{reais(total.core)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(total.pecasCore)}</TableCell>
                <TableCell className="text-right tabular-nums">{reais(total.valor)}</TableCell>
                <TableCell className="border-l text-right tabular-nums">
                  {fmt(total.pecas)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{reais(total.custo)}</TableCell>
                <TableCell className="text-right tabular-nums">{reais(total.recebido)}</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        As quatro primeiras colunas são as do Resumo Gerencial. Unidades conta todos os óculos
        vendidos. Clique num representante para ver as notas dele. Recebido é pelo representante do
        título.
      </p>
    </div>
  );
}

/** Uma linha por forma. A linha abre as notas dela no modal de detalhe. */
function ComoFoiFaturado({
  notas,
  onAbrir,
}: {
  notas: NotaFocco[];
  onAbrir: (titulo: string, notas: NotaFocco[]) => void;
}) {
  const ativas = notas.filter((n) => !n[7]);
  const dentro = FORMAS.map(({ forma, rotulo }) => ({
    forma,
    rotulo,
    notas: ativas.filter((n) => n[6] === forma && n[8]),
  })).filter((l) => l.notas.length > 0);
  const fora = [
    ...FORMAS_FORA.map(({ forma, rotulo, motivo }) => ({
      forma,
      rotulo,
      motivo,
      notas: ativas.filter((n) => n[6] === forma),
    })),
    {
      forma: 'cancelada',
      rotulo: 'Canceladas',
      motivo: 'não aconteceram',
      notas: notas.filter((n) => n[7]),
    },
  ].filter((l) => l.notas.length > 0);
  const total = somar(dentro.flatMap((l) => l.notas));

  const linha = (
    chave: string,
    rotulo: ReactNode,
    lista: NotaFocco[],
    opcoes: { semPecas?: boolean; fora?: boolean; titulo: string }
  ) => {
    const s = somar(lista);
    return (
      <TableRow
        key={chave}
        className={`cursor-pointer hover:bg-muted/30 ${opcoes.fora ? 'text-muted-foreground' : ''}`}
        onClick={() => onAbrir(opcoes.titulo, lista)}
      >
        <TableCell>{rotulo}</TableCell>
        <TableCell className="text-right font-semibold tabular-nums">{reais(s.valor)}</TableCell>
        <TableCell className="text-right tabular-nums">
          {opcoes.semPecas ? '—' : fmt(s.pecas)}
        </TableCell>
        <TableCell className="text-right tabular-nums">
          {opcoes.semPecas ? '—' : reais(s.custo)}
        </TableCell>
        <TableCell className="text-right tabular-nums">{fmt(s.notas)}</TableCell>
      </TableRow>
    );
  };

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Como foi faturado</h3>
      <div className="overflow-x-auto rounded-xl border border-border/80">
        <Table>
          <TableHeader className="bg-muted/40 text-xs uppercase tracking-wider">
            <TableRow>
              <TableHead className="font-semibold">Forma</TableHead>
              <TableHead className="text-right font-semibold">Venda</TableHead>
              <TableHead className="text-right font-semibold">Unidades</TableHead>
              <TableHead className="text-right font-semibold">Custo</TableHead>
              <TableHead className="text-right font-semibold">Documentos</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {dentro.map((l) =>
              linha(
                l.forma,
                l.forma === 'bloco50' ? (
                  <>
                    {l.rotulo}
                    <span className="block text-xs text-muted-foreground">
                      unidades e custo contam na nota
                    </span>
                  </>
                ) : (
                  l.rotulo
                ),
                l.notas,
                { semPecas: l.forma === 'bloco50', titulo: l.rotulo }
              )
            )}
            <TableRow className="bg-muted/40 font-semibold hover:bg-muted/40">
              <TableCell>Entra na venda</TableCell>
              <TableCell className="text-right tabular-nums">{reais(total.valor)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(total.pecas)}</TableCell>
              <TableCell className="text-right tabular-nums">{reais(total.custo)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(total.notas)}</TableCell>
            </TableRow>
            {fora.length > 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={5}
                  className="pb-1 pt-4 text-xs font-semibold uppercase tracking-wider text-warning-strong"
                >
                  Fora da venda
                </TableCell>
              </TableRow>
            )}
            {fora.map((l) =>
              linha(
                l.forma,
                <>
                  {l.rotulo}
                  <span className="block text-xs">{l.motivo}</span>
                </>,
                l.notas,
                { fora: true, titulo: l.forma === 'cancelada' ? 'Notas canceladas' : l.rotulo }
              )
            )}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">Clique numa linha para ver as notas.</p>
    </div>
  );
}
