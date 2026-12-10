import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronRight, Info } from 'lucide-react';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { EstoquePower, LinhaLente } from '@/hooks/usePowerEstoqueQuery';
import { fmt } from '@/lib/formatoEstoque';
import { detalheDaLinha, pares } from '@/lib/lentesPower';
import { Pendencia } from './estoqueGrupoUi';

/**
 * O que precisa de reposição e as linhas de lente da Power.
 *
 * Os quadros contam GRAUS, não linhas: uma linha com 2.800 lentes parece bem abastecida e
 * pode estar sem justamente os graus que vendem. É o ponto do pedido do Fábio.
 */

type Filtro = 'zerados' | 'repor' | 'acabando' | 'negativos';

const TOM: Record<Filtro, string> = {
  zerados: 'bg-destructive-subtle text-destructive-strong border-destructive/30',
  repor: 'bg-primary/10 text-primary border-primary/30',
  acabando: 'bg-warning-subtle text-warning-strong border-warning/30',
  negativos: 'bg-warning-subtle text-warning-strong border-warning/30',
};

const TIPOS = [
  { valor: 'todas', rotulo: 'Todas' },
  { valor: 'Visão simples', rotulo: 'Visão simples' },
  { valor: 'Multifocal', rotulo: 'Multifocal' },
  { valor: 'Bifocal', rotulo: 'Bifocal' },
] as const;
type Tipo = (typeof TIPOS)[number]['valor'];

const TODOS = 'todos';
const SEM_INFORMACAO = 'Não informado';
const RESUMIDAS = 12;

const opcoes = (linhas: LinhaLente[], campo: 'material' | 'tratamento') =>
  [...new Set(linhas.map((l) => l[campo] ?? SEM_INFORMACAO))].sort((a, b) =>
    // "Não informado" por último: é a sobra, não uma opção como as outras.
    a === SEM_INFORMACAO ? 1 : b === SEM_INFORMACAO ? -1 : a.localeCompare(b, 'pt-BR')
  );

const COLUNAS = 'sm:grid-cols-[minmax(0,1fr)_6rem_6rem_8rem_1.25rem]';

