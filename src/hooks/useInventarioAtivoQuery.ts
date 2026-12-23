import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/**
 * A contagem que trava o envio de uma nova: `salvar_inventario` aceita uma só pendente ou em
 * revisão por vendedor. Avisar na abertura evita descobrir isso depois de contar tudo, como
 * aconteceu em 23/12/2026 com 279 itens na tela.
 *
 * A chave começa por `inventarios` para cair junto na invalidação feita após o envio.
 */
export const useInventarioAtivoQuery = (codigoVendedor: string | null | undefined, ligado: boolean) =>
  useQuery({
    queryKey: ['inventarios', codigoVendedor, 'ativo'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('inventarios')
        .select('id, status, data_inventario')
        .eq('codigo_vendedor', codigoVendedor ?? '')
        .in('status', ['pendente', 'revisao'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: ligado && !!codigoVendedor,
    // O gerente aprova enquanto o vendedor está com a tela aberta: voltar a ela confere de novo.
    staleTime: 0,
    refetchOnWindowFocus: 'always',
  });
