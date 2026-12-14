import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { DetalhePecaFocco } from '@/components/central/DetalhePecaFocco';
import { Button } from '@/components/ui/button';

/**
 * A referência da Focco em página própria. Na tela, o detalhe abre em modal; esta rota fica
 * só para link salvo ou compartilhado.
 */
export default function PecaFocco() {
  const { codigo = '' } = useParams();
  return (
    <AppLayout>
      <div className="space-y-6">
        <div>
          <Button variant="ghost" size="sm" asChild className="-ml-2">
            <Link to="/central?empresa=focco&aba=referencias">
              <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Referências
            </Link>
          </Button>
        </div>
        <PageHeader title={codigo} />
        <DetalhePecaFocco codigo={codigo} />
      </div>
    </AppLayout>
  );
}
