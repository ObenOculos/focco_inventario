import { useRef } from 'react';
import { Check, Minus, Plus } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { quantidadeNoLote, totalDoLote, type Lote } from '@/lib/loteBipagem';
import type { ItemContagem } from '@/lib/recontagem';
import { somErro } from '@/lib/somBipe';

/**
 * A pausa da bipagem por lote: "você bipou isto, confere?".
 *
 * O FOCO FICA NA CAIXA, NUNCA EM UM BOTÃO. O leitor físico é um teclado que termina em
 * Enter: com o foco no "Confere", um bipe distraído confirmaria o lote sozinho. Por isso o
 * foco também volta para a caixa depois de cada toque no `−` e no `+`, e Esc não fecha.
 */
interface Props {
  lote: Lote;
  items: readonly ItemContagem[];
  /** Soma (ou tira) da contagem; o lote acompanha. */
  onAjustar: (codigo: string, delta: number) => void;
  onConfirmar: () => void;
}

export function DialogConferirLote({ lote, items, onAjustar, onConfirmar }: Props) {
  const caixaRef = useRef<HTMLDivElement | null>(null);
  const total = totalDoLote(lote);
  const pecas = lote.itens.filter((i) => quantidadeNoLote(i) > 0).length;

  const ajustar = (codigo: string, delta: number) => {
    onAjustar(codigo, delta);
    caixaRef.current?.focus();
  };

  return (
    <AlertDialog open={lote.pausado}>
      <AlertDialogContent
        ref={caixaRef}
        className="flex max-h-[90vh] flex-col"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          caixaRef.current?.focus();
        }}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          // Enter na caixa é o fim de um bipe feito durante a pausa: ele não conta.
          if (e.key === 'Enter' && e.target === caixaRef.current) somErro();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Você bipou as seguintes peças. Confere?</AlertDialogTitle>
          <AlertDialogDescription className="tabular-nums">
            {total} {total === 1 ? 'unidade' : 'unidades'} em {pecas}{' '}
            {pecas === 1 ? 'peça' : 'peças'}. Se algo estiver errado, corrija aqui.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <ul className="min-h-0 flex-1 divide-y divide-border/80 overflow-y-auto rounded-xl border border-border/80">
          {lote.itens.map((i) => {
            const quantidade = quantidadeNoLote(i);
            return (
              <li key={i.codigo} className="flex items-center justify-between gap-3 px-3.5 py-2">
                <div className="min-w-0">
                  <p className="font-mono text-base font-bold tracking-wide text-foreground">
                    {i.codigo}
                  </p>
                  <p className="truncate text-sm text-muted-foreground">
                    {items.find((x) => x.codigo_auxiliar === i.codigo)?.nome_produto}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={`Diminuir 1 de ${i.codigo}`}
                    disabled={quantidade === 0}
                    onClick={() => ajustar(i.codigo, -1)}
                  >
                    <Minus size={16} />
                  </Button>
                  <span className="w-9 text-center text-lg font-bold tabular-nums">
                    {quantidade}
                  </span>
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={`Somar 1 em ${i.codigo}`}
                    onClick={() => ajustar(i.codigo, 1)}
                  >
                    <Plus size={16} />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>

        <AlertDialogFooter>
          <Button size="lg" className="w-full" onClick={onConfirmar}>
            <Check className="mr-2" size={16} />
            Confere, continuar bipando
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
