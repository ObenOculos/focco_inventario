import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/** Valor interno de "todos": o Radix não aceita `value=""` num item. */
export const TODOS = '__todos__';

export interface OpcaoFiltro {
  valor: string;
  rotulo: string;
}

/**
 * Filtro de escolha única com o rótulo DENTRO do gatilho ("Local: Depósito"), o mesmo
 * desenho do filtro de representante do Faturamento. Ligado (valor diferente de "todos"),
 * a borda acende: o Fábio vê de relance que a tabela está recortada.
 *
 * `valor === null` = todos. Quem chama não precisa conhecer a sentinela `TODOS`.
 */
export function FiltroSelect({
  rotulo,
  valor,
  onValor,
  opcoes,
  rotuloTodos = 'Todos',
  semTodos = false,
  className = 'sm:w-56',
}: {
  rotulo: string;
  valor: string | null;
  onValor: (v: string | null) => void;
  opcoes: readonly OpcaoFiltro[];
  rotuloTodos?: string;
  /** Sem a opção "todos": a escolha é obrigatória (ex.: mês de referência). */
  semTodos?: boolean;
  className?: string;
}) {
  return (
    <Select value={valor ?? TODOS} onValueChange={(v) => onValor(v === TODOS ? null : v)}>
      <SelectTrigger
        aria-label={rotulo}
        className={`w-full font-normal ${className} ${
          valor !== null && !semTodos ? 'border-primary/60' : ''
        }`}
      >
        <span className="truncate">
          <span className="text-muted-foreground">{rotulo}: </span>
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent>
        {!semTodos && (
          <>
            <SelectItem value={TODOS}>{rotuloTodos}</SelectItem>
            <SelectSeparator />
          </>
        )}
        {opcoes.map((o) => (
          <SelectItem key={o.valor} value={o.valor}>
            {o.rotulo}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
