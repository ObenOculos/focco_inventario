import { useEffect } from 'react';
import { useRouteError } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

/**
 * Última rede para erro de tela. Sem ela o React Router mostra a página padrão dele, em
 * inglês e com a pilha do erro, para um vendedor que não tem o que fazer com aquilo.
 *
 * Fora do `AppLayout` pelo mesmo motivo do 404: o erro pode ter vindo antes da sessão.
 */
export function ErroDeRota() {
  const erro = useRouteError();

  useEffect(() => {
    console.error('Erro ao abrir a tela:', erro);
  }, [erro]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardContent className="flex flex-col items-center p-8 text-center">
          <div className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
            <RefreshCw className="size-7" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Não foi possível abrir esta tela</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Confira a internet e toque em recarregar.
          </p>
          <Button className="mt-6 w-full" onClick={() => window.location.reload()}>
            Recarregar
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
