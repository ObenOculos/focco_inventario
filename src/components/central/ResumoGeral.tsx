import { useMemo, type ReactNode } from 'react';
import { useContextoDaTela } from '@/contexts/ChatGestorContext';
import { AlertTriangle, CheckCircle2, ChevronRight } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { Pendencia } from '@/components/central/estoqueGrupoUi';
import {
  useEstoqueExternoQuery,
  useEstoqueInternoQuery,
  useEstoqueInventariadoQuery,
} from '@/hooks/usePanoramaQuery';
import { useFoccoPecasQuery } from '@/hooks/useFoccoPecasQuery';
import { useOticasEstoqueQuery } from '@/hooks/useOticasEstoqueQuery';
import { usePowerEstoqueQuery } from '@/hooks/usePowerEstoqueQuery';
import { useInventariosAguardandoQuery } from '@/hooks/useDashboardQuery';
import { useVendedoresQuery } from '@/hooks/useVendedoresQuery';
import { DIAS_VENCIDA } from '@/lib/centralEstoque';
import {
  pendenciasDoGrupo,
  resumoFocco,
  resumoOticas,
  resumoPower,
  tabelaDoGrupo,
  type Fonte,
  type Resumo,
} from '@/lib/resumoGrupo';
import { fmt, fmtReais } from '@/lib/formatoEstoque';

/**
 * Aba "Geral" da Visão geral: o grupo inteiro numa tela.
 *
 * Pedido do Erick (12/12/2026): Geral > Focco > Power > Óticas. Em 14/12 ele achou a aba
 * "vazia" com só os três cartões, e ela ganhou o total do grupo no topo, quanto tempo cada
 * estoque dura, a data de cada fonte e as pendências das três empresas juntas.
 *
 * Só mostra o que as abas de cada empresa já calculam, com as MESMAS funções
 * (`resumirEstoqueFocco`, `resumirPeca`, `faltasDasOticas`, `montarCentral`): o número do
 * resumo tem de ser o que se vê ao abrir a empresa. As consultas também são as mesmas, então
 * abrir a aba depois sai do cache.
 */

type Empresa = 'focco' | 'power' | 'oticas';

/**
 * As duas fontes que não são o Ciclone são baixadas por robô uma vez por dia (Power às 3h,
 * Óticas às 7h45). Passou disto, o robô falhou: em 13 e 14/12/2026 o Microbit travou por
 * licença e a Power ficou dois dias parada sem a tela dizer nada.
 */
const HORAS_DADO_VELHO = 30;

