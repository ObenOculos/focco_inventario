import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { type EstoqueExterno, type EstoqueInterno } from '@/hooks/usePanoramaQuery';
import { useFoccoMesQuery } from '@/hooks/useFoccoMesQuery';
import { ehOculos, resumirEstoqueFocco } from '@/lib/centralEstoque';
import { SeletorMarcas } from '@/components/SeletorMarcas';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { fmt, fmtReais } from '@/lib/formatoEstoque';
import { Local } from './estoqueGrupoUi';

/**
 * Estoque da Focco (Ciclone) por local — o topo da Visão geral quando a empresa é a Focco.
 *
 * Pedido do Fábio (2026-12-04): o total de peças de cada local. Só a Focco tem mala de
 * representante; a Power e as Óticas têm visão própria (ver `CentralEstoque`).
 */

interface Props {
  interno: EstoqueInterno[] | undefined;
  externo: EstoqueExterno[] | undefined;
  falhou: boolean;
  onTentarDeNovo: () => void;
  /** Quando o app buscou no Ciclone. A Focco é ao vivo (não há robô diário como na Power e
   *  nas Óticas), mas o cache de 10 minutos pode mostrar um número de alguns minutos atrás. */
  consultadoEm: Date | null;
}

const doisDigitos = (n: number) => String(n).padStart(2, '0');

type Aberto = 'deposito' | 'malas';

/** "Todas as malas" no seletor: o Select do Radix não aceita valor vazio. */
const TODAS = '__todas__';

interface LinhaLocal {
  nome: string;
  /** Depósito: modelos com saldo. Todas as malas: marcas na mala. Uma mala: não se aplica. */
  contagem: number | null;
  unidades: number;
  /** As unidades divididas pelo tipo do Ciclone: receituário (armação) e solar. */
  solar: number;
  custo: number;
}

const ehSolar = (tipo: string) => tipo.toUpperCase().includes('SOLAR');

/**
 * O detalhe de um quadro: depósito por marca, malas por representante (Erick, 21/12/2026:
 * "ver melhor o estoque da loja e o das malas"). Usa as mesmas linhas que somam o quadro,
 * então o total da tabela é o número do quadro — nada de outra ida ao Ciclone.
 */
function agrupar(
  aberto: Aberto,
  interno: EstoqueInterno[],
  externo: EstoqueExterno[],
  marcas: string[],
  mala: string | null
): LinhaLocal[] {
  const passa = (l: { tipo: string; marca: string }) =>
    ehOculos(l.tipo) && (marcas.length === 0 || marcas.includes(l.marca));
  const grupos = new Map<string, LinhaLocal & { chaves: Set<string> }>();
  const somar = (nome: string, chave: string, tipo: string, unidades: number, custo: number) => {
    const g = grupos.get(nome) ?? {
      nome,
      contagem: 0,
      unidades: 0,
      solar: 0,
      custo: 0,
      chaves: new Set<string>(),
    };
    g.unidades += unidades;
    if (ehSolar(tipo)) g.solar += unidades;
    g.custo += custo;
    if (unidades > 0) g.chaves.add(chave);
    grupos.set(nome, g);
  };
  if (aberto === 'deposito') {
    for (const l of interno) {
      if (passa(l))
        somar(l.marca || 'Sem marca', String(l.codigo_produto), l.tipo, l.quantidade, l.custo);
    }
  } else {
    for (const l of externo) {
      if (!passa(l)) continue;
      // Uma mala escolhida: ela por marca. Todas: uma linha por dono de mala.
      if (mala) {
        if (l.terceiro === mala)
          somar(l.marca || 'Sem marca', l.marca, l.tipo, l.quantidade, l.custo);
      } else {
        somar(l.terceiro || 'Sem nome', l.marca, l.tipo, l.quantidade, l.custo);
      }
    }
  }
  const semContagem = aberto === 'malas' && mala !== null;
  return [...grupos.values()]
    .filter((g) => g.unidades !== 0)
    .map(({ chaves, ...g }) => ({ ...g, contagem: semContagem ? null : chaves.size }))
    .sort((a, b) => b.unidades - a.unidades);
}

