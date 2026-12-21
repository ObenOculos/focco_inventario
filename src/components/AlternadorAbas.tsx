import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export interface AbaDoAlternador<T extends string> {
  valor: T;
  rotulo: string;
}

/**
 * Troca de aba no formato "< Vendas >" (Erick, 21/12/2026): divide a linha com o seletor de
 * empresa em vez de ocupar uma linha só para as abas.
 *
 * As setas andam uma aba, em ciclo (Erick): depois da última vem a primeira. O nome do meio
 * abre a lista inteira, para ir direto a qualquer uma.
 *
 * Mesmo desenho do `Segmentado` ao lado — trilho de 44px, segmento de 36px, `text-xs`
 * semibold, o ativo em `bg-card` — e sem ícones (Erick): os dois controles da linha leem como
 * um par. Largura fixa: com o nome mudando de tamanho, as setas pulariam a cada clique.
 */
export function AlternadorAbas<T extends string>({
  nome,
  abas,
  valor,
  onValor,
}: {
  /** `aria-label` do grupo. */
  nome: string;
  abas: readonly AbaDoAlternador<T>[];
  valor: T;
  onValor: (v: T) => void;
}) {
  const i = Math.max(
    0,
    abas.findIndex((a) => a.valor === valor)
  );
  const atual = abas[i];
  const anterior = abas[(i - 1 + abas.length) % abas.length];
  const proxima = abas[(i + 1) % abas.length];
  const seta =
    'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground';

  return (
    <div
      role="group"
      aria-label={nome}
      className="flex h-11 shrink-0 items-center rounded-xl bg-muted/60 p-1"
    >
      <button
        type="button"
        className={seta}
        onClick={() => onValor(anterior.valor)}
        aria-label={`Anterior: ${anterior.rotulo}`}
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="inline-flex h-9 w-36 items-center justify-center whitespace-nowrap rounded-lg bg-card px-3 text-xs font-semibold text-foreground shadow-2xs transition-colors"
            aria-label={`${atual.rotulo}, aba ${i + 1} de ${abas.length}. Ver todas as abas`}
          >
            <span className="truncate" aria-live="polite">
              {atual.rotulo}
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="w-48">
          {abas.map((a) => (
            <DropdownMenuItem key={a.valor} onSelect={() => onValor(a.valor)} className="gap-2">
              <span className="flex-1">{a.rotulo}</span>
              {a.valor === valor && <Check className="h-4 w-4" aria-hidden="true" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <button
        type="button"
        className={seta}
        onClick={() => onValor(proxima.valor)}
        aria-label={`Próxima: ${proxima.rotulo}`}
      >
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
