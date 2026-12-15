import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/**
 * Quais pedidos de mala SEM nota contam na conferência (tabela `pedidos_considerados`).
 *
 * Linha existe = conta. O padrão é não contar: nenhuma conferência muda sozinha. A chave é
 * `empresa|pedido` porque o número do pedido se repete entre as empresas.
 */

const CHAVE = ['pedidos-considerados'] as const;

export const chavePedido = (empresa: number, pedido: number) => `${empresa}|${pedido}`;

export function usePedidosConsideradosQuery() {
  return useQuery({
    queryKey: CHAVE,
    queryFn: async (): Promise<ReadonlySet<string>> => {
      const { data, error } = await supabase.from('pedidos_considerados').select('empresa, pedido');
      if (error) throw error;
      return new Set((data ?? []).map((p) => chavePedido(p.empresa, p.pedido)));
    },
    staleTime: 60 * 1000,
  });
}

export function useMarcarPedido() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { empresa: number; pedido: number; considerar: boolean }) => {
      const { error } = p.considerar
        ? await supabase
            .from('pedidos_considerados')
            .upsert({ empresa: p.empresa, pedido: p.pedido }, { ignoreDuplicates: true })
        : await supabase
            .from('pedidos_considerados')
            .delete()
            .eq('empresa', p.empresa)
            .eq('pedido', p.pedido);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CHAVE }),
  });
}
