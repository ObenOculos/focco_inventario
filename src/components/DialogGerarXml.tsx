import { useState } from 'react';
import { format } from 'date-fns';
import { ArrowRight, Loader2, Store, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { rotuloStatusInventario } from '@/components/StatusInventarioBadge';
import {
  downloadXml,
  downloadXmlsAsZip,
  gerarXmlRetornoCiclone,
  LOJAS,
  nomeArquivoXml,
} from '@/lib/gerarXmlCiclone';
import {
  EXPLICACAO_RECORTE_XML,
  observacaoDoRecorte,
  precificarItens,
  RECORTES_XML,
  ROTULO_RECORTE_XML,
  type ItemRecorte,
  type RecorteXml,
} from '@/lib/xmlConferencia';
import { pecasEUnidades } from '@/lib/reposicaoMala';

/**
 * O diálogo "Gerar XML" de uma contagem, usado em Contagens e na página da mala.
 *
 * Falta e sobra dependem da conta (partida + remessa − venda − retorno), que só existe na
 * página da mala. Em Contagens, `onConferir` leva para lá: calcular aqui criaria uma
 * segunda conta, com premissas que o gerente não vê.
 *
 * Montar só quando aberto: o estado (recorte, segmentos) nasce do zero a cada abertura.
 */
export function DialogGerarXml({
  codigoVendedor,
  nomeVendedor,
  dataInventario,
  status,
  recorteInicial = 'contagem',
  itensDe,
  periodo,
  vendas,
  filtro,
  situacaoConta = 'pronta',
  onConferir,
  onFechar,
}: {
  codigoVendedor: string;
  nomeVendedor: string;
  dataInventario: string;
  status: string;
  recorteInicial?: RecorteXml;
  itensDe: (recorte: RecorteXml) => Promise<ItemRecorte[]>;
  /** Período, vendas da conta e filtro de categoria: vão escritos na observação do pedido. */
  periodo?: string;
  vendas?: string;
  filtro?: string;
  /** Falta e sobra só saem com a conta pronta. */
  situacaoConta?: 'pronta' | 'carregando' | 'indisponivel';
  onConferir?: (recorte: RecorteXml) => void;
  onFechar: () => void;
}) {
  const [recorte, setRecorte] = useState<RecorteXml>(recorteInicial);
  const [tabela, setTabela] = useState<'venda' | 'remessa'>('remessa');
  const [segmentos, setSegmentos] = useState(1);
  const [complemento, setComplemento] = useState('');
  const [gerando, setGerando] = useState(false);

  const data = format(new Date(dataInventario), 'dd/MM/yyyy');
  const observacao = observacaoDoRecorte(recorte, data, { periodo, vendas, filtro, complemento });
  const dependeDaConta = recorte !== 'contagem';
  const irConferir = dependeDaConta && !!onConferir;
  const contaFalta = dependeDaConta && !onConferir && situacaoConta !== 'pronta';

  const gerar = async (loja: number) => {
    setGerando(true);
    try {
      const itens = await precificarItens(await itensDe(recorte), tabela);
      if (itens.length === 0) {
        toast.error(
          recorte === 'falta'
            ? 'Nada faltou nesta conta: não há XML para gerar.'
            : recorte === 'sobra'
              ? 'Nada sobrou nesta conta: não há XML para gerar.'
              : 'Inventário sem itens com quantidade para gerar XML.'
        );
        return;
      }

      const partes = Math.min(segmentos, itens.length);
      if (partes < segmentos)
        toast.warning(`Só há ${itens.length} item(ns). Gerando ${partes} pedido(s).`);
      const semPreco = itens.filter((i) => i.valor_unitario === 0).length;
      if (semPreco > 0)
        toast.warning(`${semPreco} item(ns) sem preço de ${tabela} no cadastro saíram a R$ 0,00.`);

      const base = nomeArquivoXml(
        ROTULO_RECORTE_XML[recorte],
        `${nomeVendedor} ${codigoVendedor}`,
        `contagem ${data}`,
        filtro,
        `loja ${loja}`,
        `preco ${tabela}`
      );
      const arquivos = Array.from({ length: partes }, (_, i) => ({
        nome: `${base}${partes > 1 ? `_parte-${i + 1}-de-${partes}` : ''}.xml`,
        conteudo: gerarXmlRetornoCiclone({
          codigoVendedor,
          nomeVendedor,
          codigoLoja: loja,
          itens: itens.filter((_, n) => n % partes === i),
          sequencia: partes > 1 ? i + 1 : undefined,
          observacao: partes > 1 ? `${observacao} PARTE ${i + 1} DE ${partes}.` : observacao,
        }),
      }));

      if (partes > 1) await downloadXmlsAsZip(arquivos, `${base}_${partes}-partes.zip`);
      else downloadXml(arquivos[0].conteudo, arquivos[0].nome);

      const unidades = itens.reduce((t, i) => t + i.quantidade, 0);
      toast.success(partes > 1 ? `ZIP gerado com ${partes} XMLs.` : 'XML gerado com sucesso.', {
        description: `${ROTULO_RECORTE_XML[recorte]}: ${pecasEUnidades(itens.length, unidades)}`,
      });
      onFechar();
    } catch (err) {
      console.error(err);
      toast.error('Falha ao gerar XML.', {
        description: err instanceof Error ? err.message : 'Erro desconhecido',
      });
    } finally {
      setGerando(false);
    }
  };

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && !gerando && onFechar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Store className="h-5 w-5" />
            Gerar XML Ciclone
          </DialogTitle>
          <DialogDescription>
            Contagem de <strong>{nomeVendedor}</strong> · {data}. Gerar só produz o arquivo: não
            altera a contagem.
          </DialogDescription>
        </DialogHeader>

        {status !== 'aprovado' && (
          <div className="flex gap-2 rounded-xl border border-warning/30 bg-warning-subtle p-3 text-xs">
            <TriangleAlert className="h-4 w-4 shrink-0 text-warning-strong" />
            <p className="text-warning-strong">
              Este inventário está como <strong>{rotuloStatusInventario(status)}</strong>, não
              aprovado. As quantidades podem ainda mudar na conferência.
            </p>
          </div>
        )}

        {/* Lado a lado para o modal caber na tela sem rolar; no celular, empilha. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <p className="text-sm font-medium">O que vai no XML</p>
            <Select value={recorte} onValueChange={(v) => setRecorte(v as RecorteXml)}>
              <SelectTrigger aria-label="O que vai no XML">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RECORTES_XML.map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROTULO_RECORTE_XML[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{EXPLICACAO_RECORTE_XML[recorte]}</p>
          </div>
          {!irConferir && (
            <>
              <div className="space-y-2">
                <p className="text-sm font-medium">Segmentar em quantos pedidos?</p>
                <Select value={String(segmentos)} onValueChange={(v) => setSegmentos(Number(v))}>
                  <SelectTrigger aria-label="Segmentar em quantos pedidos">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n === 1 ? '1 pedido (sem segmentação)' : `${n} pedidos`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium">Tabela de preço</p>
                <div className="grid grid-cols-2 gap-2">
                  {(['venda', 'remessa'] as const).map((t) => (
                    <Button
                      key={t}
                      type="button"
                      variant={tabela === t ? 'default' : 'outline'}
                      aria-pressed={tabela === t}
                      onClick={() => setTabela(t)}
                    >
                      {t === 'venda' ? 'Venda' : 'Remessa'}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="complemento-observacao">Acrescentar à observação (opcional)</Label>
                <Input
                  id="complemento-observacao"
                  value={complemento}
                  onChange={(e) => setComplemento(e.target.value)}
                  placeholder="Ex.: referente à NF 1234"
                  maxLength={200}
                  disabled={gerando}
                />
              </div>
            </>
          )}
        </div>

        {irConferir ? (
          <div className="space-y-3 rounded-xl bg-info-subtle p-3 text-sm text-info-strong">
            <p>Este XML sai da conferência da mala, que soma remessas, vendas e retornos.</p>
            <Button className="w-full" onClick={() => onConferir?.(recorte)}>
              Abrir a conferência
              <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          </div>
        ) : (
          <>
            <div className="space-y-1 rounded-xl bg-muted p-3 text-xs">
              <p className="font-semibold">Observação que vai no pedido</p>
              <p className="break-words text-muted-foreground">{observacao}</p>
            </div>

            {contaFalta && (
              <p className="text-sm text-warning-strong">
                {situacaoConta === 'carregando'
                  ? 'Buscando remessas e vendas para fechar a conta…'
                  : 'A conta desta mala não está disponível agora. Veja o aviso na página.'}
              </p>
            )}

            <div className="space-y-2">
              <p className="text-sm font-medium">Loja</p>
              <div className="grid grid-cols-2 gap-3">
                {LOJAS.map((loja) => (
                  <Button
                    key={loja.codigo}
                    variant="outline"
                    className="gap-2"
                    disabled={gerando || contaFalta}
                    onClick={() => gerar(loja.codigo)}
                  >
                    {gerando ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <Store className="h-5 w-5" />
                    )}
                    {loja.nome}
                  </Button>
                ))}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
