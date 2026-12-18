import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';

/**
 * Chat do gestor: estado compartilhado (plano em `PLANO_CHAT_GESTOR.md`).
 *
 * Mora acima do roteador, e não no `AppLayout`, porque cada página monta o próprio
 * `AppLayout`: dentro dele a conversa sumiria a cada troca de tela, justo quando o Fábio
 * passa da aba Geral para a Focco para continuar o mesmo assunto.
 *
 * O que o chat "vê" é o que a tela declarou com `useContextoDaTela`: as mesmas linhas que ela
 * desenha. O chat não recalcula nada, então o número que ele cita é o número da tela.
 */

export type Celula = string | number | null;

export interface TabelaDaTela {
  titulo: string;
  colunas: string[];
  linhas: Celula[][];
  /** Linha de total, se a tela mostra uma. Vai sempre, mesmo quando as linhas são cortadas. */
  total?: Celula[];
}

export interface ContextoDaTela {
  /** Como o Fábio chama a tela: "Central › Geral". */
  tela: string;
  /** Filtros ativos, em texto: { Período: "01/11/2026 a 30/11/2026", Marca: "Todas" }. */
  filtros?: Record<string, string>;
  /** Indicadores soltos (cartões): { "Unidades na Focco": 68017 }. */
  indicadores?: Record<string, Celula>;
  tabelas?: TabelaDaTela[];
  /** Regras de leitura da tela que mudam a resposta: "custo = custo de hoje". */
  observacoes?: string[];
}

export interface RascunhoPedido {
  titulo: string;
  descricao: string;
}

export interface MensagemChat {
  id: number;
  papel: 'usuario' | 'assistente';
  texto: string;
  /** A tela em que a pergunta foi feita: vai no pedido para a TI saber de onde veio. */
  tela?: string;
  rascunho?: RascunhoPedido | null;
  /** Depois de enviado, o cartão vira "Enviado" e não manda de novo. */
  enviado?: boolean;
  erro?: boolean;
}

// Corte por tabela: a tela da Focco por marca passa de mil linhas, e mandar tudo encarece cada
// pergunta sem melhorar a resposta. O total vai sempre, e o chat é avisado do corte.
const MAX_LINHAS_POR_TABELA = 200;

function prepararContexto(c: ContextoDaTela | null) {
  if (!c) return null;
  return {
    ...c,
    tabelas: c.tabelas?.map((t) =>
      t.linhas.length > MAX_LINHAS_POR_TABELA
        ? {
            ...t,
            linhas: t.linhas.slice(0, MAX_LINHAS_POR_TABELA),
            aviso: `Mostrando ${MAX_LINHAS_POR_TABELA} de ${t.linhas.length} linhas; o total vale para todas.`,
          }
        : t
    ),
  };
}

async function lerErro(error: unknown): Promise<string> {
  const ctx = (error as { context?: Response }).context;
  if (ctx && typeof ctx.json === 'function') {
    try {
      const corpo = (await ctx.json()) as { error?: string };
      if (corpo?.error) return corpo.error;
    } catch {
      /* corpo não-JSON */
    }
  }
  return 'O chat não conseguiu responder agora. Tente de novo.';
}

interface ValorChat {
  aberto: boolean;
  setAberto: (v: boolean) => void;
  contexto: ContextoDaTela | null;
  mensagens: MensagemChat[];
  enviando: boolean;
  perguntar: (texto: string) => Promise<void>;
  marcarEnviado: (id: number) => void;
  novaConversa: () => void;
  registrar: (c: ContextoDaTela | null) => void;
}

const ChatGestorContext = createContext<ValorChat | null>(null);

