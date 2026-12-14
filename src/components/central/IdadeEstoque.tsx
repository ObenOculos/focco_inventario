import { useState } from 'react';
import { Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Segmentado } from '@/components/comparativo/Segmentado';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useFoccoMesQuery, type IdadeFocco } from '@/hooks/useFoccoMesQuery';
import { fmt } from '@/lib/formatoEstoque';
import { reais } from '@/lib/faturamentoFocco';

/**
 * O estoque de hoje pelo ano em que a peça entrou (pedido B do Fábio, 14/12/2026: "estoque
 * por ano 2024, 2025, 2026", lido pelo Erick como IDADE da peça), com o valor alternando
 * entre custo e preço de venda num clique.
 *
 * A data vem da compra: o que sobra de cada produto são as compras mais recentes dele. O que
 * não fecha com compra nenhuma fica numa linha própria, em vez de ganhar um ano inventado.
 * Usa a mesma consulta de Entradas e saídas (mesmo cache).
 */

type Preco = 'custo' | 'venda';
const PRECOS: { valor: Preco; rotulo: string }[] = [
  { valor: 'custo', rotulo: 'R$ a custo' },
  { valor: 'venda', rotulo: 'R$ a preço de venda' },
];

const SEM_COMPRA = 'sem_compra';

/** Uma linha por ano; "sem compra" é a faixa mais antiga (antes de 2021 ou por acerto). */
function faixa(ano: string, atual: number): { chave: string; rotulo: string; ordem: number } {
  if (ano === SEM_COMPRA) return { chave: ano, rotulo: 'Sem compra registrada', ordem: 99 };
  return { chave: ano, rotulo: ano, ordem: atual - Number(ano) };
}

/** O intervalo é por posição na lista do mais antigo ao mais novo: [de, até]. */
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

interface Linha {
  chave: string;
  rotulo: string;
  ordem: number;
  porMarca: Map<string, number>;
  pecas: number;
  custo: number;
  venda: number;
}

function montar(idade: IdadeFocco[]) {
  const atual = new Date().getFullYear();
  const linhas = new Map<string, Linha>();
  const pesoMarca = new Map<string, number>();
  for (const x of idade) {
    const f = faixa(x.ano, atual);
    const l = linhas.get(f.chave) ?? {
      ...f,
      porMarca: new Map<string, number>(),
      pecas: 0,
      custo: 0,
      venda: 0,
    };
    l.porMarca.set(x.marca, (l.porMarca.get(x.marca) ?? 0) + x.pecas);
    l.pecas += x.pecas;
    l.custo += x.custo;
    l.venda += x.venda;
    linhas.set(f.chave, l);
    pesoMarca.set(x.marca, (pesoMarca.get(x.marca) ?? 0) + x.pecas);
  }
  // A maior marca primeiro, como no saldo por marca.
  const marcas = [...pesoMarca.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m);
  return { linhas: [...linhas.values()].sort((a, b) => a.ordem - b.ordem), marcas, pesoMarca };
}

const TODOS = 'todos';

