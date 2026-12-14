import { useMemo, type ReactNode } from 'react';
import { AlertTriangle, ChevronRight } from 'lucide-react';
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
import {
  DIAS_VENCIDA,
  montarCentral,
  resumirEstoqueFocco,
  somarContagens,
} from '@/lib/centralEstoque';
import { faltasDasOticas } from '@/lib/estoqueOticas';
import { resumirPeca } from '@/lib/pecasFocco';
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

interface Fonte {
  nome: string;
  /** Quando o dado foi tirado (o Ciclone: quando foi consultado). */
  quando: Date;
  /** O Ciclone é consulta na hora: mostra o horário, não o dia. */
  aoVivo: boolean;
}

interface Resumo {
  quantidade: number;
  unidade: string;
  custo: number;
  vendeu: number | null;
  /** Dias de venda que a `vendeu` cobre (30, ou o período da exportação do SSótica). */
  diasDeVenda: number;
  falta: number | null;
  /** Peças = produtos distintos com saldo (na Focco, referência + cor). `null` = a fonte não diz. */
  pecas: number | null;
  /** Estoque a preço de venda. Só a Focco tem preço de tabela; as outras fontes, só custo. */
  venda: number | null;
  /** Do que é a falta: "cores", "graus", "peças". */
  faltaDe: string;
  fonte: Fonte | null;
}

/** A data do gateway vem sem fuso ("2026-12-14T03:10"): o `Date` lê como hora local, que é a certa. */
const lerData = (iso: string | null | undefined) => (iso ? new Date(iso) : null);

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

  const focco = useMemo<Resumo | null>(() => {
    if (!interno.data || !externo.data) return null;
    const e = resumirEstoqueFocco(interno.data, externo.data);
    const linhas = pecas.data?.pecas.map(resumirPeca);
    // Peça = referência + cor: a lista vem por cor e tamanho, então junta por cor.
    const pecasComSaldo = pecas.data
      ? pecas.data.pecas.reduce((t, p) => {
          const porCor = new Map<string, number>();
          for (const c of p.cores) porCor.set(c[0], (porCor.get(c[0]) ?? 0) + c[2] + c[3] + c[4]);
          return t + [...porCor.values()].filter((q) => q > 0).length;
        }, 0)
      : null;
    return {
      quantidade: e.total,
      unidade: 'unidades',
      pecas: pecasComSaldo,
      venda: e.venda,
      custo: e.custo,
      vendeu: linhas ? linhas.reduce((s, l) => s + l.vendeu30, 0) : null,
      diasDeVenda: pecas.data?.dias_de_venda ?? 30,
      falta: linhas ? linhas.reduce((s, l) => s + l.zeradas, 0) : null,
      faltaDe: 'cores',
      fonte: { nome: 'Ciclone', quando: new Date(interno.dataUpdatedAt), aoVivo: true },
    };
  }, [interno.data, interno.dataUpdatedAt, externo.data, pecas.data]);

  const lentes = useMemo<Resumo | null>(() => {
    const p = power.data;
    if (!p) return null;
    const quando = lerData(p.gerado_em);
    return {
      quantidade: p.unidades,
      unidade: 'unidades',
      // O relatório do Microbit não traz a contagem de graus com saldo nem o preço de venda.
      pecas: null,
      venda: null,
      custo: p.custo,
      // Janela sem o relatório de um dos meses dá venda menor e um estoque que "dura" mais
      // do que dura: melhor não mostrar.
      vendeu: p.venda.completa ? p.venda.lentes.reduce((s, l) => s + l.vendeu30, 0) : null,
      diasDeVenda: 30,
      falta: p.venda.lentes.reduce((s, l) => s + l.zerados, 0),
      faltaDe: 'graus',
      fonte: quando ? { nome: 'Microbit', quando, aoVivo: false } : null,
    };
  }, [power.data]);

  const lojas = useMemo<Resumo | null>(() => {
    const o = oticas.data;
    if (!o) return null;
    const quando = lerData(o.foto);
    const periodo = o.periodo_venda;
    return {
      quantidade: o.unidades,
      unidade: 'unidades',
      pecas: o.produtos.filter((p) => p.unidades > 0).length,
      venda: null,
      custo: o.custo,
      // Sem período de venda o SSótica só diz "já vendeu um dia", que não é venda do mês.
      vendeu: periodo
        ? o.produtos.reduce(
            (s, p) => s + Object.values(p.lojas).reduce((t, l) => t + l.venda, 0),
            0
          )
        : null,
      diasDeVenda: periodo
        ? Math.round((Date.parse(periodo.ate) - Date.parse(periodo.de)) / 86_400_000) + 1
        : 30,
      falta: faltasDasOticas(o).length,
      faltaDe: 'peças',
      fonte: quando ? { nome: 'SSótica', quando, aoVivo: false } : null,
    };
  }, [oticas.data]);

  const pendencias = useMemo(() => {
    const central =
      vendedores.data && contados.data && fila.data
        ? montarCentral(vendedores.data, somarContagens(contados.data), fila.data)
        : null;
    return {
      contar: central ? central.malas.filter((m) => m.passo === 'contar').length : null,
      aprovar: central ? central.malas.filter((m) => m.passo === 'aprovar').length : null,
      zerados: lentes ? lentes.falta : null,
      trocar: oticas.data ? faltasDasOticas(oticas.data).filter((f) => f.outra).length : null,
    };
  }, [vendedores.data, contados.data, fila.data, lentes, oticas.data]);

  const focoFalhou = interno.isError || externo.isError;
  const malasFalharam = vendedores.isError || contados.isError || fila.isError;

  return (
    <>
      <FaixaDoGrupo
        partes={[
          { nome: 'Focco', resumo: focco, falhou: focoFalhou },
          { nome: 'Power', resumo: lentes, falhou: power.isError },
          { nome: 'Óticas', resumo: lojas, falhou: oticas.isError },
        ]}
      />

      <div className="grid gap-3 md:grid-cols-3">
        <Cartao
          nome="Focco"
          apoio="Óculos nas lojas e nas malas"
          resumo={focco}
          falhou={focoFalhou}
          onClick={() => onAbrir('focco')}
        />
        <Cartao
          nome="Power"
          apoio="Lentes no estoque"
          resumo={lentes}
          falhou={power.isError}
          onClick={() => onAbrir('power')}
        />
        <Cartao
          nome="Óticas"
          apoio="Produtos nas lojas"
          resumo={lojas}
          falhou={oticas.isError}
          onClick={() => onAbrir('oticas')}
        />
      </div>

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
    </>
  );
}

