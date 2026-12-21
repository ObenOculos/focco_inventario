import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export interface OpcaoMarca {
  valor: string;
  /** Contagem ao lado da marca (linhas, unidades…). Ausente = sem número. */
  total?: number;
}

/**
 * Filtro de marca com MAIS DE UMA escolha, em dropdown com o rótulo dentro do gatilho
 * ("Marca: OBEN, POWER"), para ficar na mesma linha dos outros filtros.
 *
 * Saiu de `RefinoPedidos` em 21/12/2026, quando as telas de estoque da Focco trocaram o
 * alternador de uma marca só por ele (Erick): conferir OBEN e POWER juntas é pergunta
 * corriqueira, e um alternador ou `Select` de valor único não responde.
 *
 * Lista vazia = todas. Não existe "nenhuma": desmarcar a última volta para todas, porque uma
 * tabela vazia por filtro parece dado faltando.
 */
export function SeletorMarcas({
  opcoes,
  marcas,
  onMarcas,
  formatarTotal = (n) => String(n),
}: {
  opcoes: OpcaoMarca[];
  marcas: string[];
  onMarcas: (m: string[]) => void;
  formatarTotal?: (n: number) => string;
}) {
  if (opcoes.length === 0 && marcas.length === 0) return null;

  const rotulo =
    marcas.length === 0
      ? 'todas'
      : marcas.length <= 2
        ? marcas.join(', ')
        : `${marcas.length} marcas`;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          className={`w-full justify-between font-normal sm:w-52 ${
            marcas.length > 0 ? 'border-primary/60' : ''
          }`}
        >
          <span className="truncate">
            <span className="text-muted-foreground">Marca: </span>
            {rotulo}
          </span>
          <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 w-56 overflow-y-auto">
        <DropdownMenuItem onSelect={() => onMarcas([])}>Todas as marcas</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onMarcas(opcoes.map((o) => o.valor))}>
          Marcar todas
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {opcoes.map((o) => (
          <DropdownMenuCheckboxItem
            key={o.valor}
            checked={marcas.includes(o.valor)}
            // Sem isto o menu fecha a cada marca marcada, e escolher três exige
            // reabri-lo três vezes.
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(ligado) =>
              onMarcas(ligado ? [...marcas, o.valor] : marcas.filter((m) => m !== o.valor))
            }
          >
            <span className="min-w-0 truncate">{o.valor}</span>
            {o.total !== undefined && (
              <span className="ml-auto pl-3 tabular-nums text-muted-foreground">
                {formatarTotal(o.total)}
              </span>
            )}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
