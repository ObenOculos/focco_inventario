import { useMemo, useState } from 'react';
import { Search, ShoppingBag } from 'lucide-react';
import { CartaoResumo } from '@/components/CartaoResumo';
import { CabecalhoOrdenavel } from '@/components/CabecalhoOrdenavel';
import { FiltroSelect } from '@/components/central/FiltroSelect';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { NotaFocco, PeriodoFocco } from '@/hooks/useFoccoMesQuery';
import { dataBr, faturada, nomeCurto, reais } from '@/lib/faturamentoFocco';
import { fmt } from '@/lib/formatoEstoque';
import { alternarOrdem, type Ordenacao } from '@/lib/ordenacao';

/**
 * A venda da Focco por PRODUTO (ponto 5 do Fábio, 22/12/2026: "unidade, vendedor ou
 * representante responsável, produto, referência, cor, quantidade e data"). Uma linha por
 * referência + cor, com os filtros à vista; clicar abre, num modal, cada nota em que ela
 * saiu (data, número, representante, cliente, unidades). Agregado na tela e detalhe no
 * modal: o Fábio lê tabela de soma, não listagem de notas.
 *
 * Só entram as notas que contam como venda na tabela de cima (`faturada`): sem as
 * canceladas e sem a assistência. Assim a soma das unidades aqui bate com o cartão
 * "Unidades vendidas" da Focco.
 */

const POR_PAGINA = 50;

const rotuloTipo = (t: string) =>
  t === 'OCULOS RECEITUARIO'
    ? 'Armação'
    : t === 'OCULOS SOLAR'
      ? 'Solar'
      : t
        ? t.charAt(0) + t.slice(1).toLowerCase()
        : '—';

const semAcento = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

interface Saida {
  nota: NotaFocco;
  unidades: number;
  valor: number;
}

interface LinhaProduto {
  chave: string;
  referencia: string;
  cor: string;
  nome: string;
  marca: string;
  tipo: string;
  unidades: number;
  valor: number;
  custo: number;
  ultima: string;
  saidas: Saida[];
}

type Campo = 'referencia' | 'cor' | 'marca' | 'notas' | 'unidades' | 'valor' | 'custo' | 'ultima';

const VALOR: Record<Campo, (l: LinhaProduto) => string | number> = {
  referencia: (l) => l.referencia,
  cor: (l) => l.cor,
  marca: (l) => l.marca,
  notas: (l) => l.saidas.length,
  unidades: (l) => l.unidades,
  valor: (l) => l.valor,
  custo: (l) => l.custo,
  ultima: (l) => l.ultima,
};

const INICIO: Record<Campo, 'asc' | 'desc'> = {
  referencia: 'asc',
  cor: 'asc',
  marca: 'asc',
  notas: 'desc',
  unidades: 'desc',
  valor: 'desc',
  custo: 'desc',
  ultima: 'desc',
};

const opcoes = (valores: Iterable<string>, rotulo: (v: string) => string = (v) => v) =>
  [...new Set(valores)]
    .filter(Boolean)
    .sort((a, b) => rotulo(a).localeCompare(rotulo(b), 'pt-BR'))
    .map((v) => ({ valor: v, rotulo: rotulo(v) }));