/**
 * Tons de uma cor só: as empresas não são estados, e verde/amarelo/vermelho aqui diriam
 * "a Power está mal". A legenda diz qual é qual.
 */
const TOM_PARTE = ['bg-primary', 'bg-primary/60', 'bg-primary/30'];

function FaixaDoGrupo({
  partes,
}: {
  partes: { nome: string; resumo: Resumo | null; falhou: boolean }[];
}) {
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
          {partes.map((p, i) =>
            p.resumo ? (
              <span
                key={p.nome}
                className={TOM_PARTE[i]}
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

function DaPara({ resumo }: { resumo: Resumo }) {
  if (resumo.vendeu === null) return null;
  if (resumo.vendeu <= 0) {
    return <p className="text-sm text-muted-foreground">Sem venda no período</p>;
  }
  const dias = Math.round(resumo.quantidade / (resumo.vendeu / resumo.diasDeVenda));
  return (
    <p className="text-sm text-muted-foreground">
      Dá para <b className="tabular-nums text-foreground">{duracao(dias)}</b> de venda
    </p>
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
  apoio,
  resumo,
  falhou,
  onClick,
}: {
  nome: string;
  apoio: string;
  resumo: Resumo | null;
  falhou: boolean;
  onClick: () => void;
}) {
  let corpo: ReactNode;
  if (resumo) {
    corpo = (
      <>
        <p className="text-4xl font-extrabold tabular-nums tracking-tight">
          {fmt(resumo.quantidade)}
          <span className="ml-2 text-base font-normal text-muted-foreground">{resumo.unidade}</span>
        </p>
        <p className="text-sm text-muted-foreground">
          {resumo.pecas !== null && (
            <>
              <b className="tabular-nums text-foreground">{fmt(resumo.pecas)}</b> peças ·{' '}
            </>
          )}
          A custo <b className="tabular-nums text-foreground">{fmtReais(resumo.custo)}</b>
        </p>
        <DaPara resumo={resumo} />
        <div className="mt-auto flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-sm">
          <span className="text-muted-foreground">
            Vendeu em {resumo.diasDeVenda} dias{' '}
            {resumo.vendeu === null ? (
              '—'
            ) : (
              <b className="tabular-nums text-foreground">{fmt(resumo.vendeu)}</b>
            )}
          </span>
          {resumo.falta === null ? (
            <Skeleton className="h-5 w-24" />
          ) : resumo.falta > 0 ? (
            <span className="font-semibold text-destructive-strong">
              Falta em <span className="tabular-nums">{fmt(resumo.falta)}</span> {resumo.faltaDe}
            </span>
          ) : (
            <span className="font-semibold text-success-strong">Nada faltando</span>
          )}
        </div>
        {resumo.fonte && <Atualizado fonte={resumo.fonte} />}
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
      className="flex min-h-48 flex-col gap-2 rounded-2xl border bg-card p-5 text-left transition-shadow hover:shadow-md"
    >
      <span className="flex w-full items-center justify-between">
        <span>
          <span className="block text-lg font-semibold">{nome}</span>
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
  partes: { nome: string; resumo: Resumo | null; falhou: boolean }[];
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
          {partes.map((p, i) => (
            <tr key={p.nome} className="border-t border-border/60">
              <td className="px-4 py-2.5 font-medium">
                <span className="flex items-center gap-2">
                  <span className={`h-2.5 w-2.5 rounded-sm ${TOM_PARTE[i]}`} aria-hidden="true" />
                  {p.nome}
                </span>
              </td>
              {p.resumo ? (
                <>
                  <td className={celula}>{ou(p.resumo.pecas, fmt)}</td>
                  <td className={celula}>{fmt(p.resumo.quantidade)}</td>
                  <td className={`${celula} border-l`}>{fmtReais(p.resumo.custo)}</td>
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
