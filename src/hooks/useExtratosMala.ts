import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import type { SecaoRelatorio } from '@/lib/imprimir';

/**
 * Os extratos da mala que o gerente enviou ao vendedor (tabela `extratos_mala`, ver a
 * migração para o porquê de ser um retrato gravado e não a conta ao vivo).
 *
 * A mesma consulta serve aos dois papéis: o RLS entrega ao vendedor só os dele e ao gerente
 * todos. Por isso o filtro por código aqui é para a tela do gerente, não para segurança.
 */

export interface RelatorioExtrato {
  titulo: string;
  subtitulo?: string;
  rodape?: string[];
  secoes: SecaoRelatorio[];
}

export interface ExtratoEnviado {
  id: string;
  codigo_vendedor: string;
  de: string;
  ate: string;
  titulo: string;
  conteudo: RelatorioExtrato;
  created_at: string;
}

const CHAVE = 'extratos-mala';

export function useExtratosMalaQuery(codigoVendedor?: string | null) {
  return useQuery({
    queryKey: [CHAVE, codigoVendedor ?? 'todos'],
    queryFn: async (): Promise<ExtratoEnviado[]> => {
      let q = supabase
        .from('extratos_mala')
        .select('id, codigo_vendedor, de, ate, titulo, conteudo, created_at')
        .order('created_at', { ascending: false })
        .limit(50);
      if (codigoVendedor) q = q.eq('codigo_vendedor', codigoVendedor);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []).map((e) => ({
        ...e,
        conteudo: e.conteudo as unknown as RelatorioExtrato,
      }));
    },
    staleTime: 60 * 1000,
  });
}

export function useEnviarExtrato() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: {
      codigoVendedor: string;
      de: string;
      ate: string;
      relatorio: RelatorioExtrato;
    }) => {
      const { error } = await supabase.from('extratos_mala').insert({
        codigo_vendedor: p.codigoVendedor,
        de: p.de,
        ate: p.ate,
        titulo: p.relatorio.titulo,
        conteudo: p.relatorio as unknown as Json,
      });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [CHAVE] }),
  });
}
