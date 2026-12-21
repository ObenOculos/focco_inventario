import { useState } from 'react';
import { Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { SeletorMarcas } from '@/components/SeletorMarcas';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useFoccoMesQuery } from '@/hooks/useFoccoMesQuery';
import { fmt } from '@/lib/formatoEstoque';
import { reais } from '@/lib/faturamentoFocco';

/**
 * O estoque de hoje pelo ano em que a peça entrou (pedido B do Fábio, 14/12/2026: "estoque
 * por ano 2024, 2025, 2026", lido pelo Erick como IDADE da peça).
 *
 * Tudo em coluna, sem botão que troca a unidade (Erick, 14/12/2026): peças, unidades, custo
 * e venda lado a lado. Peça = código auxiliar; unidade = quantidade (o vocabulário do
 * inventário). O recorte é por filtro: intervalo De/Até de ano e marca.
 *
 * A data vem da compra: o que sobra de cada referência são as compras mais recentes dela. O
 * que não fecha com compra nenhuma fica numa linha própria, em vez de ganhar um ano inventado.
 * Usa a mesma consulta de Entradas e saídas (mesmo cache).
 *
 * "Unidades compradas" fica ao lado do "no estoque" (Erick, 14/12/2026): filtrando 2026, a
 * compra é a mesma das Entradas e saídas (28.209), e a diferença é o que já saiu.
 */

const SEM_COMPRA = 'sem_compra';

/** Índices [de, até] na lista de anos, do mais antigo ao mais novo ("sem compra" é o 0). */
type Intervalo = [number, number];

type Atalho = 'este-ano' | 'tres-anos' | 'tudo';
const ATALHOS: { valor: Atalho; rotulo: string }[] = [
  { valor: 'este-ano', rotulo: 'Este ano' },
  { valor: 'tres-anos', rotulo: 'Últimos 3 anos' },
  { valor: 'tudo', rotulo: 'Tudo' },
];

function doAtalho(a: Atalho, anos: string[]): Intervalo {
  const ultimo = anos.length - 1;
  if (a === 'este-ano') return [ultimo, ultimo];
  // "Sem compra" é a posição 0 e não conta como ano.
  if (a === 'tres-anos') return [Math.max(1, ultimo - 2), ultimo];
  return [0, ultimo];
}

const rotuloAno = (a: string) => (a === SEM_COMPRA ? 'Sem compra registrada' : a);

interface Soma {
  pecas: number;
  unidades: number;
  custo: number;
  venda: number;
  comprado: number;
  /** Unidades que têm ano de compra: a base do "% que já saiu" (sem compra não entra). */
  comCompra: number;
}
const ZERO: Soma = { pecas: 0, unidades: 0, custo: 0, venda: 0, comprado: 0, comCompra: 0 };
const somar = (t: Soma, x: Soma): Soma => ({
  pecas: t.pecas + x.pecas,
  unidades: t.unidades + x.unidades,
  custo: t.custo + x.custo,
  venda: t.venda + x.venda,
  comprado: t.comprado + x.comprado,
  comCompra: t.comCompra + x.comCompra,
});