export function ResumoGeral({
  onAbrir,
}: {
  /** `aba` só existe na Focco: as pendências de mala abrem direto em "Malas e contagens". */
  onAbrir: (e: Empresa, aba?: 'malas') => void;
}) {
  const interno = useEstoqueInternoQuery({ nivel: 'modelo' });
  const externo = useEstoqueExternoQuery({ nivel: 'categoria' });
  const pecas = useFoccoPecasQuery();
  const power = usePowerEstoqueQuery();
  const oticas = useOticasEstoqueQuery();
  // As mesmas três consultas da aba Focco: o "Precisa de você" daqui e o de lá contam igual.
  const vendedores = useVendedoresQuery();
  const contados = useEstoqueInventariadoQuery(true);
  const fila = useInventariosAguardandoQuery(true);

  // As contas moram em `resumoGrupo.ts`, que o conector MCP também usa: o número que o
  // ChatGPT do Fábio cita tem de ser o mesmo destes cartões.
  const focco = useMemo<Resumo | null>(
    () =>
      interno.data && externo.data
        ? resumoFocco(interno.data, externo.data, pecas.data, new Date(interno.dataUpdatedAt))
        : null,
    [interno.data, interno.dataUpdatedAt, externo.data, pecas.data]
  );
  const lentes = useMemo(() => (power.data ? resumoPower(power.data) : null), [power.data]);
  const lojas = useMemo(() => (oticas.data ? resumoOticas(oticas.data) : null), [oticas.data]);
  const pendencias = useMemo(
    () =>
      pendenciasDoGrupo({
        vendedores: vendedores.data,
        contados: contados.data,
        fila: fila.data,
        power: lentes,
        oticas: oticas.data,
      }),
    [vendedores.data, contados.data, fila.data, lentes, oticas.data]
  );

  const focoFalhou = interno.isError || externo.isError;
  const malasFalharam = vendedores.isError || contados.isError || fila.isError;

  // O que o chat do gestor enxerga nesta aba: os mesmos números dos cartões e do "Precisa de
  // você". Fonte que falhou ou ainda carrega vai como `null`, e o chat diz que não tem o dado.
  const tabela = tabelaDoGrupo({ focco, power: lentes, oticas: lojas }, pendencias, {
    focco: focoFalhou,
    power: power.isError,
    oticas: oticas.isError,
  });
  useContextoDaTela({
    tela: 'Central › Geral',
    tabelas: [{ titulo: tabela.titulo, colunas: tabela.colunas, linhas: tabela.linhas }],
    indicadores: tabela.indicadores,
    observacoes: tabela.observacoes,
  });

  // "Precisa de você" vem primeiro (Erick, 21/12/2026): é o que pede ação, e no fim da página
  // ficava abaixo da dobra.
  return (
    <>
      <section aria-labelledby="precisa-grupo" className="space-y-3">
        <h2 id="precisa-grupo" className="text-lg font-semibold">
          Precisa de você
        </h2>
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <Pendencia
            numero={pendencias.aprovar}
            titulo="Contagens a aprovar"
            apoio={malasFalharam ? 'Focco · fora do ar' : 'Focco · confira e aprove'}
            tom="bg-warning-subtle text-warning-strong border-warning/30"
            onClick={() => onAbrir('focco', 'malas')}
          />
          <Pendencia
            numero={pendencias.contar}
            titulo={`Malas sem contar há +${DIAS_VENCIDA} dias`}
            apoio={malasFalharam ? 'Focco · fora do ar' : 'Focco · peça a contagem'}
            tom="bg-destructive-subtle text-destructive-strong border-destructive/30"
            onClick={() => onAbrir('focco', 'malas')}
          />
          <Pendencia
            numero={pendencias.zerados}
            titulo="Graus zerados que vendem"
            apoio={power.isError ? 'Power · fora do ar' : 'Power · repor'}
            tom="bg-destructive-subtle text-destructive-strong border-destructive/30"
            onClick={() => onAbrir('power')}
          />
          <Pendencia
            numero={pendencias.trocar}
            titulo="Falta numa loja, outra tem"
            apoio={oticas.isError ? 'Óticas · fora do ar' : 'Óticas · mandar entre lojas'}
            tom="bg-info-subtle text-info-strong border-info/30"
            onClick={() => onAbrir('oticas')}
          />
        </div>
      </section>

      <FaixaDoGrupo
        partes={[
          { nome: 'Focco', empresa: 'focco', resumo: focco, falhou: focoFalhou },
          { nome: 'Power', empresa: 'power', resumo: lentes, falhou: power.isError },
          { nome: 'Óticas', empresa: 'oticas', resumo: lojas, falhou: oticas.isError },
        ]}
      />

      <div className="grid gap-3 md:grid-cols-3">
        <Cartao
          nome="Focco"
          empresa="focco"
          apoio="Óculos nas lojas e nas malas"
          resumo={focco}
          falhou={focoFalhou}
          onClick={() => onAbrir('focco')}
        />
        <Cartao
          nome="Power"
          empresa="power"
          apoio="Lentes no estoque"
          resumo={lentes}
          falhou={power.isError}
          onClick={() => onAbrir('power')}
        />
        <Cartao
          nome="Óticas"
          empresa="oticas"
          apoio="Produtos nas lojas"
          resumo={lojas}
          falhou={oticas.isError}
          onClick={() => onAbrir('oticas')}
        />
      </div>

    </>
  );
}

/**
 * A cor de cada empresa (tokens `empresa-*`, ver o index.css). Até 21/12/2026 eram três tons
 * do mesmo azul, e o das Óticas quase sumia no branco: a barra e a legenda não diziam qual era
 * qual. As cores novas não são de estado — verde/âmbar/vermelho diriam "a Power está mal".
 * Classes escritas inteiras de propósito: o Tailwind não enxerga classe montada.
 */
const COR: Record<Empresa, { solida: string }> = {
  focco: { solida: 'bg-empresa-focco' },
  power: { solida: 'bg-empresa-power' },
  oticas: { solida: 'bg-empresa-oticas' },
};

interface Parte {
  nome: string;
  empresa: Empresa;
  resumo: Resumo | null;
  falhou: boolean;
}

