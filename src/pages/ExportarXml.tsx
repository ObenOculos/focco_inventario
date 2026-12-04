import { useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ClipboardCheck, FileSpreadsheet } from 'lucide-react';
import { XmlPorInventarioTab } from '@/components/XmlPorInventarioTab';
import { XmlPorExcelTab } from '@/components/XmlPorExcelTab';

export default function ExportarXml() {
  // A tela Contagens linka direto para a aba de planilha (`?aba=excel`).
  const [params] = useSearchParams();
  const abaInicial = params.get('aba') === 'excel' ? 'excel' : 'inventario';
  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader
          title="Exportar XML"
          description="Gere o XML no formato Ciclone a partir de um inventário ou de uma planilha"
        />

        {/* A reposição da mala saiu daqui: ela mora na página de cada mala (Central →
            mala → Repor), já com a contagem certa escolhida. */}
        <Tabs defaultValue={abaInicial} className="w-full">
          <TabsList className="flex-wrap">
            <TabsTrigger value="inventario" className="gap-2">
              <ClipboardCheck className="h-4 w-4" />
              A partir de Inventário
            </TabsTrigger>
            <TabsTrigger value="excel" className="gap-2">
              <FileSpreadsheet className="h-4 w-4" />
              A partir de Excel
            </TabsTrigger>
          </TabsList>
          <TabsContent value="inventario">
            <XmlPorInventarioTab />
          </TabsContent>
          <TabsContent value="excel">
            <XmlPorExcelTab />
          </TabsContent>
        </Tabs>
      </div>
    </AppLayout>
  );
}
