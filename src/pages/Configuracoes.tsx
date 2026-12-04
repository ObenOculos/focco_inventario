import { useSearchParams } from 'react-router-dom';
import { Package, Tags, UserCog } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import Vendedores from '@/pages/Vendedores';
import { CodigosCorrecaoTab, ProdutosTab } from '@/pages/Produtos';

/**
 * Configurações — o cadastro que se mexe pouco, fora do caminho do dia a dia.
 *
 * Juntou Vendedores e Produtos & Correções a pedido do Fábio (2026-12-04): o menu fica
 * com as três telas de uso (Visão geral, Detalhamento, Contagens) e o resto mora aqui.
 * A aba vai na URL para os links antigos (`/vendedores`, `/produtos`) caírem no lugar.
 */
const ABAS = ['vendedores', 'produtos', 'correcoes'] as const;
type Aba = (typeof ABAS)[number];

export default function Configuracoes() {
  const [params, setParams] = useSearchParams();
  const pedida = params.get('aba');
  const aba: Aba = (ABAS as readonly string[]).includes(pedida ?? '') ? (pedida as Aba) : 'vendedores';

  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader title="Configurações" description="Vendedores, catálogo de produtos e correções de etiqueta." />
        <Tabs value={aba} onValueChange={(v) => setParams({ aba: v }, { replace: true })}>
          <TabsList className="flex-wrap">
            <TabsTrigger value="vendedores" className="gap-2">
              <UserCog className="h-4 w-4" />
              Vendedores
            </TabsTrigger>
            <TabsTrigger value="produtos" className="gap-2">
              <Package className="h-4 w-4" />
              Produtos
            </TabsTrigger>
            <TabsTrigger value="correcoes" className="gap-2">
              <Tags className="h-4 w-4" />
              Correções
            </TabsTrigger>
          </TabsList>
          <TabsContent value="vendedores">
            <Vendedores embutido />
          </TabsContent>
          <TabsContent value="produtos">
            <ProdutosTab />
          </TabsContent>
          <TabsContent value="correcoes">
            <CodigosCorrecaoTab />
          </TabsContent>
        </Tabs>
      </div>
    </AppLayout>
  );
}