function FaixaDoGrupo({ partes }: { partes: Parte[] }) {
  const carregando = partes.some((p) => !p.resumo && !p.falhou);
  if (carregando) {
    return <Skeleton className="h-36 rounded-2xl" />;
  }

  const comDado = partes.filter((p) => p.resumo);
  const fora = partes.filter((p) => !p.resumo).map((p) => p.nome);
  const total = comDado.reduce((s, p) => s + p.resumo!.custo, 0);
  const pct = (custo: number) => (total > 0 ? Math.round((custo / total) * 100) : 0);
  const descricao = comDado.map((p) => `${p.nome} ${pct(p.resumo!.custo)}%`).join(', ');

  return (
    <section aria-labelledby="estoque-grupo" className="space-y-3 rounded-2xl border bg-card p-5">
      <div>
        <h2 id="estoque-grupo" className="text-sm font-semibold text-muted-foreground">
          Estoque do grupo, a custo
        </h2>
        <p className="text-4xl font-extrabold tabular-nums tracking-tight">{fmtReais(total)}</p>
        {fora.length > 0 && (
          <p className="flex items-center gap-1.5 text-xs font-semibold text-destructive-strong">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Sem {fora.join(' e ')}, fora do ar agora
          </p>
        )}
      </div>

      {total > 0 && (
        <div
          className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-muted"
          role="img"
          aria-label={descricao}
        >
          {partes.map((p) =>
            p.resumo ? (
              <span
                key={p.nome}
                className={COR[p.empresa].solida}
                style={{ width: `${(p.resumo.custo / total) * 100}%` }}
              />
            ) : null
          )}
        </div>
      )}

      <TabelaDoGrupo partes={partes} total={total} pct={pct} />
    </section>
  );
}

/** "Dá para 5 meses": dia vira mês a partir de 2 meses, mês vira ano a partir de 2 anos. */
function duracao(dias: number) {
  if (dias < 60) return `${dias} ${dias === 1 ? 'dia' : 'dias'}`;
  if (dias < 730) return `${Math.round(dias / 30)} meses`;
  return `${Math.round(dias / 365)} anos`;
}

/** Quanto o estoque dura no ritmo de venda do período; `null` quando a fonte não diz a venda. */
function quantoDura(resumo: Resumo): string | null {
  if (resumo.vendeu === null) return null;
  if (resumo.vendeu <= 0) return 'Sem venda';
  return duracao(Math.round(resumo.quantidade / (resumo.vendeu / resumo.diasDeVenda)));
}

/**
 * Um dado do cartão: rótulo pequeno em cima, valor forte embaixo. Antes era uma frase ("1.375
 * peças · A custo R$ 879 mil · Dá para 19 meses de venda") e o olho tinha de ler tudo para
 * achar o número (Erick, 21/12/2026: "bater o olho e já entender").
 */
function Dado({ rotulo, valor }: { rotulo: string; valor: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-xs font-medium text-muted-foreground">{rotulo}</span>
      <span className="truncate text-lg font-bold tabular-nums leading-tight">{valor}</span>
    </span>
  );
}

const doisDigitos = (n: number) => String(n).padStart(2, '0');

function Atualizado({ fonte }: { fonte: Fonte }) {
  const q = fonte.quando;
  const horas = (Date.now() - q.getTime()) / 3_600_000;
  const velho = !fonte.aoVivo && horas > HORAS_DADO_VELHO;
  const dias = Math.floor(horas / 24);
  const hora = `${doisDigitos(q.getHours())}:${doisDigitos(q.getMinutes())}`;
  const dia = `${doisDigitos(q.getDate())}/${doisDigitos(q.getMonth() + 1)}`;
  const texto = fonte.aoVivo
    ? `${fonte.nome} · consultado às ${hora}`
    : `${fonte.nome} · ${dia} ${hora}${velho ? ` · há ${dias} ${dias === 1 ? 'dia' : 'dias'}` : ''}`;
  return (
    <span
      className={`flex items-center gap-1 text-xs ${
        velho ? 'font-semibold text-destructive-strong' : 'text-muted-foreground'
      }`}
    >
      {velho && <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />}
      {texto}
    </span>
  );
}

