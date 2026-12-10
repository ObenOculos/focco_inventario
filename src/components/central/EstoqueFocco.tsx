import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { format, startOfMonth } from 'date-fns';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useEntradasQuery,
  useSaidasQuery,
  type EstoqueExterno,
  type EstoqueInterno,
} from '@/hooks/usePanoramaQuery';
import { ehOculos } from '@/lib/centralEstoque';
import { ENTRADA_TRANSFERENCIA, SAIDA_TRANSFERENCIA } from '@/lib/panoramaComparativo';
import { LOJAS } from '@/lib/gerarXmlCiclone';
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
}

export function EstoqueFocco({ interno, externo, falhou, onTentarDeNovo }: Props) {
  // Mês corrente, do dia 1 até hoje. Mesma régua do Panorama: a remessa para a mala e o
  // retorno dela são mercadoria mudando de lugar dentro do grupo, não entrada nem saída.
  const mes = useMemo(() => {
    const hoje = new Date();
    return { de: format(startOfMonth(hoje), 'yyyy-MM-dd'), ate: format(hoje, 'yyyy-MM-dd') };
  }, []);
  const saidas = useSaidasQuery(mes);
  const entradas = useEntradasQuery(mes);

  const focco = useMemo(() => {
    if (!interno || !externo) return null;
    const porLoja = new Map<number, number>(LOJAS.map((l) => [l.codigo, 0]));
    let custo = 0;
    for (const l of interno) {
      if (!ehOculos(l.tipo)) continue;
      porLoja.set(l.empresa, (porLoja.get(l.empresa) ?? 0) + l.quantidade);
      custo += l.custo;
    }
    let malas = 0;
    const quais = new Set<number>();
    for (const l of externo) {
      if (!ehOculos(l.tipo)) continue;
      malas += l.quantidade;
      custo += l.custo;
      if (l.terceiro_cod !== null && l.quantidade > 0) quais.add(l.terceiro_cod);
    }
    const lojas = [...porLoja.entries()].map(([codigo, quantidade]) => ({
      rotulo: LOJAS.find((l) => l.codigo === codigo)?.nome ?? `Loja ${codigo}`,
      quantidade,
    }));
    const naLoja = lojas.reduce((s, l) => s + l.quantidade, 0);
    return { lojas, malas, quantasMalas: quais.size, total: naLoja + malas, custo };
  }, [interno, externo]);

  const fluxo = useMemo(() => {
    if (!saidas.data || !entradas.data) return null;
    let saiu = 0;
    let entrou = 0;
    for (const l of saidas.data) {
      if (ehOculos(l.tipo) && l.classif_operacao !== SAIDA_TRANSFERENCIA) saiu += l.quantidade;
    }
    for (const l of entradas.data) {
      if (ehOculos(l.tipo) && l.classif_entrada !== ENTRADA_TRANSFERENCIA) entrou += l.quantidade;
    }
    return { saiu, entrou };
  }, [saidas.data, entradas.data]);

  return (
    <section aria-labelledby="estoque-focco" className="space-y-4 rounded-2xl border bg-card p-5">
      <h2 id="estoque-focco" className="text-lg font-semibold">
        Estoque da Focco
      </h2>

      {focco ? (
        <>
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
            <p className="text-4xl font-extrabold tabular-nums tracking-tight">
              {fmt(focco.total)}
              <span className="ml-2 text-base font-normal text-muted-foreground">óculos</span>
            </p>
            <p className="text-sm text-muted-foreground">
              A custo <span className="font-semibold text-foreground tabular-nums">{fmtReais(focco.custo)}</span>
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {focco.lojas.map((l) => (
              <Local key={l.rotulo} rotulo={l.rotulo} valor={l.quantidade} />
            ))}
            {/* No celular, as duas lojas dividem a linha e as malas ficam com a de baixo
                inteira — sozinha à esquerda, a terceira parecia uma peça faltando. */}
            <Local
              className="col-span-2 sm:col-span-1"
              rotulo="Nas malas"
              valor={focco.malas}
              apoio={`${focco.quantasMalas} ${focco.quantasMalas === 1 ? 'mala' : 'malas'}`}
            />
          </div>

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
                    <ArrowUpRight className="h-4 w-4 text-info-strong" aria-hidden="true" />
                    Saiu <b className="tabular-nums">{fmt(fluxo.saiu)}</b>
                  </span>
                </>
              ) : saidas.isError || entradas.isError ? (
                <span className="text-muted-foreground">ERP fora do ar</span>
              ) : (
                <Skeleton className="h-5 w-40" />
              )}
            </div>
            <Button variant="ghost" asChild>
              <Link to="/panorama">
                Ver detalhamento
                <ChevronRight className="ml-1 h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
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
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-20 rounded-2xl" />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
