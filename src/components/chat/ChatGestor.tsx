import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Check, Loader2, MessageCircle, RotateCcw, Send, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useChatGestor, type MensagemChat } from '@/contexts/ChatGestorContext';
import { useCriarAtividadeTi } from '@/hooks/useAtividadesTi';
import { cn } from '@/lib/utils';

/**
 * Painel do chat do gestor (plano em `PLANO_CHAT_GESTOR.md`).
 *
 * Painel lateral NÃO modal: o Fábio pergunta olhando a tabela, então a página atrás continua
 * visível e clicável. Por isso o clique fora não fecha (fecharia ao mexer num filtro) e não há
 * fundo escuro.
 *
 * O chat só lê. O que ele não sabe vira um cartão "Pedido para a TI", que o Fábio pode editar;
 * só o botão "Enviar para a TI" grava em `atividades_ti`.
 */

const SUGESTOES = [
  'Resuma o que esta tela está mostrando.',
  'Qual é o maior número daqui e o que ele quer dizer?',
  'O que merece minha atenção nesta tela?',
];

export function ChatGestor({ semBarraInferior = false }: { semBarraInferior?: boolean }) {
  const { aberto, setAberto } = useChatGestor();

  return (
    <DialogPrimitive.Root open={aberto} onOpenChange={setAberto} modal={false}>
      {!aberto && (
        <DialogPrimitive.Trigger asChild>
          <Button
            size="lg"
            aria-label="Perguntar ao chat sobre esta tela"
            className={cn(
              'fixed right-4 z-40 shadow-lg md:bottom-6 md:right-6',
              // Acima da barra inferior do mobile, que tem ~4,5rem.
              semBarraInferior
                ? 'bottom-[calc(1rem+env(safe-area-inset-bottom))]'
                : 'bottom-[calc(5.5rem+env(safe-area-inset-bottom))]'
            )}
          >
            <MessageCircle />
            <span className="hidden sm:inline">Perguntar</span>
          </Button>
        </DialogPrimitive.Trigger>
      )}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          onInteractOutside={(e) => e.preventDefault()}
          // Sem roubar o foco da página ao abrir pelo atalho; o campo recebe o foco abaixo.
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-border/80 bg-card shadow-lg sm:w-[26rem] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right"
        >
          <PainelChat />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function PainelChat() {
  const { contexto, mensagens, enviando, perguntar, novaConversa } = useChatGestor();
  const [texto, setTexto] = useState('');
  const fimRef = useRef<HTMLDivElement>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    campoRef.current?.focus();
  }, []);

  useEffect(() => {
    fimRef.current?.scrollIntoView({ block: 'end' });
  }, [mensagens.length, enviando]);

  const enviar = (t = texto) => {
    if (!t.trim() || enviando) return;
    setTexto('');
    void perguntar(t);
  };

  // Enter envia, Shift+Enter quebra linha: o padrão dos chats que o Fábio já usa.
  const aoTeclar = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      enviar();
    }
  };

  return (
    <>
      <div className="flex items-start gap-2 border-b border-border/80 p-4">
        <div className="min-w-0 flex-1">
          <DialogPrimitive.Title className="text-lg font-semibold tracking-tight">
            Pergunte sobre a tela
          </DialogPrimitive.Title>
          <DialogPrimitive.Description
            className={cn(
              // O aviso quebra linha; o "Vendo: …" corta, porque o nome de tela pode ser longo.
              'mt-0.5 text-sm',
              contexto && 'truncate',
              contexto ? 'text-muted-foreground' : 'text-warning-strong'
            )}
          >
            {contexto ? `Vendo: ${contexto.tela}` : 'Esta tela ainda não mostra os números ao chat'}
          </DialogPrimitive.Description>
        </div>
        {mensagens.length > 0 && (
          <Button
            variant="ghost"
            size="icon"
            onClick={novaConversa}
            disabled={enviando}
            aria-label="Nova conversa"
            title="Nova conversa"
          >
            <RotateCcw />
          </Button>
        )}
        <DialogPrimitive.Close asChild>
          <Button variant="ghost" size="icon" aria-label="Fechar o chat">
            <X />
          </Button>
        </DialogPrimitive.Close>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain p-4">
        {mensagens.length === 0 ? (
          <div className="space-y-3 pt-6 text-center">
            <MessageCircle size={44} className="mx-auto text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground">
              O chat lê os números da tela aberta e responde. O que ele não souber vira um pedido
              para a TI, que só sai se você enviar.
            </p>
            {contexto && (
              <div className="space-y-2 pt-2">
                {SUGESTOES.map((s) => (
                  <Button
                    key={s}
                    variant="outline"
                    size="sm"
                    className="w-full justify-start whitespace-normal text-left"
                    onClick={() => enviar(s)}
                  >
                    {s}
                  </Button>
                ))}
              </div>
            )}
          </div>
        ) : (
          mensagens.map((m, i) => (
            <Bolha key={m.id} mensagem={m} anteriores={mensagens.slice(0, i + 1)} />
          ))
        )}
        {enviando && (
          <div className="max-w-[85%] space-y-2 rounded-2xl bg-muted p-3" aria-label="Respondendo">
            <Skeleton className="h-3 w-48" />
            <Skeleton className="h-3 w-32" />
          </div>
        )}
        <div ref={fimRef} />
      </div>

      <div className="border-t border-border/80 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="flex items-end gap-2">
          <Label htmlFor="pergunta-chat" className="sr-only">
            Sua pergunta
          </Label>
          <Textarea
            id="pergunta-chat"
            ref={campoRef}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={aoTeclar}
            maxLength={2000}
            rows={1}
            placeholder="Escreva sua pergunta"
            className="max-h-32 min-h-11 resize-none"
          />
          <Button
            size="icon"
            onClick={() => enviar()}
            disabled={enviando || !texto.trim()}
            aria-label="Enviar pergunta"
          >
            {enviando ? <Loader2 className="animate-spin" /> : <Send />}
          </Button>
        </div>
      </div>
    </>
  );
}

