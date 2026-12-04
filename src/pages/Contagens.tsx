import { Link } from 'react-router-dom';
import { FileSpreadsheet } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { XmlPorInventarioTab } from '@/components/XmlPorInventarioTab';
import { TotalMesAMes } from '@/components/contagens/TotalMesAMes';
import { useInventariosParaXmlQuery } from '@/hooks/useInventariosParaXmlQuery';

/**
 * Contagens — o histórico de todos os balanços, com o total mês a mês em cima.
 *
 * Nasceu da aba "A partir de Inventário" do Exportar XML, que o Fábio leu como "a tela
 * com o resumo de cada balanço" e pediu que ganhasse o total por mês (2026-12-04). A
 * lista é a mesma — mesmos filtros, mesmo botão de XML — e a consulta é compartilhada
 * (`inventarios-xml`), então o gráfico e a lista nunca discordam.
 */
export default function Contagens() {
  const { data, isLoading } = useInventariosParaXmlQuery();
  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader
          title="Contagens"
          description="O balanço de cada mala, mês a mês. Abra uma contagem para conferir ou gere o XML."
          action={
            <Button variant="outline" asChild>
              <Link to="/exportar-xml?aba=excel">
                <FileSpreadsheet className="mr-2 h-4 w-4" />
                XML de planilha
              </Link>
            </Button>
          }
        />
        <TotalMesAMes contagens={data} carregando={isLoading} />
        <XmlPorInventarioTab />
      </div>
    </AppLayout>
  );
}