export function VendaPorProduto({ dados }: { dados: PeriodoFocco }) {
  const [busca, setBusca] = useState('');
  const [representante, setRepresentante] = useState<string | null>(null);
  const [marca, setMarca] = useState<string | null>(null);
  const [tipo, setTipo] = useState<string | null>(null);
  const [ordem, setOrdem] = useState<Ordenacao<Campo>>({ campo: 'unidades', direcao: 'desc' });
  const [mostrar, setMostrar] = useState(POR_PAGINA);
  const [aberta, setAberta] = useState<LinhaProduto | null>(null);

  const notas = useMemo(
    () => new Map(dados.notas.filter(faturada).map((n) => [n[0], n])),
    [dados.notas]
  );
  const itens = useMemo(
    () => (dados.itens ?? []).filter((i) => notas.has(i[0])),
    [dados.itens, notas]
  );

  const opcoesRepresentante = useMemo(
    () =>
      [...new Map([...notas.values()].map((n) => [String(n[4]), nomeCurto(n[5])])).entries()]
        .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
        .map(([valor, rotulo]) => ({ valor, rotulo })),
    [notas]
  );
  const opcoesMarca = useMemo(() => opcoes(itens.map((i) => i[4])), [itens]);
  const opcoesTipo = useMemo(
    () =>
      opcoes(
        itens.map((i) => i[5]),
        rotuloTipo
      ),
    [itens]
  );

  const linhas = useMemo(() => {
    const termo = semAcento(busca);
    const por = new Map<string, LinhaProduto>();
    for (const i of itens) {
      const [id, referencia, cor, nome, m, t, unidades, valor, custo] = i;
      const nota = notas.get(id)!;
      if (representante !== null && String(nota[4]) !== representante) continue;
      if (marca !== null && m !== marca) continue;
      if (tipo !== null && t !== tipo) continue;
      if (termo && !semAcento(`${referencia} ${cor} ${nome} ${m}`).includes(termo)) continue;
      const chave = `${referencia}|${cor}`;
      const l = por.get(chave) ?? {
        chave,
        referencia,
        cor,
        nome,
        marca: m,
        tipo: t,
        unidades: 0,
        valor: 0,
        custo: 0,
        ultima: '',
        saidas: [],
      };
      l.unidades += unidades;
      l.valor += valor;
      l.custo += custo;
      if (nota[2] > l.ultima) l.ultima = nota[2];
      l.saidas.push({ nota, unidades, valor });
      por.set(chave, l);
    }
    const f = VALOR[ordem.campo];
    const sinal = ordem.direcao === 'asc' ? 1 : -1;
    return [...por.values()].sort((a, b) => {
      const x = f(a);
      const y = f(b);
      return (
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), 'pt-BR')) * sinal
      );
    });
  }, [itens, notas, busca, representante, marca, tipo, ordem]);

  const totais = useMemo(
    () =>
      linhas.reduce(
        (s, l) => ({
          unidades: s.unidades + l.unidades,
          valor: s.valor + l.valor,
          custo: s.custo + l.custo,
        }),
        { unidades: 0, valor: 0, custo: 0 }
      ),
    [linhas]
  );

  const onOrdenar = (c: Campo) => setOrdem((o) => alternarOrdem(o, c, INICIO[c]));
  const recortar =
    <T,>(f: (v: T) => void) =>
    (v: T) => {
      f(v);
      setMostrar(POR_PAGINA);
    };

  if (!dados.itens) {
    return (
      <p className="rounded-xl bg-warning-subtle p-4 text-sm text-warning-strong">
        O servidor do Ciclone ainda está na versão antiga, sem os itens de cada nota. Reinicie o
        gateway para ver a venda por produto.
      </p>
    );
  }

  return (
    <CartaoResumo
      icone={ShoppingBag}
      titulo="Venda por produto"
      etiqueta={`${dataBr(dados.de)} a ${dataBr(dados.ate)}`}
      info="Cada referência + cor vendida no período pelas notas de venda do Ciclone (sem canceladas e sem assistência), com o representante da nota. Clique numa linha para ver cada nota: data, número, representante, cliente e unidades. No bloco 50% o valor entra e as unidades não: as peças já contam na nota que ele completa. Óticas e Power não mandam a venda por produto: o SSótica e o Microbit só exportam o total do mês."
    >
      <div className="mb-3 space-y-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={busca}
            onChange={(e) => recortar(setBusca)(e.target.value)}
            placeholder="Referência, cor ou marca (ex.: OB1108, C01)"
            aria-label="Buscar produto vendido"
            className="pl-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FiltroSelect
            rotulo="Representante"
            valor={representante}
            onValor={recortar(setRepresentante)}
            opcoes={opcoesRepresentante}
            className="sm:w-64"
          />
          <FiltroSelect
            rotulo="Marca"
            valor={marca}
            onValor={recortar(setMarca)}
            opcoes={opcoesMarca}
            rotuloTodos="Todas"
          />
          <FiltroSelect
            rotulo="Tipo"
            valor={tipo}
            onValor={recortar(setTipo)}
            opcoes={opcoesTipo}
          />
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border/80">
        <Table>
          <TableHeader className="bg-muted/40 text-xs uppercase tracking-wider">
            <TableRow>
              <CabecalhoOrdenavel
                rotulo="Referência"
                campo="referencia"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
              />
              <CabecalhoOrdenavel
                rotulo="Cor"
                campo="cor"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
              />
              <CabecalhoOrdenavel
                rotulo="Marca"
                campo="marca"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
              />
              <CabecalhoOrdenavel
                rotulo="Notas"
                campo="notas"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
                alinhamento="right"
              />
              <CabecalhoOrdenavel
                rotulo="Unidades"
                campo="unidades"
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
                rotulo="Custo"
                campo="custo"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
                alinhamento="right"
              />
              <CabecalhoOrdenavel
                rotulo="Última venda"
                campo="ultima"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
                alinhamento="right"
              />
            </TableRow>
          </TableHeader>
          <TableBody>
            {linhas.slice(0, mostrar).map((l) => (
              <TableRow
                key={l.chave}
                onClick={() => setAberta(l)}
                className="cursor-pointer hover:bg-muted/40"
              >
                <TableCell>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAberta(l);
                    }}
                    aria-label={`Ver as notas de ${l.referencia} ${l.cor}`}
                    className="text-left"
                  >
                    <span className="block font-semibold">{l.referencia}</span>
                    <span className="block text-xs text-muted-foreground">
                      {rotuloTipo(l.tipo)}
                    </span>
                  </button>
                </TableCell>
                <TableCell>{l.cor || '—'}</TableCell>
                <TableCell>{l.marca || '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(l.saidas.length)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">
                  {fmt(l.unidades)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{reais(l.valor)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {l.custo ? reais(l.custo) : '—'}
                </TableCell>
                <TableCell className="text-right tabular-nums">{dataBr(l.ultima)}</TableCell>
              </TableRow>
            ))}
            {linhas.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                  Nenhuma venda com esses filtros no período.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
          {linhas.length > 0 && (
            <tfoot className="border-t bg-muted/40 font-bold">
              <tr>
                <td className="px-4 py-3" colSpan={4}>
                  Total · {fmt(linhas.length)} {linhas.length === 1 ? 'produto' : 'produtos'}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{fmt(totais.unidades)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{reais(totais.valor)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{reais(totais.custo)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </Table>
      </div>
      {linhas.length > mostrar && (
        <div className="mt-3 flex justify-center">
          <Button variant="outline" onClick={() => setMostrar((m) => m + POR_PAGINA)}>
            Mostrar mais {fmt(Math.min(POR_PAGINA, linhas.length - mostrar))} de{' '}
            {fmt(linhas.length - mostrar)}
          </Button>
        </div>
      )}

      <NotasDoProduto linha={aberta} onFechar={() => setAberta(null)} />
    </CartaoResumo>
  );
}

function NotasDoProduto({ linha, onFechar }: { linha: LinhaProduto | null; onFechar: () => void }) {
  const saidas = useMemo(
    () =>
      linha
        ? [...linha.saidas].sort(
            (a, b) => b.nota[2].localeCompare(a.nota[2]) || Number(b.nota[1]) - Number(a.nota[1])
          )
        : [],
    [linha]
  );
  return (
    <Dialog open={linha !== null} onOpenChange={(a) => !a && onFechar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        {linha && (
          <>
            <DialogHeader>
              <DialogTitle>
                {linha.referencia}
                {linha.cor ? ` · cor ${linha.cor}` : ''}
              </DialogTitle>
              <DialogDescription>
                {linha.nome || linha.marca} · {fmt(linha.unidades)}{' '}
                {linha.unidades === 1 ? 'unidade' : 'unidades'} em {fmt(saidas.length)}{' '}
                {saidas.length === 1 ? 'nota' : 'notas'}
              </DialogDescription>
            </DialogHeader>
            <div className="overflow-x-auto rounded-xl border border-border/80">
              <Table>
                <TableHeader className="bg-muted/40 text-xs uppercase tracking-wider">
                  <TableRow>
                    <TableHead className="font-semibold">Data</TableHead>
                    <TableHead className="font-semibold">Nº</TableHead>
                    <TableHead className="font-semibold">Representante</TableHead>
                    <TableHead className="font-semibold">Cliente</TableHead>
                    <TableHead className="text-right font-semibold">Unidades</TableHead>
                    <TableHead className="text-right font-semibold">Venda</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {saidas.map((s) => (
                    <TableRow key={s.nota[0]}>
                      <TableCell className="tabular-nums">{dataBr(s.nota[2])}</TableCell>
                      <TableCell className="tabular-nums">{s.nota[1]}</TableCell>
                      <TableCell>{nomeCurto(s.nota[5])}</TableCell>
                      <TableCell className="max-w-64 truncate" title={s.nota[3]}>
                        {s.nota[3] || '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {s.unidades ? fmt(s.unidades) : '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{reais(s.valor)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
