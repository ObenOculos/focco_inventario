/**
 * Peças comuns às visões das empresas na Visão geral (Focco, Power e, depois, Óticas).
 * Moram juntas para os cartões das três empresas terem a mesma forma e o mesmo
 * jeito de escrever número e dinheiro — o Fábio compara uma com a outra.
 */

import { ChevronDown } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { fmt, fmtReais } from '@/lib/formatoEstoque';

export function Local({
  rotulo,
  valor,
  apoio,
  custo,
  className = '',
  ativo,
  onClick,
}: {
  rotulo: string;
  valor: number;
  apoio?: string;
  /** Valor a custo do local: segunda leitura do quadro, em texto cheio (não cinza). */
  custo?: number;
  className?: string;
  /** Com `onClick` o quadro vira botão que abre o detalhe logo abaixo; `ativo` = aberto. */
  ativo?: boolean;
  onClick?: () => void;
}) {
  const conteudo = (
    <>
      <p className="flex w-full items-center justify-between gap-2 text-sm font-semibold text-muted-foreground">
        {rotulo}
        {onClick && (
          <ChevronDown
            className={`h-4 w-4 shrink-0 transition-transform ${ativo ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        )}
      </p>
      <p className="text-2xl font-extrabold tabular-nums">{fmt(valor)}</p>
      {custo !== undefined && (
        <p className="text-sm font-semibold tabular-nums">
          {fmtReais(custo)} <span className="font-normal text-muted-foreground">a custo</span>
        </p>
      )}
      {apoio && <p className="text-xs text-muted-foreground">{apoio}</p>}
    </>
  );
  if (!onClick) {
    return <div className={`rounded-2xl border bg-card p-3.5 ${className}`}>{conteudo}</div>;
  }
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={ativo}
      className={`flex flex-col items-start rounded-2xl border bg-card p-3.5 text-left transition-shadow hover:shadow-md ${
        ativo ? 'ring-2 ring-ring ring-offset-2' : ''
      } ${className}`}
    >
      {conteudo}
    </button>
  );
}

/**
 * Quadro de "Precisa de você": número grande que, clicado, filtra a lista de baixo (aba
 * da empresa) ou leva até a empresa (aba Geral). Sem `ativo`, é navegação: não tem estado
 * de "pressionado" para anunciar.
 */
export function Pendencia({
  numero,
  titulo,
  apoio,
  tom,
  ativo,
  onClick,
}: {
  /** `null` enquanto calcula: mostrar 0 nesse meio-tempo diria "nada a fazer". */
  numero: number | null;
  titulo: string;
  apoio: string;
  /** Classes de cor de quando há o que fazer; zerado, o quadro fica apagado. */
  tom: string;
  ativo?: boolean;
  onClick: () => void;
}) {
  const apagado = numero === null || numero === 0;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={numero === null}
      aria-pressed={ativo}
      className={`flex min-w-0 flex-col items-start gap-1 rounded-2xl border p-3.5 text-left transition-shadow hover:shadow-md disabled:cursor-wait ${
        apagado ? 'border-border bg-muted/60 text-muted-foreground' : tom
      } ${ativo ? 'ring-2 ring-ring ring-offset-2' : ''}`}
    >
      {numero === null ? (
        <Skeleton className="h-8 w-12" />
      ) : (
        <span className="text-3xl font-extrabold leading-none tabular-nums">{fmt(numero)}</span>
      )}
      <span className="w-full text-sm font-semibold leading-snug">{titulo}</span>
      <span className="w-full truncate text-xs opacity-80">{apoio}</span>
    </button>
  );
}