export function IdadeEstoque() {
  const consulta = useFoccoMesQuery();
  const [explicar, setExplicar] = useState(false);
  const [escolhido, setEscolhido] = useState<Intervalo | null>(null);
  // Vazio = todas.
  const [marcas, setMarcas] = useState<string[]>([]);
  const idade = consulta.data?.idade;
  if (!idade?.length) return null;

  // Do mais antigo ao mais novo, com "sem compra" na frente.
  const anos = [...new Set(idade.map((x) => x.ano))].sort((a, b) =>
    a === SEM_COMPRA ? -1 : b === SEM_COMPRA ? 1 : a.localeCompare(b)
  );
  const [de, ate] = escolhido ?? doAtalho('tudo', anos);
  const noIntervalo = new Set(anos.slice(de, ate + 1));
  const atalho = ATALHOS.find((a) => {
    const [x, y] = doAtalho(a.valor, anos);
    return x === de && y === ate;
  })?.valor;
  // Mais recente primeiro na lista, como no resto do app.
  const opcoes = anos
    .map((a, i) => ({ a, i }))
    .reverse()
    .map(({ a, i }) => (
      <SelectItem key={a} value={String(i)}>
        {/* Curto: com o "De:" na frente, o rótulo longo era cortado no gatilho. O "antes de
            2021" está no ⓘ e no rodapé. */}
        {a === SEM_COMPRA ? 'Sem compra' : a}
      </SelectItem>
    ));

  const pesoMarca = new Map<string, number>();
  for (const x of idade) pesoMarca.set(x.marca, (pesoMarca.get(x.marca) ?? 0) + x.unidades);
  const opcoesMarca = [...pesoMarca.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([m, total]) => ({ valor: m, total }));

  // Uma linha por ano, mais nova primeiro; "sem compra" por último.
  const porAno = new Map<string, Soma>();
  for (const x of idade) {
    if (!noIntervalo.has(x.ano) || (marcas.length > 0 && !marcas.includes(x.marca))) continue;
    porAno.set(
      x.ano,
      somar(porAno.get(x.ano) ?? ZERO, {
        ...x,
        comprado: x.comprado ?? 0,
        comCompra: x.ano === SEM_COMPRA ? 0 : x.unidades,
      })
    );
  }
  const linhas = [...porAno.entries()].sort(([a], [b]) =>
    a === SEM_COMPRA ? 1 : b === SEM_COMPRA ? -1 : b.localeCompare(a)
  );
  const total = linhas.reduce((t, [, l]) => somar(t, l), ZERO);
  // O % é das unidades do estoque inteiro: com filtro, ele diz quanto aquele recorte pesa.
  const estoqueTodo = idade.reduce((t, x) => t + x.unidades, 0);
  const pct = (n: number) => (estoqueTodo ? `${Math.round((100 * n) / estoqueTodo)}%` : '—');
  const filtrado = atalho !== 'tudo' || marcas.length > 0;
  const celula = 'px-3 py-2.5 text-right tabular-nums';

  const temComprado = idade.some((x) => x.comprado !== undefined);
  const saiu = (l: Soma) =>
    l.comprado ? `${Math.max(0, Math.round(100 * (1 - l.comCompra / l.comprado)))}%` : '—';

  const colunas = (l: Soma) => (
    <>
      {temComprado && (
        <>
          <td className={celula}>{l.comprado ? fmt(l.comprado) : '—'}</td>
          <td className={`${celula} border-r text-muted-foreground`}>{saiu(l)}</td>
        </>
      )}
      <td className={celula}>{fmt(l.pecas)}</td>
      <td className={celula}>{fmt(l.unidades)}</td>
      <td className={`${celula} text-muted-foreground`}>{pct(l.unidades)}</td>
      <td className={`${celula} border-l`}>{reais(l.custo)}</td>
      <td className={`${celula} px-4`}>{reais(l.venda)}</td>
    </>
  );

  return (
    <section aria-labelledby="idade-estoque" className="space-y-3 rounded-2xl border bg-card p-5">
      <div className="flex items-center gap-1">
        <h2 id="idade-estoque" className="text-lg font-semibold">
          Estoque por ano de entrada
        </h2>
        <Button
          variant="ghost"
          size="iconSm"
          aria-label="Como o ano de entrada é calculado"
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
          onValor={(a) => setEscolhido(doAtalho(a, anos))}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <Select
            value={String(de)}
            onValueChange={(v) => setEscolhido([Number(v), Math.max(Number(v), ate)])}
          >
            <SelectTrigger aria-label="De" className="w-full font-normal sm:w-60">
              <span className="truncate">
                <span className="text-muted-foreground">De: </span>
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>{opcoes}</SelectContent>
          </Select>
          <Select
            value={String(ate)}
            onValueChange={(v) => setEscolhido([Math.min(de, Number(v)), Number(v)])}
          >
            <SelectTrigger aria-label="Até" className="w-full font-normal sm:w-60">
              <span className="truncate">
                <span className="text-muted-foreground">Até: </span>
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>{opcoes}</SelectContent>
          </Select>
          <SeletorMarcas
            opcoes={opcoesMarca}
            marcas={marcas}
            onMarcas={setMarcas}
            formatarTotal={fmt}
          />
        </div>
        {filtrado && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setEscolhido(null);
              setMarcas([]);
            }}
          >
            Limpar filtros
          </Button>
        )}
      </div>

      {explicar && (
        <div className="space-y-1.5 rounded-xl bg-muted p-4 text-sm text-muted-foreground">
          <p>
            Óculos de hoje, no depósito da Focco 02 e nas malas. O ano é o da nota de compra: de cada
            referência, as unidades que sobraram são as das compras mais recentes.
          </p>
          <p>
            Peça é o código auxiliar (referência + cor); unidade é a quantidade. O Ciclone registra
            a compra sem a cor, então cada peça conta uma vez só, no ano da compra mais recente da
            referência.
          </p>
          <p>
            "Sem compra registrada" é estoque que entrou por acerto de inventário ou antes de 2021,
            quando o Ciclone começou. Referência com saldo negativo fica fora.
          </p>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-border/80">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3 text-left">Entrou em</th>
              {temComprado && (
                <>
                  <th className="px-3 py-3 text-right">Unidades compradas</th>
                  <th className="border-r px-3 py-3 text-right">% que já saiu</th>
                </>
              )}
              <th className="px-3 py-3 text-right">Peças</th>
              <th className="px-3 py-3 text-right">Unidades</th>
              <th className="px-3 py-3 text-right">% das unidades</th>
              <th className="border-l px-3 py-3 text-right">Custo</th>
              <th className="px-4 py-3 text-right">Preço de venda</th>
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 ? (
              <tr>
                <td
                  colSpan={temComprado ? 8 : 6}
                  className="px-4 py-6 text-center text-muted-foreground"
                >
                  Nada nesse recorte.
                </td>
              </tr>
            ) : (
              linhas.map(([ano, l]) => (
                <tr
                  key={ano}
                  className={`border-t border-border/60 ${ano === SEM_COMPRA ? 'text-muted-foreground' : ''}`}
                >
                  <td className="px-4 py-2.5 font-medium">{rotuloAno(ano)}</td>
                  {colunas(l)}
                </tr>
              ))
            )}
            {linhas.length > 1 && (
              <tr className="border-t-2 bg-muted/40 font-semibold">
                {/* Não é "o estoque" (Erick, 21/12/2026): o estoque é o líquido do saldo por
                    marca; aqui fica de fora o que não tem ano (sem cor e negativo). */}
                <td className="px-4 py-2.5">Total com data de entrada</td>
                {colunas(total)}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {temComprado && (
        <ComoLer
          total={total}
          estoqueTodo={estoqueTodo}
          estoqueHoje={(consulta.data?.hoje_marcas ?? []).reduce((t, m) => t + m.liquido, 0)}
        />
      )}
      <p className="text-xs text-muted-foreground">
        Óculos. Custo e preço de venda são os do cadastro de hoje. O % das unidades é sobre as{' '}
        {fmt(estoqueTodo)} unidades com data de entrada.
      </p>
    </section>
  );
}

/**
 * A explicação em tela, e não no ⓘ (Erick, 14/12/2026: "para que não tenha dúvida depois"):
 * por que este quadro não dá o mesmo número que Entradas e saídas. Os números seguem o filtro.
 */
function ComoLer({
  total,
  estoqueTodo,
  estoqueHoje,
}: {
  total: Soma;
  estoqueTodo: number;
  estoqueHoje: number;
}) {
  const fora = Math.round(estoqueHoje - estoqueTodo);
  return (
    <div className="space-y-1.5 rounded-xl border border-info/30 bg-info-subtle p-4 text-sm">
      <p className="font-semibold text-info-strong">Como ler junto com Entradas e saídas</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          Entradas e saídas mostra tudo o que <b>entrou</b>, inclusive o que já foi vendido. Este
          quadro mostra só o que <b>ainda está</b> no estoque.
        </li>
        {total.comprado > 0 && (
          <li>
            No recorte escolhido: <b className="tabular-nums">{fmt(total.comprado)}</b> unidades
            compradas, <b className="tabular-nums">{fmt(total.comCompra)}</b> ainda no estoque e{' '}
            <b className="tabular-nums">{fmt(Math.max(0, total.comprado - total.comCompra))}</b> já
            saíram (a mais antiga sai primeiro).
          </li>
        )}
        {fora !== 0 && estoqueHoje > 0 && (
          <li>
            O estoque de hoje é <b className="tabular-nums">{fmt(estoqueHoje)}</b> unidades; aqui
            somam <b className="tabular-nums">{fmt(estoqueTodo)}</b>. As{' '}
            <b className="tabular-nums">{fmt(Math.abs(fora))}</b> de diferença são código sem cor e
            saldo negativo no Ciclone, que não têm ano de entrada.
          </li>
        )}
      </ul>
    </div>
  );
}
