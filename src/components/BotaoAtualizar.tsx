import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

/**
 * O "Atualizar" das telas que leem o ERP. Segue a regra de carregamento do DESIGN_SYSTEM.md
 * (§8, ação do usuário): o ícone gira DENTRO do botão, que fica desabilitado; ao terminar, um
 * toast diz que acabou — ou que parte falhou.
 *
 * Antes (até 21/12/2026) o botão só desabilitava e um "Atualizando..." solto aparecia ao lado
 * do título, sem dizer quando tinha acabado (Erick).
 *
 * `onAtualizar` deve devolver a promessa do `invalidateQueries`: ela só resolve quando as
 * consultas ativas voltaram, e é isso que separa "terminou" de "pediu".
 */
export function BotaoAtualizar({
  onAtualizar,
  buscando,
}: {
  onAtualizar: () => Promise<unknown>;
  /** Busca em andamento que o usuário não pediu (troca de aba, dado vencido). */
  buscando: boolean;
}) {
  const queryClient = useQueryClient();
  const [pedido, setPedido] = useState(false);
  const girando = pedido || buscando;

  const atualizar = async () => {
    setPedido(true);
    try {
      await onAtualizar();
      // O invalidate não rejeita quando uma consulta falha: a falha fica no estado dela.
      const falhou = queryClient
        .getQueryCache()
        .findAll({ type: 'active' })
        .some((q) => q.state.status === 'error');
      const hora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      if (falhou) {
        toast.error('Parte dos dados não atualizou', {
          description: 'O ERP não respondeu a tudo. O que falhou está marcado na tela.',
        });
      } else {
        toast.success('Dados atualizados', { description: `Às ${hora}` });
      }
    } finally {
      setPedido(false);
    }
  };

  return (
    <Button variant="outline" onClick={() => void atualizar()} disabled={girando}>
      <RefreshCw
        className={`mr-2 h-4 w-4 ${girando ? 'motion-safe:animate-spin' : ''}`}
        aria-hidden="true"
      />
      {girando ? 'Atualizando' : 'Atualizar'}
    </Button>
  );
}