function TabelaLocal({
  linhas,
  aberto,
  mala,
  onMala,
}: {
  linhas: LinhaLocal[];
  aberto: Aberto;
  mala: string | null;
  /** Só na lista de todas as malas: clicar na linha abre aquela mala. */
  onMala: (m: string) => void;
}) {
  const porMala = aberto === 'malas' && mala === null;
  const comContagem = linhas.some((l) => l.contagem !== null);
  const colunas = comContagem ? 7 : 6;
  const total = linhas.reduce(
    (t, l) => ({
      unidades: t.unidades + l.unidades,
      solar: t.solar + l.solar,
      custo: t.custo + l.custo,
    }),
    { unidades: 0, solar: 0, custo: 0 }
  );
  const celula = 'px-3 py-2.5 text-right tabular-nums';
  return (
    <div className="max-h-[28rem] overflow-auto rounded-xl border border-border/80">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-muted text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="px-4 py-3 text-left">{porMala ? 'Mala' : 'Marca'}</th>
            {comContagem && (
              <th className="px-3 py-3 text-right">{porMala ? 'Marcas' : 'Modelos'}</th>
            )}
            <th className="px-3 py-3 text-right">Receituário</th>
            <th className="px-3 py-3 text-right">Solar</th>
            <th className="border-l px-3 py-3 text-right text-foreground">Unidades</th>
            <th className="px-3 py-3 text-right">Custo</th>
            <th className="px-4 py-3 text-right">Fatia</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr
              key={l.nome}
              className={`border-t border-border/60 ${porMala ? 'cursor-pointer hover:bg-muted/50' : ''}`}
              onClick={porMala ? () => onMala(l.nome) : undefined}
            >
              <td className="px-4 py-2.5 font-semibold">
                {porMala ? (
                  // Botão de verdade dentro da célula: a linha clicável sozinha não chega pelo teclado.
                  <button
                    type="button"
                    className="text-left hover:underline"
                    onClick={() => onMala(l.nome)}
                  >
                    {l.nome}
                  </button>
                ) : (
                  l.nome
                )}
              </td>
              {l.contagem !== null && (
                <td className={`${celula} text-muted-foreground`}>{fmt(l.contagem)}</td>
              )}
              <td className={`${celula} text-muted-foreground`}>{fmt(l.unidades - l.solar)}</td>
              <td className={`${celula} text-muted-foreground`}>{fmt(l.solar)}</td>
              <td
                className={`${celula} border-l font-bold ${l.unidades < 0 ? 'text-destructive-strong' : ''}`}
              >
                {fmt(l.unidades)}
              </td>
              <td className={celula}>{fmtReais(l.custo)}</td>
              <td className={`${celula} px-4 text-muted-foreground`}>
                {pct(l.unidades, total.unidades)}
              </td>
            </tr>
          ))}
          {linhas.length === 0 && (
            <tr>
              <td colSpan={colunas} className="px-4 py-6 text-center text-muted-foreground">
                Nada desta marca aqui.
              </td>
            </tr>
          )}
        </tbody>
        {linhas.length > 1 && (
          <tfoot className="sticky bottom-0 border-t bg-muted font-bold">
            <tr>
              <td className="px-4 py-2.5">Total</td>
              {comContagem && <td className={celula} />}
              <td className={celula}>{fmt(total.unidades - total.solar)}</td>
              <td className={celula}>{fmt(total.solar)}</td>
              <td className={`${celula} border-l`}>{fmt(total.unidades)}</td>
              <td className={celula}>{fmtReais(total.custo)}</td>
              <td className={`${celula} px-4`} />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

function pct(parte: number, total: number) {
  return total > 0 ? `${Math.round((parte / total) * 100)}%` : '—';
}

export function EstoqueFocco({ interno, externo, falhou, onTentarDeNovo, consultadoEm }: Props) {
  const focco = useMemo(
    () => (interno && externo ? resumirEstoqueFocco(interno, externo) : null),
    [interno, externo]
  );
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [marcas, setMarcas] = useState<string[]>([]);
  const [mala, setMala] = useState<string | null>(null);
  // Donos de mala com saldo, do maior para o menor, para o seletor.
  const opcoesMala = useMemo(() => {
    const soma = new Map<string, number>();
    for (const l of externo ?? []) {
      if (ehOculos(l.tipo) && l.terceiro)
        soma.set(l.terceiro, (soma.get(l.terceiro) ?? 0) + l.quantidade);
    }
    return [...soma.entries()].filter(([, q]) => q !== 0).sort((a, b) => b[1] - a[1]);
  }, [externo]);
  const alternar = (qual: Aberto) => setAberto((a) => (a === qual ? null : qual));
  const opcoesMarca = useMemo(() => {
    const soma = new Map<string, number>();
    for (const l of [...(interno ?? []), ...(externo ?? [])]) {
      if (ehOculos(l.tipo) && l.marca) soma.set(l.marca, (soma.get(l.marca) ?? 0) + l.quantidade);
    }
    return [...soma.entries()].sort((a, b) => b[1] - a[1]).map(([valor]) => ({ valor }));
  }, [interno, externo]);
  const linhas = useMemo(
    () => (aberto && interno && externo ? agrupar(aberto, interno, externo, marcas, mala) : []),
    [aberto, interno, externo, marcas, mala]
  );

  // O mês em curso pelo MESMO kardex de "Entradas e saídas", logo abaixo (a consulta já está
  // em cache: é a mesma chave). Até 21/12/2026 isto lia as notas do Panorama, que não têm
  // acerto de inventário: dezembro mostrava "entrou 182" ao lado de uma tabela com +3.971 de
  // acerto, e as duas contas não fechavam com o total de cima.
  const consultaMes = useFoccoMesQuery();
  const fluxo = useMemo(() => {
    const meses = consultaMes.data?.meses;
    const atual = meses?.[meses.length - 1];
    if (!atual) return null;
    const soma = (l: { pecas: number }[]) => l.reduce((t, m) => t + m.pecas, 0);
    const acerto = atual.entradas
      .filter((m) => m.motivo.startsWith('Acerto'))
      .reduce((t, m) => t + m.pecas, 0);
    return { entrou: soma(atual.entradas), saiu: soma(atual.saidas), acerto };
  }, [consultaMes.data]);

  return (
    <section aria-labelledby="estoque-focco" className="space-y-4 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="estoque-focco" className="text-lg font-semibold">
          Estoque da Focco
        </h2>
        {consultadoEm && (
          <span className="text-xs text-muted-foreground">
            Ciclone · consultado às {doisDigitos(consultadoEm.getHours())}:
            {doisDigitos(consultadoEm.getMinutes())}
          </span>
        )}
      </div>

      {focco ? (
        <>
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
            <p className="text-4xl font-extrabold tabular-nums tracking-tight">
              {fmt(focco.total)}
              <span className="ml-2 text-base font-normal text-muted-foreground">óculos</span>
            </p>
            <p className="text-sm text-muted-foreground">
              A custo{' '}
              <span className="font-semibold text-foreground tabular-nums">
                {fmtReais(focco.custo)}
              </span>
            </p>
          </div>

          {/* Um quadro por local, lado a lado: desde que a Focco 01 saiu (21/12/2026) são dois,
              e a grade de três deixava um buraco à direita. Cada um traz o custo e a fatia do
              total — "onde está o dinheiro" de relance, sem fazer conta. */}
          <div className="grid grid-cols-2 gap-2.5">
            {focco.lojas.map((l) => (
              <Local
                key={l.rotulo}
                // "Focco 02", como em Referências e no extrato logo abaixo.
                rotulo={`Depósito · Focco ${String(l.codigo).padStart(2, '0')}`}
                valor={l.quantidade}
                custo={l.custo}
                apoio={`${pct(l.quantidade, focco.total)} das unidades`}
                ativo={aberto === 'deposito'}
                onClick={() => alternar('deposito')}
              />
            ))}
            <Local
              rotulo="Nas malas"
              valor={focco.malas}
              custo={focco.custoMalas}
              apoio={`${pct(focco.malas, focco.total)} das unidades · ${focco.quantasMalas} ${
                focco.quantasMalas === 1 ? 'mala' : 'malas'
              }`}
              ativo={aberto === 'malas'}
              onClick={() => alternar('malas')}
            />
          </div>

          {aberto && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">
                  {aberto === 'deposito'
                    ? 'Depósito por marca'
                    : mala
                      ? `Mala de ${mala}, por marca`
                      : 'Cada mala'}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {aberto === 'malas' && (
                    <Select
                      value={mala ?? TODAS}
                      onValueChange={(v) => setMala(v === TODAS ? null : v)}
                    >
                      <SelectTrigger aria-label="Mala" className="w-full font-normal sm:w-64">
                        <span className="truncate">
                          <span className="text-muted-foreground">Mala: </span>
                          <SelectValue />
                        </span>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={TODAS}>Todas</SelectItem>
                        {opcoesMala.map(([nome, q]) => (
                          <SelectItem key={nome} value={nome}>
                            {nome} · {fmt(q)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  <SeletorMarcas opcoes={opcoesMarca} marcas={marcas} onMarcas={setMarcas} />
                </div>
              </div>
              <TabelaLocal linhas={linhas} aberto={aberto} mala={mala} onMala={setMala} />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <span className="text-muted-foreground">Este mês</span>
              {fluxo ? (
                <>
                  <span className="flex items-center gap-1.5">
                    <ArrowDownLeft className="h-4 w-4 text-success-strong" aria-hidden="true" />
                    Entrou <b className="tabular-nums">{fmt(fluxo.entrou)}</b>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <ArrowUpRight className="h-4 w-4 text-destructive-strong" aria-hidden="true" />
                    Saiu <b className="tabular-nums">{fmt(fluxo.saiu)}</b>
                  </span>
                  {fluxo.acerto > 0 && (
                    <span className="text-muted-foreground">
                      a entrada inclui{' '}
                      <b className="tabular-nums text-foreground">{fmt(fluxo.acerto)}</b> de acerto
                      de inventário
                    </span>
                  )}
                </>
              ) : consultaMes.isError ? (
                <span className="text-muted-foreground">ERP fora do ar</span>
              ) : (
                <Skeleton className="h-5 w-40" />
              )}
            </div>
          </div>
        </>
      ) : falhou ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm text-destructive-strong">
            <AlertTriangle className="h-4 w-4" />
            ERP fora do ar agora.
          </p>
          <Button variant="outline" onClick={onTentarDeNovo}>
            Tentar de novo
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <Skeleton className="h-10 w-48" />
          <div className="grid grid-cols-2 gap-2.5">
            {Array.from({ length: 2 }).map((_, i) => (
              <Skeleton key={i} className="h-20 rounded-2xl" />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
