import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';

/**
 * Pedidos do gestor para a TI (tabela `atividades_ti`). Hoje criados à mão; depois, pelo
 * chat do gestor, que só monta o rascunho — quem grava é o clique de quem pediu.
 */

export type SituacaoAtividade = 'nova' | 'andamento' | 'feita' | 'recusada';

export const SITUACOES: { valor: SituacaoAtividade; rotulo: string }[] = [
  { valor: 'nova', rotulo: 'Nova' },
  { valor: 'andamento', rotulo: 'Em andamento' },
  { valor: 'feita', rotulo: 'Feita' },
  { valor: 'recusada', rotulo: 'Não vai ser feita' },
];

export interface AtividadeTi {
  id: string;
  titulo: string;
  descricao: string;
  tela: string | null;
  contexto: Json | null;
  origem: 'manual' | 'chat';
  situacao: SituacaoAtividade;
  resposta: string | null;
  criado_por: string;
  autor: string;
  created_at: string;
  updated_at: string;
  concluida_em: string | null;
}

const CHAVE = ['atividades-ti'] as const;

export function useAtividadesTiQuery() {
  return useQuery({
    queryKey: CHAVE,
    queryFn: async (): Promise<AtividadeTi[]> => {
      const { data, error } = await supabase
        .from('atividades_ti')
        .select('*, autor:profiles!atividades_ti_criado_por_fkey(nome)')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []).map(({ autor, ...a }) => ({
        ...a,
        origem: a.origem as AtividadeTi['origem'],
        situacao: a.situacao as SituacaoAtividade,
        autor: (autor as { nome: string } | null)?.nome ?? '—',
      }));
    },
  });
}

export interface NovaAtividade {
  titulo: string;
  descricao: string;
  tela?: string | null;
  contexto?: Json | null;
  origem?: 'manual' | 'chat';
}

export function useCriarAtividadeTi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (nova: NovaAtividade) => {
      const { error } = await supabase.from('atividades_ti').insert({
        titulo: nova.titulo.trim(),
        descricao: nova.descricao.trim(),
        tela: nova.tela?.trim() || null,
        contexto: nova.contexto ?? null,
        origem: nova.origem ?? 'manual',
      });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CHAVE }),
  });
}

export function useAtualizarAtividadeTi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { id: string; situacao: SituacaoAtividade; resposta: string }) => {
      const { error } = await supabase
        .from('atividades_ti')
        .update({ situacao: a.situacao, resposta: a.resposta.trim() || null })
        .eq('id', a.id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CHAVE }),
  });
}