export function LinhasPower({ venda }: { venda: EstoquePower['venda'] }) {
  const [filtro, setFiltro] = useState<Filtro | null>(null);
  const [tipo, setTipo] = useState<Tipo>('todas');
  const [material, setMaterial] = useState(TODOS);
  const [tratamento, setTratamento] = useState(TODOS);
  const [todas, setTodas] = useState(false);
  const [explicar, setExplicar] = useState(false);

  const alternar = (f: Filtro) => setFiltro((atual) => (atual === f ? null : f));

  // Linha cadastrada sem saldo nem venda no ano não tem o que mostrar.
  const vivas = useMemo(() => venda.lentes.filter((l) => l.graus.length > 0), [venda.lentes]);
  const total = useMemo(
    () =>
      vivas.reduce(
        (t, l) => ({
          zerados: t.zerados + l.zerados,
          repor: t.repor + l.repor,
          acabando: t.acabando + l.acabando,
          negativos: t.negativos + l.negativos,
        }),
        { zerados: 0, repor: 0, acabando: 0, negativos: 0 }
      ),
    [vivas]
  );

  const filtradas = useMemo(() => {
    const lista = vivas.filter(
      (l) =>
        (tipo === 'todas' || l.grupo === tipo) &&
        (material === TODOS || (l.material ?? SEM_INFORMACAO) === material) &&
        (tratamento === TODOS || (l.tratamento ?? SEM_INFORMACAO) === tratamento) &&
        (!filtro || l[filtro] > 0)
    );
    // Com um quadro ligado, quem tem mais daquele problema vem antes.
    return filtro ? [...lista].sort((a, b) => b[filtro] - a[filtro]) : lista;
  }, [vivas, tipo, material, tratamento, filtro]);

  const visiveis = todas ? filtradas : filtradas.slice(0, RESUMIDAS);
  const temFiltro = !!filtro || tipo !== 'todas' || material !== TODOS || tratamento !== TODOS;
  const limpar = () => {
    setFiltro(null);
    setTipo('todas');
    setMaterial(TODOS);
    setTratamento(TODOS);
  };

  return (
    <>
      <section aria-labelledby="precisa-power" className="space-y-3">
        <div className="flex items-center gap-1">
          <h2 id="precisa-power" className="text-lg font-semibold">
            Precisa de você
          </h2>
          <Button
            variant="ghost"
            size="iconSm"
            aria-label="Como a reposição é calculada"
            aria-expanded={explicar}
            onClick={() => setExplicar((v) => !v)}
          >
            <Info className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        {explicar && (
          <div className="space-y-1.5 rounded-xl bg-muted p-4 text-sm text-muted-foreground">
            <p>
              Repor = o que falta em cada grau para ter{' '}
              <b className="text-foreground">{venda.dias_de_estoque} dias</b> de venda, pela média dos
              últimos 30 dias, sempre em par. Na multifocal, o par é um
              direito e um esquerdo. A lente leva cerca de {venda.dias_para_chegar} dias para chegar.
            </p>
            <p>
              Saldo negativo conta como zero. Onde faltou lançar entrada, pode haver lente na
              prateleira: confira antes de comprar.
            </p>
          </div>
        )}
        {!venda.completa && (
          <p className="flex items-center gap-2 rounded-xl bg-warning-subtle p-3.5 text-sm text-warning-strong">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Falta o relatório de vendas de um dos meses: a venda de 30 dias está incompleta.
          </p>
        )}
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <Pendencia
            numero={total.zerados}
            titulo="Graus que vendem, sem estoque"
            apoio="venderam em 30 dias"
            tom={TOM.zerados}
            ativo={filtro === 'zerados'}
            onClick={() => alternar('zerados')}
          />
          <Pendencia
            numero={total.repor / 2}
            titulo="Pares a repor"
            apoio={`para ${venda.dias_de_estoque} dias de venda`}
            tom={TOM.repor}
            ativo={filtro === 'repor'}
            onClick={() => alternar('repor')}
          />
          <Pendencia
            numero={total.acabando}
            titulo="Graus acabando"
            apoio={`menos de ${venda.dias_de_estoque} dias`}
            tom={TOM.acabando}
            ativo={filtro === 'acabando'}
            onClick={() => alternar('acabando')}
          />
          <Pendencia
            numero={total.negativos}
            titulo="Graus negativos"
            apoio="a acertar no Microbit"
            tom={TOM.negativos}
            ativo={filtro === 'negativos'}
            onClick={() => alternar('negativos')}
          />
        </div>
      </section>

      <section aria-labelledby="linhas-power" className="space-y-3 rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="linhas-power" className="text-lg font-semibold">
            Linhas de lente
          </h2>
          {temFiltro && (
            <Button variant="ghost" onClick={limpar}>
              Limpar filtros
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="max-w-full overflow-x-auto">
            <Segmentado<Tipo> nome="Tipo de lente" opcoes={TIPOS} valor={tipo} onValor={setTipo} />
          </div>
          <div className="grid w-full grid-cols-2 gap-2.5 sm:w-auto sm:grid-cols-[13rem_13rem]">
            <Select value={material} onValueChange={setMaterial}>
              <SelectTrigger aria-label="Material">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TODOS}>Todo material</SelectItem>
                {opcoes(vivas, 'material').map((o) => (
                  <SelectItem key={o} value={o}>
                    {o}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={tratamento} onValueChange={setTratamento}>
              <SelectTrigger aria-label="Tratamento">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TODOS}>Todo tratamento</SelectItem>
                {opcoes(vivas, 'tratamento').map((o) => (
                  <SelectItem key={o} value={o}>
                    {o}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {filtradas.length === 0 ? (
          <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
            Nenhuma linha com esses filtros.
          </p>
        ) : (
          <div className="space-y-1.5">
            <p className="px-3 text-xs tabular-nums text-muted-foreground">
              {fmt(filtradas.length)} {filtradas.length === 1 ? 'linha' : 'linhas'} ·{' '}
              {fmt(filtradas.reduce((s, l) => s + l.unidades, 0))} lentes
            </p>
            <div
              className={`hidden gap-x-3 px-3 text-2xs font-semibold uppercase tracking-wider text-muted-foreground sm:grid ${COLUNAS}`}
              aria-hidden="true"
            >
              <span>Linha</span>
              <span className="text-right">Estoque</span>
              <span className="text-right">Vendeu 30d</span>
              <span>{filtro === 'negativos' ? 'Negativos' : 'Reposição'}</span>
              <span />
            </div>
            <ul className="space-y-1.5">
              {visiveis.map((l) => (
                <li key={l.codigo}>
                  <Linha linha={l} filtro={filtro} />
                </li>
              ))}
            </ul>
            {filtradas.length > RESUMIDAS && (
              <Button variant="outline" className="w-full" onClick={() => setTodas((v) => !v)}>
                {todas ? 'Mostrar menos' : `Ver todas as ${fmt(filtradas.length)} linhas`}
              </Button>
            )}
          </div>
        )}
      </section>
    </>
  );
}

function Etiqueta({ linha: l, filtro }: { linha: LinhaLente; filtro: Filtro | null }) {
  const [texto, cor] =
    filtro === 'negativos'
      ? [`${fmt(l.negativos)} ${l.negativos === 1 ? 'grau' : 'graus'}`, TOM.negativos]
      : l.repor > 0
        ? [`Repor ${pares(l.repor / 2)}`, TOM.repor]
        : l.vendeu30 > 0
          ? ['Em dia', 'bg-success-subtle text-success-strong border-success/30']
          : ['Sem venda', 'bg-muted text-muted-foreground border-border'];
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-semibold ${cor}`}
    >
      {texto}
    </span>
  );
}

function Linha({ linha: l, filtro }: { linha: LinhaLente; filtro: Filtro | null }) {
  const titulo = (
    <span className="min-w-0">
      <span className="block truncate font-semibold" title={l.nome}>
        {l.nome}
      </span>
      <span className="block truncate text-xs text-muted-foreground">{detalheDaLinha(l)}</span>
    </span>
  );
  return (
    <Link
      to={`/central/power/${l.codigo}`}
      className="block rounded-xl border border-border/80 px-3 py-2.5 transition-colors hover:border-primary/40 hover:bg-accent/60"
    >
      <span className={`hidden items-center gap-x-3 sm:grid ${COLUNAS}`}>
        {titulo}
        <span className="text-right text-base font-semibold tabular-nums">{fmt(l.unidades)}</span>
        <span className="text-right text-base tabular-nums">{fmt(l.vendeu30)}</span>
        <span>
          <Etiqueta linha={l} filtro={filtro} />
        </span>
        <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      </span>

      <span className="flex flex-col gap-1.5 sm:hidden">
        <span className="flex items-start justify-between gap-2">
          {titulo}
          <Etiqueta linha={l} filtro={filtro} />
        </span>
        <span className="flex gap-4 text-sm tabular-nums">
          <span>
            <span className="text-muted-foreground">Estoque </span>
            <span className="font-semibold">{fmt(l.unidades)}</span>
          </span>
          <span>
            <span className="text-muted-foreground">Vendeu 30d </span>
            <span className="font-semibold">{fmt(l.vendeu30)}</span>
          </span>
        </span>
      </span>
    </Link>
  );
}
