import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

/**
 * Seção em cartão que começa FECHADA: o cabeçalho inteiro é o botão, com a seta para a direita
 * fechada e para baixo aberta. O conteúdo só monta quando abre — a seção pesada (consulta ao
 * ERP, lista longa) não custa nada até alguém pedir.
 *
 * Saiu de `RemessasPorRepresentante` em 21/12/2026, quando "Perguntas para os representantes"
 * passou a nascer fechada do mesmo jeito (Erick): duas seções recolhíveis com desenhos
 * diferentes leriam como dois controles diferentes.
 */
export function SecaoRecolhivel({
  titulo,
  apoio,
  contagem,
  children,
}: {
  titulo: string;
  apoio?: string;
  /** Número ao lado do título: diz que há algo ali mesmo com a seção fechada. */
  contagem?: number;
  children: ReactNode;
}) {
  const [aberta, setAberta] = useState(false);
  const id = useId();
  return (
    // Mesmo corpo do CartaoResumo (faixa no topo, título pequeno): fechada, a seção é um
    // cartão como os outros da Visão geral, e não uma caixa de outro desenho.
    <section
      aria-labelledby={`${id}-titulo`}
      className="rounded-2xl border border-t-4 border-border/80 border-t-muted-foreground/40 bg-card shadow-xs"
    >
      <button
        type="button"
        aria-expanded={aberta}
        aria-controls={`${id}-conteudo`}
        onClick={() => setAberta((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left"
      >
        <span>
          <span
            id={`${id}-titulo`}
            className="flex items-center gap-2 text-sm font-semibold text-muted-foreground"
          >
            {titulo}
            {contagem !== undefined && (
              <span className="rounded-lg bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums text-foreground">
                {contagem}
              </span>
            )}
          </span>
          {apoio && <span className="block text-sm text-foreground">{apoio}</span>}
        </span>
        {aberta ? (
          <ChevronDown className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        )}
      </button>
      {aberta && (
        <div id={`${id}-conteudo`} className="space-y-3 border-t border-border/60 px-5 pb-4 pt-3">
          {children}
        </div>
      )}
    </section>
  );
}