export function ChatGestorProvider({ children }: { children: ReactNode }) {
  const [aberto, setAberto] = useState(false);
  const [contexto, setContexto] = useState<ContextoDaTela | null>(null);
  const [mensagens, setMensagens] = useState<MensagemChat[]>([]);
  const [enviando, setEnviando] = useState(false);
  const proximoId = useRef(1);
  // O contexto é lido no momento do envio, e não capturado na criação do `perguntar`: sem a
  // ref, uma pergunta feita logo depois de mudar o filtro sairia com os números antigos.
  const contextoRef = useRef(contexto);
  contextoRef.current = contexto;
  const mensagensRef = useRef(mensagens);
  mensagensRef.current = mensagens;

  const registrar = useCallback((c: ContextoDaTela | null) => setContexto(c), []);

  // Trocou quem está logado (ou saiu): a conversa anterior não pode aparecer para outra pessoa
  // no mesmo aparelho.
  const { user } = useAuth();
  const userId = user?.id ?? null;
  useEffect(() => {
    setMensagens([]);
    setAberto(false);
  }, [userId]);

  const perguntar = useCallback(async (texto: string) => {
    const pergunta = texto.trim();
    if (!pergunta) return;
    const tela = contextoRef.current?.tela;
    const nova: MensagemChat = { id: proximoId.current++, papel: 'usuario', texto: pergunta, tela };
    // Mensagens de erro não vão para o modelo: são do app, não da conversa.
    const historico = [...mensagensRef.current.filter((m) => !m.erro), nova].map((m) => ({
      papel: m.papel,
      texto: m.texto,
    }));
    setMensagens((ms) => [...ms, nova]);
    setEnviando(true);
    try {
      const { data, error } = await supabase.functions.invoke('chat-gestor', {
        body: { mensagens: historico, contexto: prepararContexto(contextoRef.current) },
      });
      if (error) throw new Error(await lerErro(error));
      const { resposta, rascunho } = data as { resposta: string; rascunho: RascunhoPedido | null };
      setMensagens((ms) => [
        ...ms,
        { id: proximoId.current++, papel: 'assistente', texto: resposta, tela, rascunho },
      ]);
    } catch (e) {
      setMensagens((ms) => [
        ...ms,
        {
          id: proximoId.current++,
          papel: 'assistente',
          texto: e instanceof Error ? e.message : 'O chat não conseguiu responder agora.',
          erro: true,
        },
      ]);
    } finally {
      setEnviando(false);
    }
  }, []);

  const marcarEnviado = useCallback(
    (id: number) => setMensagens((ms) => ms.map((m) => (m.id === id ? { ...m, enviado: true } : m))),
    []
  );

  const novaConversa = useCallback(() => setMensagens([]), []);

  const valor = useMemo(
    () => ({
      aberto,
      setAberto,
      contexto,
      mensagens,
      enviando,
      perguntar,
      marcarEnviado,
      novaConversa,
      registrar,
    }),
    [aberto, contexto, mensagens, enviando, perguntar, marcarEnviado, novaConversa, registrar]
  );

  return <ChatGestorContext.Provider value={valor}>{children}</ChatGestorContext.Provider>;
}

export function useChatGestor() {
  const v = useContext(ChatGestorContext);
  if (!v) throw new Error('useChatGestor fora do ChatGestorProvider');
  return v;
}

/**
 * A tela declara o que está mostrando ao chat. Chamar com `null` enquanto carrega.
 *
 * Compara por JSON, não por referência: as telas montam o objeto a cada render, e comparar a
 * referência faria um `setState` por render, ou seja, um laço infinito.
 */
export function useContextoDaTela(contexto: ContextoDaTela | null) {
  const v = useContext(ChatGestorContext);
  const registrar = v?.registrar;
  const json = contexto ? JSON.stringify(contexto) : null;
  useEffect(() => {
    if (!registrar) return;
    registrar(json ? (JSON.parse(json) as ContextoDaTela) : null);
  }, [registrar, json]);
  // Sair da tela apaga o que ela declarou: sem isso o chat responderia sobre a tela anterior
  // achando que é a atual.
  useEffect(() => {
    if (!registrar) return;
    return () => registrar(null);
  }, [registrar]);
}