export function IdadeEstoque() {
  const consulta = useFoccoMesQuery();
  const [preco, setPreco] = useState<Preco>('custo');
  const [explicar, setExplicar] = useState(false);
  // O Fábio escolhe o recorte (14/12/2026): intervalo De/Até de ano e a marca.
  const [escolhido, setEscolhido] = useState<Intervalo | null>(null);
  const [marca, setMarca] = useState<string>(TODOS);
  const idade = consulta.data?.idade;
  if (!idade?.length) return null;

  const atual = new Date().getFullYear();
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
  const rotuloAno = (a: string) => (a === SEM_COMPRA ? 'Sem compra (antes de 2021)' : a);
  // Mais recente primeiro na lista, como no resto do app.
  const opcoes = anos
    .map((a, i) => ({ a, i }))
    .reverse()
    .map(({ a, i }) => (
      <SelectItem key={a} value={String(i)}>
        {rotuloAno(a)}
      </SelectItem>
    ));

  const geral = montar(idade);
  const opcoesMarca = [
    { valor: TODOS, rotulo: 'Todas' },
    ...geral.marcas.map((m) => ({ valor: m, rotulo: m })),
  ];
  const recorte = idade.filter(
    (x) => noIntervalo.has(x.ano) && (marca === TODOS || x.marca === marca)
  );
  const { linhas, marcas, pesoMarca } = montar(recorte);
  const total = linhas.reduce(
    (t, l) => ({ pecas: t.pecas + l.pecas, custo: t.custo + l.custo, venda: t.venda + l.venda }),
    { pecas: 0, custo: 0, venda: 0 }
  );
  // O % é sempre do estoque inteiro: com filtro, ele diz quanto aquele recorte pesa.
  const estoqueTodo = idade.reduce((t, x) => t + x.pecas, 0);
  const celula = 'px-3 py-2.5 text-right tabular-nums';
  const pct = (n: number) => (estoqueTodo ? `${Math.round((100 * n) / estoqueTodo)}%` : '—');
  const filtrado = atalho !== 'tudo' || marca !== TODOS;

  return (
    <section aria-labelledby="idade-estoque" className="space-y-3 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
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
        <Segmentado<Preco>
          nome="Valor"
          tamanho="sm"
          opcoes={PRECOS}
          valor={preco}
          onValor={setPreco}
        />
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
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmentado<string> nome="Marca" opcoes={opcoesMarca} valor={marca} onValor={setMarca} />
        {filtrado && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setEscolhido(null);
              setMarca(TODOS);
            }}
          >
            Limpar filtros
          </Button>
        )}
      </div>

      {explicar && (
        <div className="space-y-1.5 rounded-xl bg-muted p-4 text-sm text-muted-foreground">
          <p>
            Óculos de hoje, nas duas lojas e nas malas. O ano é o da nota de compra: de cada
            produto, as peças que sobraram são as das compras mais recentes.
          </p>
          <p>
            "Sem compra registrada" é estoque que entrou por acerto de inventário ou antes de 2021,
            quando o Ciclone começou. Produto com saldo negativo fica fora.
          </p>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-border/80">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3 text-left">Entrou em</th>
              {marcas.map((m) => (
                <th key={m} className="whitespace-nowrap px-3 py-3 text-right">
                  {m}
                </th>
              ))}
              <th className="border-l px-3 py-3 text-right">Peças</th>
              <th className="px-3 py-3 text-right">%</th>
              <th className="px-4 py-3 text-right">{preco === 'custo' ? 'Custo' : 'Venda'}</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <tr
                key={l.chave}
                className={`border-t border-border/60 ${l.chave === 'sem_compra' ? 'text-muted-foreground' : ''}`}
              >
                <td className="px-4 py-2.5 font-medium">{l.rotulo}</td>
                {marcas.map((m) => (
                  <td key={m} className={celula}>
                    {l.porMarca.get(m) ? fmt(l.porMarca.get(m) ?? 0) : '—'}
                  </td>
                ))}
                <td className={`${celula} border-l font-semibold`}>{fmt(l.pecas)}</td>
                <td className={celula}>{pct(l.pecas)}</td>
                <td className={`${celula} px-4`}>{reais(l[preco])}</td>
              </tr>
            ))}
            <tr className="border-t-2 bg-muted/40 font-semibold">
              <td className="px-4 py-2.5">Total</td>
              {marcas.map((m) => (
                <td key={m} className={celula}>
                  {fmt(pesoMarca.get(m) ?? 0)}
                </td>
              ))}
              <td className={`${celula} border-l`}>{fmt(total.pecas)}</td>
              <td className={celula}>{pct(total.pecas)}</td>
              <td className={`${celula} px-4`}>{reais(total[preco])}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Em peças de óculos. Custo e preço de venda são os do cadastro de hoje. O % é sobre o estoque
        inteiro ({fmt(estoqueTodo)} peças).
      </p>
    </section>
  );
}
