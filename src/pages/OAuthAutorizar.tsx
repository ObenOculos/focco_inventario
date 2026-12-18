import { useEffect, useState } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { Check, Loader2, QrCode, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { PageLoader } from '@/components/PageLoader';

/**
 * Tela de autorização do OAuth: onde o Fábio deixa o ChatGPT consultar o OPTISTOCK.
 *
 * Quem a abre é o servidor OAuth do Supabase (Authentication → OAuth Server, "Authorization
 * Path" = /oauth/autorizar), com `?authorization_id=...`. É a única peça do fluxo que o
 * Supabase manda o app construir. Ver `PLANO_CONECTOR_MCP.md`, Etapa 2.
 *
 * Fica fora do `AppLayout` de propósito, como o login: é uma parada no meio de um fluxo
 * que começou no ChatGPT, não uma tela do app. Um menu aqui convidaria a sair dela e
 * deixaria o ChatGPT esperando uma resposta que nunca vem.
 *
 * Só gerente aprova: o conector (`mcp-optistock`) recusa qualquer outro papel. Aprovar
 * aqui e ser barrado depois deixaria o vendedor achando que funcionou.
 */
export default function OAuthAutorizar() {
  const { user, profile, loading, profileLoaded } = useAuth();
  const [params] = useSearchParams();
  const location = useLocation();
  const authorizationId = params.get('authorization_id');

  const [cliente, setCliente] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState<'permitir' | 'recusar' | null>(null);

  const ehGerente = profile?.role === 'gerente';

  useEffect(() => {
    if (!user || !authorizationId || !ehGerente) return;
    let cancelado = false;
    void supabase.auth.oauth.getAuthorizationDetails(authorizationId).then(({ data, error }) => {
      if (cancelado) return;
      if (error || !data) {
        setErro(error?.message ?? 'Não foi possível ler o pedido de acesso.');
        return;
      }
      // Já autorizado antes: o Supabase devolve direto o endereço de volta ao ChatGPT.
      if (data.redirect_url && !data.authorization_id) {
        window.location.assign(data.redirect_url);
        return;
      }
      setCliente(data.client.name || 'Um aplicativo');
    });
    return () => {
      cancelado = true;
    };
  }, [user, authorizationId, ehGerente]);

  async function responder(acao: 'permitir' | 'recusar') {
    if (!authorizationId) return;
    setEnviando(acao);
    const { data, error } =
      acao === 'permitir'
        ? await supabase.auth.oauth.approveAuthorization(authorizationId, {
            skipBrowserRedirect: true,
          })
        : await supabase.auth.oauth.denyAuthorization(authorizationId, {
            skipBrowserRedirect: true,
          });
    if (error || !data?.redirect_url) {
      setErro(error?.message ?? 'Não foi possível responder ao pedido.');
      setEnviando(null);
      return;
    }
    // Volta ao ChatGPT, que termina o login sozinho.
    window.location.assign(data.redirect_url);
  }

  if (loading || (user && !profileLoaded)) return <PageLoader />;

  // Sem sessão: entra e volta para cá com o mesmo authorization_id.
  if (!user) {
    return (
      <Navigate to="/auth" replace state={{ voltarPara: location.pathname + location.search }} />
    );
  }

  let corpo: React.ReactNode;
  if (!authorizationId) {
    corpo = (
      <Alert variant="destructive">
        <AlertTitle>Endereço incompleto</AlertTitle>
        <AlertDescription>
          Falta o código do pedido. Volte ao ChatGPT e comece a conexão de novo.
        </AlertDescription>
      </Alert>
    );
  } else if (!ehGerente) {
    corpo = (
      <Alert variant="warning">
        <AlertTitle>Só o gerente pode ligar o ChatGPT</AlertTitle>
        <AlertDescription>
          Entre com a conta de gerente. Os números do grupo não ficam abertos para outros
          perfis.
        </AlertDescription>
      </Alert>
    );
  } else if (erro) {
    corpo = (
      <Alert variant="destructive">
        <AlertTitle>Não deu certo</AlertTitle>
        <AlertDescription>{erro}</AlertDescription>
      </Alert>
    );
  } else if (!cliente) {
    corpo = <PageLoader inline label="Lendo o pedido de acesso" />;
  } else {
    corpo = (
      <div className="space-y-6">
        <div className="space-y-2 text-center">
          <h2 className="text-xl font-bold tracking-tight">
            {cliente} quer consultar o OPTISTOCK
          </h2>
          <p className="text-sm text-muted-foreground">
            Entrando como <span className="font-medium text-foreground">{user.email}</span>
          </p>
        </div>

        <ul className="space-y-3 text-sm">
          <li className="flex gap-3">
            <Check size={16} className="mt-0.5 shrink-0 text-success-strong" aria-hidden />
            Ler os totais de estoque, vendas e malas das três empresas.
          </li>
          <li className="flex gap-3">
            <X size={16} className="mt-0.5 shrink-0 text-destructive-strong" aria-hidden />
            Não muda, não apaga e não cria nada no app.
          </li>
          <li className="flex gap-3">
            <ShieldCheck size={16} className="mt-0.5 shrink-0 text-info-strong" aria-hidden />
            Dá para desligar quando quiser, nas configurações do ChatGPT.
          </li>
        </ul>

        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button
            variant="outline"
            className="flex-1"
            disabled={enviando !== null}
            onClick={() => void responder('recusar')}
          >
            {enviando === 'recusar' && <Loader2 className="animate-spin" aria-hidden />}
            Recusar
          </Button>
          <Button
            className="flex-1"
            disabled={enviando !== null}
            onClick={() => void responder('permitir')}
          >
            {enviando === 'permitir' && <Loader2 className="animate-spin" aria-hidden />}
            Permitir
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-4 antialiased">
      <div className="w-full max-w-md">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-md">
            <QrCode size={28} aria-hidden />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            OPTISTOCK
          </h1>
        </div>
        <div className="rounded-2xl border border-border/80 bg-card p-6 shadow-lg sm:p-8">
          {corpo}
        </div>
      </div>
    </div>
  );
}
