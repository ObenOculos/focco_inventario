import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Info } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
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
  useFoccoMesQuery,
  type MesFocco as Mes,
  type MotivoEstoque,
} from '@/hooks/useFoccoMesQuery';
import { fmt } from '@/lib/formatoEstoque';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { SeletorMarcas } from '@/components/SeletorMarcas';
import type { MarcaMesFocco } from '@/hooks/useFoccoMesQuery';
import { emReais, emVenda, somaDe, totalDe } from '@/lib/movimentoFocco';
import { ExtratoEstoque } from './ExtratoEstoque';


/**
 * Entradas e saídas de óculos da Focco num intervalo de meses (o faturamento mora em
 * `FaturamentoFocco`).
 *
 * Pedido do Fábio (12/12/2026): "faturou tantas peças, porém saíram quantas", com tudo que
 * entra e sai, inclusive o que não tem nota. O kardex é mensal (o saldo de cada fim de mês é
 * refeito a partir do de hoje), por isso o intervalo aqui é de MESES e o do faturamento é de
 * datas. O intervalo soma os meses: começa no saldo inicial do primeiro e termina no final
 * do último (pedido do Erick, 14/12/2026).
 */

const NOMES_LONGOS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];
// Maiúscula só na primeira letra: a classe `capitalize` escreveria "Novembro De 2026".
const longo = (mes: string) => {
  const nome = NOMES_LONGOS[Number(mes.slice(5, 7)) - 1];
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} de ${mes.slice(0, 4)}`;
};

type Atalho = 'mes-passado' | 'este-mes' | 'tres-meses' | 'ano';
const ATALHOS: { valor: Atalho; rotulo: string }[] = [
  { valor: 'mes-passado', rotulo: 'Mês passado' },
  { valor: 'este-mes', rotulo: 'Este mês' },
  { valor: 'tres-meses', rotulo: '3 meses' },
  { valor: 'ano', rotulo: 'No ano' },
];

/** Índices [de, até] de `meses` (em ordem, o último é o mês corrente). */
type Intervalo = [number, number];

function doAtalho(a: Atalho, meses: Mes[]): Intervalo {
  const ultimo = meses.length - 1;
  switch (a) {
    case 'este-mes':
      return [ultimo, ultimo];
    case 'tres-meses':
      return [Math.max(0, ultimo - 2), ultimo];
    case 'ano': {
      const ano = meses[ultimo].mes.slice(0, 4);
      return [
        Math.max(
          0,
          meses.findIndex((m) => m.mes.startsWith(ano))
        ),
        ultimo,
      ];
    }
    default:
      return [Math.max(0, ultimo - 1), Math.max(0, ultimo - 1)];
  }
}

function juntarMotivos(listas: MotivoEstoque[][]): MotivoEstoque[] {
  const por = new Map<string, MotivoEstoque>();
  for (const m of listas.flat()) {
    const atual = por.get(m.motivo);
    por.set(
      m.motivo,
      atual
        ? {
            ...atual,
            pecas: atual.pecas + m.pecas,
            valor: (atual.valor ?? 0) + (m.valor ?? 0),
            sem_nota: atual.sem_nota || m.sem_nota,
          }
        : { ...m }
    );
  }
  return [...por.values()].sort((a, b) => b.pecas - a.pecas);
}

/** Cada marca no intervalo: começa no primeiro mês, termina no último, motivos somados. */
function somarMarcas(lista: Mes[]): MarcaMesFocco[] {
  const nomes = new Set(lista.flatMap((m) => (m.marcas ?? []).map((x) => x.marca)));
  return [...nomes].map((marca) => {
    const doMes = (m: Mes) => m.marcas?.find((x) => x.marca === marca);
    // Marca ausente num mês é marca sem saldo nem movimento naquele mês.
    const primeiro = doMes(lista[0]);
    const ultimo = doMes(lista[lista.length - 1]);
    const presentes = lista.map(doMes).filter((x): x is MarcaMesFocco => !!x);
    return {
      marca,
      inicio: primeiro?.inicio ?? {},
      fim: ultimo?.fim ?? {},
      inicio_valor: primeiro?.inicio_valor ?? {},
      fim_valor: ultimo?.fim_valor ?? {},
      entradas: juntarMotivos(presentes.map((x) => x.entradas)),
      saidas: juntarMotivos(presentes.map((x) => x.saidas)),
    };
  });
}

/** Os meses do intervalo como se fossem um só: o que entra/sai soma, os saldos são das pontas. */
function somarMeses(lista: Mes[]): Mes {
  const soma = (f: (m: Mes) => number) => lista.reduce((t, m) => t + f(m), 0);
  return {
    ...lista[lista.length - 1],
    mes: lista[0].mes,
    saldo_inicial: lista[0].saldo_inicial,
    saldo_final: lista[lista.length - 1].saldo_final,
    entradas: juntarMotivos(lista.map((m) => m.entradas)),
    saidas: juntarMotivos(lista.map((m) => m.saidas)),
    pecas_faturadas: soma((m) => m.pecas_faturadas),
    pecas_sem_baixa: soma((m) => m.pecas_sem_baixa),
    pecas_saiu_venda: soma((m) => m.pecas_saiu_venda),
    remessa: soma((m) => m.remessa),
    retorno: soma((m) => m.retorno),
    notas_canceladas_estoque: soma((m) => m.notas_canceladas_estoque),
    marcas: somarMarcas(lista),
  };
}

export function MesFocco() {
  const consulta = useFoccoMesQuery();
  const meses = consulta.data?.meses;
  // O mês em curso está pela metade: abre no último mês fechado, que é o que se compara.
  const [escolhido, setEscolhido] = useState<Intervalo | null>(null);
  const intervalo = useMemo<Intervalo | null>(() => {
    if (!meses?.length) return null;
    return escolhido ?? doAtalho('mes-passado', meses);
  }, [meses, escolhido]);
  const mes = useMemo(
    () => (meses && intervalo ? somarMeses(meses.slice(intervalo[0], intervalo[1] + 1)) : null),
    [meses, intervalo]
  );

  if (consulta.isError) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5">
        <p className="flex items-center gap-2 text-sm text-destructive-strong">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          Entradas e saídas indisponíveis: ERP fora do ar agora.
        </p>
        <Button variant="outline" onClick={() => consulta.refetch()}>
          Tentar de novo
        </Button>
      </section>
    );
  }

  if (!meses || !mes || !intervalo) {
    return (
      <section className="space-y-3 rounded-2xl border bg-card p-5">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-28" />
      </section>
    );
  }

  return <EstoqueDoMes meses={meses} mes={mes} intervalo={intervalo} onIntervalo={setEscolhido} />;
}

/**
 * "Faturou tantas peças, porém saíram quantas" (Fábio, 12/12/2026). Uma linha de tabela, cada
 * número com o nome do que é, e a diferença com o motivo ao lado. A versão de antes (frase com
 * seta) não deixava claro de onde vinha cada número (Erick, 14/12/2026).
 */
function PecasFaturadas({ mes }: { mes: Mes }) {
  const semBaixa = mes.pecas_sem_baixa;
  const diferenca = mes.pecas_faturadas - mes.pecas_saiu_venda;
  const semExplicacao = diferenca - semBaixa;
  const celula = 'px-4 py-3 text-right text-base font-semibold tabular-nums';

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">
        O que foi faturado saiu do estoque?{' '}
        <span className="font-normal text-muted-foreground">Unidades de óculos</span>
      </h3>
      <div className="overflow-x-auto rounded-xl border border-border/80">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3 text-right">Faturado nas notas</th>
              <th className="px-4 py-3 text-right">Saiu do estoque</th>
              <th className="px-4 py-3 text-right">Diferença</th>
              <th className="border-l px-4 py-3 text-left">Por quê</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t">
              <td className={celula}>{fmt(mes.pecas_faturadas)}</td>
              <td className={celula}>{fmt(mes.pecas_saiu_venda)}</td>
              <td className={`${celula} ${semExplicacao ? 'text-destructive-strong' : ''}`}>
                {fmt(diferenca)}
              </td>
              <td className="border-l px-4 py-3 text-sm">
                {diferenca === 0 ? (
                  <Badge variant="success">Bate</Badge>
                ) : (
                  <ul className="space-y-0.5">
                    {semBaixa > 0 && (
                      <li>
                        <b className="tabular-nums">{fmt(semBaixa)}</b> em notas de venda sem
                        financeiro e estoque, que não baixam o estoque
                      </li>
                    )}
                    {semExplicacao !== 0 && (
                      <li className="text-destructive-strong">
                        <b className="tabular-nums">{fmt(Math.abs(semExplicacao))}</b>{' '}
                        {semExplicacao > 0 ? 'faturadas a mais' : 'saíram a mais'}, sem nota que
                        explique
                      </li>
                    )}
                  </ul>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Saldo inicial + entrou − saiu = saldo final, com o motivo de cada movimento. */
function EstoqueDoMes({
  meses,
  mes,
  intervalo,
  onIntervalo,
}: {
  meses: Mes[];
  /** O intervalo já somado num "mês" só. */
  mes: Mes;
  intervalo: Intervalo;
  onIntervalo: (i: Intervalo) => void;
}) {
  const [de, ate] = intervalo;
  // Datas do saldo inicial e final do extrato. O mês em curso termina "hoje", não no dia 31.
  const datas = useMemo(() => {
    const dia = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
    const inicio = meses[de].mes;
    const ultimo = meses[ate].mes;
    const hoje = new Date();
    const mesDeHoje = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
    if (ultimo.startsWith(mesDeHoje)) return { desde: dia(inicio), ate: 'hoje' };
    const [a, m] = ultimo.split('-').map(Number);
    const fimDoMes = new Date(a, m, 0).getDate();
    return { desde: dia(inicio), ate: `${fimDoMes}/${ultimo.slice(5, 7)}` };
  }, [meses, de, ate]);
  const atalho = ATALHOS.find((a) => {
    const [x, y] = doAtalho(a.valor, meses);
    return x === de && y === ate;
  })?.valor;
  const ultimo = meses.length - 1;
  // Mais recente primeiro, como no resto do app.
  const opcoes = meses
    .map((m, i) => ({ m, i }))
    .reverse()
    .map(({ m, i }) => (
      <SelectItem key={m.mes} value={String(i)}>
        {longo(m.mes)}
        {i === ultimo ? ' (até hoje)' : ''}
      </SelectItem>
    ));
  const [explicar, setExplicar] = useState(false);
  // A marca é filtro (Erick, 14/12/2026): unidades e R$ ficam em colunas fixas. Mais de uma
  // de cada vez, junto dos outros filtros (Erick, 21/12/2026). Vazio = todas.
  const [marcas, setMarcas] = useState<string[]>([]);
  const temMarcas = !!mes.marcas?.length;
  const entrou = mes.entradas.reduce((s, m) => s + m.pecas, 0);
  const saiu = mes.saidas.reduce((s, m) => s + m.pecas, 0);

  const todas = mes.marcas ?? [];
  const recorte = marcas.length ? todas.filter((m) => marcas.includes(m.marca)) : todas;
  // A maior primeiro: é a que pesa na conta.
  const opcoesMarca = [...todas]
    .sort((a, b) => somaDe(b.fim) - somaDe(a.fim))
    .map((m) => ({ valor: m.marca }));

  return (
    <section
      aria-labelledby="estoque-mes-focco"
      className="space-y-5 rounded-2xl border bg-card p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <h2 id="estoque-mes-focco" className="text-lg font-semibold">
          Entradas e saídas do estoque
        </h2>
        <Button
          variant="ghost"
          size="iconSm"
          aria-label="Como as entradas e saídas são contadas"
          aria-expanded={explicar}
          onClick={() => setExplicar((v) => !v)}
        >
          <Info className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Segmentado<Atalho>
          nome="Intervalo"
          opcoes={ATALHOS}
          valor={atalho ?? null}
          onValor={(a) => onIntervalo(doAtalho(a, meses))}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <Select
            value={String(de)}
            onValueChange={(v) => onIntervalo([Number(v), Math.max(Number(v), ate)])}
          >
            <SelectTrigger aria-label="De" className="w-full font-normal sm:w-52">
              <span className="truncate">
                <span className="text-muted-foreground">De: </span>
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>{opcoes}</SelectContent>
          </Select>
          <Select
            value={String(ate)}
            onValueChange={(v) => onIntervalo([Math.min(de, Number(v)), Number(v)])}
          >
            <SelectTrigger aria-label="Até" className="w-full font-normal sm:w-52">
              <span className="truncate">
                <span className="text-muted-foreground">Até: </span>
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>{opcoes}</SelectContent>
          </Select>
          {temMarcas && (
            <SeletorMarcas opcoes={opcoesMarca} marcas={marcas} onMarcas={setMarcas} />
          )}
        </div>
      </div>

      {explicar && (
        <div className="space-y-1.5 rounded-xl bg-muted p-4 text-sm text-muted-foreground">
          <p>
            Óculos das duas lojas e das malas, pelo kardex do Ciclone: todo movimento entra, com
            nota ou sem. O saldo de cada fim de mês é refeito a partir do saldo de hoje.
          </p>
          <p>
            Remessa e retorno da mala só mudam a peça de lugar e ficam fora de entrou e saiu.
            {mes.notas_canceladas_estoque > 0 && (
              <>
                {' '}
                <span className="tabular-nums">{fmt(mes.notas_canceladas_estoque)}</span> notas
                canceladas ficam fora.
              </>
            )}
          </p>
        </div>
      )}

      {temMarcas ? (
        <ExtratoEstoque
          unidades={totalDe(recorte)}
          reais={totalDe(recorte.map(emReais))}
          venda={totalDe(recorte.map(emVenda))}
          desde={datas.desde}
          ate={datas.ate}
        />
      ) : (
        // Gateway ainda sem a marca: a conta da empresa toda, como antes.
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Numero rotulo="Começou com" valor={fmt(mes.saldo_inicial)} />
          <Numero rotulo="Entrou" valor={`+${fmt(entrou)}`} tom="text-success-strong" />
          <Numero rotulo="Saiu" valor={`−${fmt(saiu)}`} tom="text-info-strong" />
          <Numero rotulo="Terminou com" valor={fmt(mes.saldo_final)} />
        </div>
      )}

      <PecasFaturadas mes={mes} />

      {!mes.marcas?.length && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Motivos titulo="Entrou" motivos={mes.entradas} />
          <Motivos titulo="Saiu" motivos={mes.saidas} />
        </div>
      )}

      {(mes.remessa > 0 || mes.retorno > 0) && (
        <p className="border-t pt-4 text-sm text-muted-foreground">
          Fora da conta, porque só mudam a peça de lugar:{' '}
          <b className="tabular-nums text-foreground">{fmt(mes.remessa)}</b> foram para as malas ·{' '}
          <b className="tabular-nums text-foreground">{fmt(mes.retorno)}</b> voltaram delas
        </p>
      )}
    </section>
  );
}

function Numero({ rotulo, valor, tom = '' }: { rotulo: string; valor: string; tom?: string }) {
  return (
    <div className="rounded-2xl border bg-card p-3.5">
      <p className="text-sm font-semibold text-muted-foreground">{rotulo}</p>
      <p className={`text-2xl font-extrabold tabular-nums ${tom}`}>{valor}</p>
    </div>
  );
}

function Motivos({ titulo, motivos }: { titulo: string; motivos: MotivoEstoque[] }) {
  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-semibold">{titulo}</h3>
      {motivos.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nada no período.</p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {motivos.map((m) => (
            <li
              key={m.motivo}
              className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm"
            >
              <span className="flex items-center gap-2">
                {m.motivo}
                {m.sem_nota && <Badge variant="warning">sem nota</Badge>}
              </span>
              <b className="tabular-nums">{fmt(m.pecas)}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
