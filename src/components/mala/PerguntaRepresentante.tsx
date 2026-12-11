import { Copy, MessageCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { linkWhatsapp } from '@/lib/centralEstoque';
import type { PerguntaMala } from '@/lib/perguntasMala';

/**
 * As perguntas de uma mala, com o botão que abre o WhatsApp já com o texto escrito. O
 * gestor ainda aperta enviar: o app não manda nada sozinho.
 */
export function PerguntaRepresentante({
  nome,
  inativo,
  telefone,
  perguntas,
  acao,
}: {
  nome: string;
  inativo?: boolean;
  telefone: string | null;
  perguntas: readonly PerguntaMala[];
  /** Ação extra ao lado do WhatsApp (na Visão geral, "Ver peças"). */
  acao?: ReactNode;
}) {
  if (perguntas.length === 0) return null;
  const mensagem = [`Olá, ${nome.split(' ')[0]}!`, ...perguntas.map((p) => p.texto)].join('\n');
  const link = linkWhatsapp(telefone, mensagem);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(mensagem);
      toast.success('Pergunta copiada.');
    } catch {
      toast.error('Não foi possível copiar a pergunta.');
    }
  };
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-warning/30 bg-warning-subtle p-4 lg:flex-row lg:items-center">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-semibold text-warning-strong">
          Pergunte a {nome}
          {inativo && <span className="font-normal"> (inativo)</span>}
        </p>
        {perguntas.map((p) => (
          <p key={p.tipo} className="text-sm tabular-nums">
            “{p.texto}”
          </p>
        ))}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {acao}
        {link ? (
          <Button asChild>
            <a href={link} target="_blank" rel="noreferrer">
              <MessageCircle className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Perguntar
            </a>
          </Button>
        ) : (
          // Sem telefone no cadastro: o texto ainda serve para colar em outra conversa.
          <Button variant="outline" onClick={() => void copiar()}>
            <Copy className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Copiar pergunta
          </Button>
        )}
      </div>
    </div>
  );
}