function Cartao({
  nome,
  empresa,
  apoio,
  resumo,
  falhou,
  onClick,
}: {
  nome: string;
  empresa: Empresa;
  apoio: string;
  resumo: Resumo | null;
  falhou: boolean;
  onClick: () => void;
}) {
  let corpo: ReactNode;
  if (resumo) {
    const dura = quantoDura(resumo);
    corpo = (
      <>
        <span className="block text-4xl font-extrabold tabular-nums tracking-tight">
          {fmt(resumo.quantidade)}
          <span className="ml-2 text-base font-medium text-muted-foreground">{resumo.unidade}</span>
        </span>
        {/* Os quatro dados sempre no mesmo lugar nos três cartões, com "—" no que a fonte não
            informa: com a Power sem peças, os outros escorregavam e o olho perdia a posição. */}
        <span className="grid grid-cols-2 gap-x-4 gap-y-3 border-t pt-3">
          <Dado rotulo="A custo" valor={fmtReais(resumo.custo)} />
          <Dado rotulo="Peças" valor={resumo.pecas === null ? '—' : fmt(resumo.pecas)} />
          <Dado
            rotulo={`Vendeu em ${resumo.diasDeVenda} dias`}
            valor={resumo.vendeu === null ? '—' : fmt(resumo.vendeu)}
          />
          <Dado rotulo="Dura, nesse ritmo" valor={dura ?? '—'} />
        </span>
        <span className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
          {resumo.falta === null ? (
            <Skeleton className="h-7 w-32" />
          ) : resumo.falta > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-destructive-subtle px-2.5 py-1 text-sm font-semibold text-destructive-strong">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              {/* Num span só: solto, cada pedaço vira item do flex e ganha o `gap` no meio. */}
              <span className="tabular-nums">
                Falta em {fmt(resumo.falta)} {resumo.faltaDe}
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-success-subtle px-2.5 py-1 text-sm font-semibold text-success-strong">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Nada faltando
            </span>
          )}
          {resumo.fonte && <Atualizado fonte={resumo.fonte} />}
        </span>
      </>
    );
  } else if (falhou) {
    corpo = (
      <p className="flex items-center gap-2 text-sm text-destructive-strong">
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        Fora do ar agora.
      </p>
    );
  } else {
    corpo = (
      <div className="space-y-2">
        <Skeleton className="h-10 w-40" />
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-5 w-full" />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Abrir ${nome}`}
      className="relative flex min-h-48 flex-col gap-3 overflow-hidden rounded-2xl border bg-card p-5 pt-6 text-left shadow-xs transition-shadow hover:shadow-md"
    >
      {/* A faixa da empresa: o olho acha a Power pela cor antes de ler o nome. */}
      <span className={`absolute inset-x-0 top-0 h-1.5 ${COR[empresa].solida}`} aria-hidden="true" />
      <span className="flex w-full items-center justify-between">
        <span>
          <span className="block text-lg font-bold">{nome}</span>
          <span className="block text-xs text-muted-foreground">{apoio}</span>
        </span>
        <ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
      </span>
      {corpo}
    </button>
  );
}

/**
 * As três empresas lado a lado, cada número na sua coluna (Erick, 14/12/2026: "tudo claro por
 * coluna"). Peça = produto distinto; unidade = quantidade. "—" é o que a fonte não informa.
 */
function TabelaDoGrupo({
  partes,
  total,
  pct,
}: {
  partes: Parte[];
  total: number;
  pct: (custo: number) => number;
}) {
  const comDado = partes.filter((p): p is typeof p & { resumo: Resumo } => !!p.resumo);
  const soma = (f: (r: Resumo) => number) => comDado.reduce((t, p) => t + f(p.resumo), 0);
  const celula = 'px-3 py-2.5 text-right tabular-nums';
  const ou = (n: number | null, f: (n: number) => string) => (n === null ? '—' : f(n));

  return (
    <div className="overflow-x-auto rounded-xl border border-border/80">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="px-4 py-3 text-left">Empresa</th>
            <th className="px-3 py-3 text-right">Peças</th>
            <th className="px-3 py-3 text-right">Unidades</th>
            <th className="border-l px-3 py-3 text-right">Custo</th>
            <th className="px-3 py-3 text-right">Preço de venda</th>
            <th className="px-4 py-3 text-right">% do custo</th>
          </tr>
        </thead>
        <tbody>
          {partes.map((p) => (
            <tr key={p.nome} className="border-t border-border/60">
              <td className="px-4 py-2.5 font-semibold">
                <span className="flex items-center gap-2">
                  <span className={`h-3 w-3 rounded-sm ${COR[p.empresa].solida}`} aria-hidden="true" />
                  {p.nome}
                </span>
              </td>
              {p.resumo ? (
                <>
                  <td className={celula}>{ou(p.resumo.pecas, fmt)}</td>
                  <td className={celula}>{fmt(p.resumo.quantidade)}</td>
                  <td className={`${celula} border-l font-semibold`}>{fmtReais(p.resumo.custo)}</td>
                  <td className={celula}>{ou(p.resumo.venda, fmtReais)}</td>
                  <td className={`${celula} px-4`}>{pct(p.resumo.custo)}%</td>
                </>
              ) : (
                <td colSpan={5} className="px-4 py-2.5 text-right text-muted-foreground">
                  {p.falhou ? 'Fora do ar agora' : 'Carregando…'}
                </td>
              )}
            </tr>
          ))}
          <tr className="border-t-2 bg-muted/40 font-semibold">
            <td className="px-4 py-2.5">Grupo</td>
            <td className={celula}>{fmt(soma((r) => r.pecas ?? 0))}</td>
            <td className={celula}>{fmt(soma((r) => r.quantidade))}</td>
            <td className={`${celula} border-l`}>{fmtReais(total)}</td>
            <td className={celula}>{fmtReais(soma((r) => r.venda ?? 0))}</td>
            <td className={`${celula} px-4`}>100%</td>
          </tr>
        </tbody>
      </table>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">
        Peça é o produto distinto; unidade é a quantidade. Power e Óticas não informam preço de
        venda, e a Power não informa peças: o total dessas colunas é só do que tem dado.
      </p>
    </div>
  );
}
