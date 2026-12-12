import { useMemo, type ReactNode } from 'react';
import { AlertTriangle, ChevronRight } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { useEstoqueExternoQuery, useEstoqueInternoQuery } from '@/hooks/usePanoramaQuery';
import { useFoccoPecasQuery } from '@/hooks/useFoccoPecasQuery';
import { useOticasEstoqueQuery } from '@/hooks/useOticasEstoqueQuery';
import { usePowerEstoqueQuery } from '@/hooks/usePowerEstoqueQuery';
import { resumirEstoqueFocco } from '@/lib/centralEstoque';
import { faltasDasOticas } from '@/lib/estoqueOticas';
import { resumirPeca } from '@/lib/pecasFocco';
import { fmt, fmtReais } from '@/lib/formatoEstoque';

/**
 * Aba "Geral" da Visão geral: as três empresas lado a lado, num cartão cada.
 *
 * Pedido do Erick (12/12/2026): Geral > Focco > Power > Óticas. Só mostra o que as abas
 * de cada empresa já calculam, com as MESMAS funções (`resumirEstoqueFocco`,
 * `resumirPeca`, `faltasDasOticas`): o número do resumo tem de ser o que se vê ao abrir
 * a empresa. As consultas são as mesmas também, então abrir a aba depois sai do cache.
 */

type Empresa = 'focco' | 'power' | 'oticas';

interface Resumo {
  quantidade: number;
  unidade: string;
  custo: number;
  vendeu: number | null;
  falta: number | null;
  /** Do que é a falta: "cores", "graus", "produtos". */
  faltaDe: string;
}

export function ResumoGeral({ onAbrir }: { onAbrir: (e: Empresa) => void }) {
  const interno = useEstoqueInternoQuery({ nivel: 'modelo' });
  const externo = useEstoqueExternoQuery({ nivel: 'categoria' });
  const pecas = useFoccoPecasQuery();
  const power = usePowerEstoqueQuery();
  const oticas = useOticasEstoqueQuery();

  const focco = useMemo<Resumo | null>(() => {
    if (!interno.data || !externo.data) return null;
    const e = resumirEstoqueFocco(interno.data, externo.data);
    const linhas = pecas.data?.pecas.map(resumirPeca);
    return {
      quantidade: e.total,
      unidade: 'óculos',
      custo: e.custo,
      vendeu: linhas ? linhas.reduce((s, l) => s + l.vendeu30, 0) : null,
      falta: linhas ? linhas.reduce((s, l) => s + l.zeradas, 0) : null,
      faltaDe: 'cores',
    };
  }, [interno.data, externo.data, pecas.data]);

  const lentes = useMemo<Resumo | null>(() => {
    const p = power.data;
    if (!p) return null;
    return {
      quantidade: p.unidades,
      unidade: 'lentes',
      custo: p.custo,
      vendeu: p.venda.lentes.reduce((s, l) => s + l.vendeu30, 0),
      falta: p.venda.lentes.reduce((s, l) => s + l.zerados, 0),
      faltaDe: 'graus',
    };
  }, [power.data]);

  const lojas = useMemo<Resumo | null>(() => {
    const o = oticas.data;
    if (!o) return null;
    return {
      quantidade: o.unidades,
      unidade: 'unidades',
      custo: o.custo,
      // Sem período de venda o SSótica só diz "já vendeu um dia", que não é venda do mês.
      vendeu: o.periodo_venda
        ? o.produtos.reduce(
            (s, p) => s + Object.values(p.lojas).reduce((t, l) => t + l.venda, 0),
            0
          )
        : null,
      falta: faltasDasOticas(o).length,
      faltaDe: 'produtos',
    };
  }, [oticas.data]);

  return (
    <div className="grid gap-3 md:grid-cols-3">
      <Cartao
        nome="Focco"
        apoio="Óculos nas lojas e nas malas"
        resumo={focco}
        falhou={interno.isError || externo.isError}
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
          A custo <b className="tabular-nums text-foreground">{fmtReais(resumo.custo)}</b>
        </p>
        <div className="mt-auto flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-sm">
          <span className="text-muted-foreground">
            Vendeu em 30 dias{' '}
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
