import { createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { queryClient } from '@/lib/queryClient';
import { esquecerAtividade, registrarAtividade, sessaoVencida } from '@/lib/inatividade';
import { Profile } from '@/types/app';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  /** true depois que uma busca de perfil terminou (com ou sem resultado). */
  profileLoaded: boolean;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUp: (
    email: string,
    password: string,
    nome: string,
    role?: 'vendedor' | 'gerente'
  ) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * Remove na marra os tokens que o supabase-js guarda no localStorage.
 * Usado como rede de segurança quando o SDK não consegue limpar a sessão
 * sozinho — sem isso o autoRefreshToken ressuscita o usuário segundos depois
 * de ele ter clicado em "Sair".
 */
const clearStoredSession = () => {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('sb-') && key.includes('-auth-token')) {
      localStorage.removeItem(key);
    }
  }
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileLoaded, setProfileLoaded] = useState(false);

  // Cada troca de sessão recebe um número. Buscas de perfil em voo que
  // pertencem a uma sessão antiga são descartadas ao resolver — senão um
  // fetch lento reescreve o profile depois do logout.
  const sessionSeqRef = useRef(0);
  // De quem é o perfil já carregado (ou a caminho). O Supabase avisa a mesma sessão várias
  // vezes — `getSession` e `onAuthStateChange` na abertura, e de novo quando a aba volta ao
  // foco —, e cada aviso buscava o perfil outra vez (visto em 21/12/2026: dois GET de
  // `profiles` a cada troca de página). Mesmo usuário = só atualiza a sessão.
  const perfilDeRef = useRef<string | null>(null);
  const encerrandoRef = useRef(false);
  const [saiuPorInatividade, setSaiuPorInatividade] = useState(false);

  const fetchProfile = async (userId: string) => {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    return !error && data ? (data as Profile) : null;
  };

  const refreshProfile = async () => {
    if (!user) return;

    const seq = sessionSeqRef.current;
    const data = await fetchProfile(user.id);
    if (sessionSeqRef.current !== seq) return;

    setProfileLoaded(true);
    if (data) setProfile(data);
  };

  useEffect(() => {
    let active = true;

    const applySession = (recebida: Session | null) => {
      // App reaberto depois do limite: a sessão guardada não chega a entrar na tela.
      const vencida = !!recebida && sessaoVencida();
      const session = vencida ? null : recebida;
      // Adiado: chamar o signOut de dentro do onAuthStateChange trava o supabase-js.
      if (vencida) setTimeout(() => void encerrarPorInatividade(), 0);
      if (!recebida) esquecerAtividade();

      if (session?.user && perfilDeRef.current === session.user.id) {
        setSession(session);
        setUser(session.user);
        return;
      }
      const seq = ++sessionSeqRef.current;

      setSession(session);
      setUser(session?.user ?? null);
      perfilDeRef.current = session?.user?.id ?? null;

      if (session?.user) {
        // Busca o perfil de forma adiada (evita deadlock dentro do
        // onAuthStateChange) e só libera o loading DEPOIS que o perfil/role
        // foi resolvido. Assim nenhum layout específico de papel é renderizado
        // antes de sabermos quem é o usuário — elimina o "flash" de layout.
        setTimeout(async () => {
          const data = await fetchProfile(session.user.id);
          if (!active || sessionSeqRef.current !== seq) return;
          // Falhou: o próximo aviso da sessão tenta de novo.
          if (!data) perfilDeRef.current = null;

          setProfile(data);
          setProfileLoaded(true);
          setLoading(false);
        }, 0);
      } else {
        setProfile(null);
        setProfileLoaded(false);
        setLoading(false);
      }
    };

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) applySession(session);
    });

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (active) applySession(session);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    // Antes da chamada: a sessão nova chega pelo onAuthStateChange e seria recusada se o
    // relógio ainda guardasse o último uso da sessão anterior.
    registrarAtividade();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error };
  };

  const signUp = async (
    email: string,
    password: string,
    nome: string,
    role: 'vendedor' | 'gerente' = 'vendedor'
  ) => {
    const redirectUrl = `${window.location.origin}/`;
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: redirectUrl,
        data: { nome, role },
      },
    });
    return { error };
  };

  const signOut = async () => {
    // Invalida qualquer busca de perfil em voo e derruba o estado local antes
    // de falar com o servidor: o logout tem que valer mesmo se a chamada HTTP
    // falhar.
    sessionSeqRef.current++;
    perfilDeRef.current = null;
    setSession(null);
    setUser(null);
    setProfile(null);
    setProfileLoaded(false);
    setLoading(false);

    try {
      // 'local' encerra apenas esta sessão. O padrão ('global') revoga todas
      // as sessões do usuário e devolve 403 quando o refresh token já não é
      // mais aceito — e nesse caso a sessão local sobrevivia, fazendo o
      // gerente "voltar" logado alguns segundos depois.
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
    } catch {
      clearStoredSession();
    }

    // Evita que dados do usuário anterior apareçam para quem logar depois.
    queryClient.clear();
    // Só no fim: enquanto o SDK não limpou a sessão, um aviso atrasado dela precisa
    // continuar sendo reconhecido como vencido.
    esquecerAtividade();
  };

  const encerrarPorInatividade = async () => {
    if (encerrandoRef.current) return;
    encerrandoRef.current = true;
    try {
      await signOut();
      setSaiuPorInatividade(true);
    } finally {
      encerrandoRef.current = false;
    }
  };

  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;

    const verificar = () => {
      if (sessaoVencida()) void encerrarPorInatividade();
    };

    let ultimoRegistro = 0;
    const aoUsar = () => {
      const agora = Date.now();
      if (agora - ultimoRegistro < 10_000) return;
      // Confere ANTES de registrar: ao acordar o computador, o primeiro toque pode chegar
      // antes do intervalo e renovaria uma sessão que já venceu.
      if (sessaoVencida()) {
        void encerrarPorInatividade();
        return;
      }
      ultimoRegistro = agora;
      registrarAtividade();
    };

    // O leitor físico emula teclado, então bipar também conta como uso (keydown).
    const eventos = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
    const opcoes = { capture: true, passive: true };
    eventos.forEach((e) => window.addEventListener(e, aoUsar, opcoes));
    // Timer de aba em segundo plano é suspenso no celular; a volta ao foco cobre isso.
    document.addEventListener('visibilitychange', verificar);
    const intervalo = window.setInterval(verificar, 30_000);
    aoUsar();

    return () => {
      eventos.forEach((e) => window.removeEventListener(e, aoUsar, opcoes));
      document.removeEventListener('visibilitychange', verificar);
      window.clearInterval(intervalo);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        loading,
        profileLoaded,
        signIn,
        signUp,
        signOut,
        refreshProfile,
      }}
    >
      {children}
      {/* Modal, e não toast: quem saiu de perto precisa encontrar o motivo ao voltar. */}
      <AlertDialog open={saiuPorInatividade} onOpenChange={setSaiuPorInatividade}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Você foi desconectado por inatividade</AlertDialogTitle>
            <AlertDialogDescription>
              O app ficou mais de 1 hora sem uso. Entre novamente para continuar.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction>Entrar novamente</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