function Bolha({ mensagem: m, anteriores }: { mensagem: MensagemChat; anteriores: MensagemChat[] }) {
  const doGestor = m.papel === 'usuario';
  return (
    <div className={cn('flex flex-col gap-2', doGestor ? 'items-end' : 'items-start')}>
      <div
        className={cn(
          'max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-sm',
          doGestor && 'bg-primary text-primary-foreground',
          !doGestor && !m.erro && 'bg-muted text-foreground',
          m.erro && 'border border-destructive/30 bg-destructive-subtle text-destructive-strong'
        )}
      >
        {m.texto}
      </div>
      {m.rascunho && <CartaoPedido mensagem={m} anteriores={anteriores} />}
    </div>
  );
}

function CartaoPedido({ mensagem, anteriores }: { mensagem: MensagemChat; anteriores: MensagemChat[] }) {
  const { contexto, marcarEnviado } = useChatGestor();
  const criar = useCriarAtividadeTi();
  const [titulo, setTitulo] = useState(mensagem.rascunho?.titulo ?? '');
  const [descricao, setDescricao] = useState(mensagem.rascunho?.descricao ?? '');
  const idBase = `pedido-${mensagem.id}`;

  if (mensagem.enviado) {
    return (
      <div className="flex w-[85%] items-center gap-2 rounded-2xl border border-success/30 bg-success-subtle p-3 text-sm text-success-strong">
        <Check size={16} className="shrink-0" />
        <span className="flex-1">Pedido enviado para a TI.</span>
        <Link to="/atividades-ti" className="font-semibold underline underline-offset-2">
          Ver
        </Link>
      </div>
    );
  }

  const enviar = () => {
    criar.mutate(
      {
        titulo,
        descricao,
        tela: mensagem.tela ?? null,
        origem: 'chat',
        // A conversa até este pedido e os filtros: quem for fazer não precisa perguntar de
        // novo o que o Fábio quis dizer. Só os últimos 10 trechos, como o que foi ao modelo.
        contexto: {
          conversa: anteriores
            .filter((m) => !m.erro)
            .slice(-10)
            .map((m) => ({ papel: m.papel, texto: m.texto })),
          filtros: contexto?.filtros ?? null,
        },
      },
      {
        onSuccess: () => {
          marcarEnviado(mensagem.id);
          toast.success('Pedido enviado para a TI.');
        },
        onError: () => toast.error('Não foi possível enviar o pedido.'),
      }
    );
  };

  const tituloValido = titulo.trim().length >= 3;

  return (
    <div className="w-[85%] space-y-3 rounded-2xl border border-info/30 bg-info-subtle p-3">
      <p className="text-sm font-semibold text-info-strong">Pedido para a TI (rascunho)</p>
      <div>
        <Label htmlFor={`${idBase}-titulo`}>Título</Label>
        <Input
          id={`${idBase}-titulo`}
          value={titulo}
          onChange={(e) => setTitulo(e.target.value)}
          maxLength={200}
          className="mt-1.5"
        />
      </div>
      <div>
        <Label htmlFor={`${idBase}-descricao`}>O que você quer</Label>
        <Textarea
          id={`${idBase}-descricao`}
          value={descricao}
          onChange={(e) => setDescricao(e.target.value)}
          maxLength={5000}
          rows={4}
          className="mt-1.5"
        />
      </div>
      <Button className="w-full" onClick={enviar} disabled={criar.isPending || !tituloValido}>
        {criar.isPending && <Loader2 className="animate-spin" />}
        Enviar para a TI
      </Button>
    </div>
  );
}
