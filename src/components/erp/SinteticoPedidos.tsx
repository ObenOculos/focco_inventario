import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Segmentado } from '@/components/comparativo/Segmentado';
import type { PedidoIndexado } from '@/lib/filtrosPedidosErp';
import { montarSintetico, type DocumentoErp, type Medidas } from '@/lib/sinteticoPedidosErp';

/**
 * Leitura sintética da Consulta ao ERP, no desenho da "A conta" da mala: uma linha por
 * movimento, uma coluna por marca, e cada linha abre até a nota (pedido do Erick, 23/12/2026).
 *
 * O seletor Unidades | Peças é o mesmo da "A conta", a exceção combinada à regra de não
 * alternar medida. O valor não entra nele: tem coluna própria, sempre à vista.
 */
type Leitura = 'unidades' | 'pecas';

/** Uma consulta de todos os vendedores passa de mil notas; abrir todas travaria a tela. */
const DOCUMENTOS_POR_VEZ = 50;

const fmt = (n: number) => n.toLocaleString('pt-BR');
const reais = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dia = (iso: string | null) => (iso ? format(parseISO(iso), 'dd/MM/yyyy') : '—');
const NUMERO = 'whitespace-nowrap text-right tabular-nums';

export function SinteticoPedidos({
  linhas,
  marcasAtivas,
  onMarca,
}: {
  /** O recorte já refinado: o Sintético lê as mesmas linhas da lista. */
  linhas: PedidoIndexado[];
  marcasAtivas: readonly string[];
  onMarca: (marca: string) => void;
}) {
  const [leitura, setLeitura] = useState<Leitura>('unidades');
  const [abertas, setAbertas] = useState<ReadonlySet<string>>(new Set());
  const [limites, setLimites] = useState<ReadonlyMap<string, number>>(new Map());
  const [documento, setDocumento] = useState<DocumentoErp | null>(null);

  const { marcas, movimentos, unidadesBloco50 } = useMemo(() => montarSintetico(linhas), [linhas]);

  const alternar = (chave: string) =>
    setAbertas((atual) => {
      const nova = new Set(atual);
      if (!nova.delete(chave)) nova.add(chave);
      return nova;
    });

  const sufixo = leitura === 'unidades' ? 'und' : 'pçs';
  const celulas = (m: Medidas) => (
    <>
      <TableCell className={NUMERO}>
        {fmt(m[leitura].total)} {sufixo}
      </TableCell>
      {marcas.map((marca) => {
        const n = m[leitura].marca.get(marca) ?? 0;
        return (
          <TableCell key={marca} className={`${NUMERO} ${n === 0 ? 'text-muted-foreground' : ''}`}>
            {n === 0 ? '—' : `${fmt(n)} ${sufixo}`}
          </TableCell>
        );
      })}
      <TableCell className={NUMERO}>{reais(m.valor)}</TableCell>
    </>
  );

  const expansor = (chave: string, rotulo: string, detalhe: string) => {
    const Icone = abertas.has(chave) ? ChevronDown : ChevronRight;
    return (
      <button
        type="button"
        aria-expanded={abertas.has(chave)}
        onClick={() => alternar(chave)}
        className="flex items-center gap-1.5 text-left hover:text-primary"
      >
        <Icone className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span>
          {rotulo} <span className="font-normal text-muted-foreground">· {detalhe}</span>
        </span>
      </button>
    );
  };

  const nDocs = (n: number) => `${fmt(n)} ${n === 1 ? 'documento' : 'documentos'}`;

  const documentos = (chave: string, docs: DocumentoErp[], recuo: string) => {
    const limite = limites.get(chave) ?? DOCUMENTOS_POR_VEZ;
    return (
      <>
        {docs.slice(0, limite).map((d) => {
          const l = d.itens[0];
          return (
            <TableRow key={d.chave} className="text-muted-foreground">
              <TableCell className={recuo}>
                <button
                  type="button"
                  onClick={() => setDocumento(d)}
                  className="flex flex-wrap items-baseline gap-x-1.5 text-left tabular-nums hover:text-primary"
                >
                  <span className="font-medium text-foreground underline-offset-2 hover:underline">
                    Nota {l.numero_nota ?? '—'}
                  </span>
                  {l.numero_pedido !== null && <span>· Ped. {l.numero_pedido}</span>}
                  <span className="max-w-[18rem] truncate">· {l.cliente_nome || '—'}</span>
                  <span>
                    · {dia(l.nota_movimento)} · Emp {l.empresa}
                  </span>
                  {d.bloco50 && <Badge variant="neutral">Bloco 50%</Badge>}
                  {d.cancelada && <Badge variant="warning">Cancelada</Badge>}
                </button>
              </TableCell>
              {celulas(d)}
            </TableRow>
          );
        })}
        {docs.length > limite && (
          <TableRow>
            <TableCell className={recuo} colSpan={marcas.length + 3}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  setLimites((atual) => new Map(atual).set(chave, limite + DOCUMENTOS_POR_VEZ))
                }
              >
                Mostrar mais ({fmt(docs.length - limite)} restantes)
              </Button>
            </TableCell>
          </TableRow>
        )}
      </>
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Segmentado<Leitura>
          nome="Ler o resumo em"
          valor={leitura}
          onValor={setLeitura}
          tamanho="sm"
          opcoes={[
            { valor: 'unidades', rotulo: 'Unidades' },
            { valor: 'pecas', rotulo: 'Peças' },
          ]}
        />
      </div>

      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-[16rem]">Movimento</TableHead>
              <TableHead className="text-right">Total</TableHead>
              {marcas.map((m) => (
                <TableHead key={m} className="text-right">
                  <button
                    type="button"
                    onClick={() => onMarca(m)}
                    aria-pressed={marcasAtivas.includes(m)}
                    className={`whitespace-nowrap hover:text-primary hover:underline ${
                      marcasAtivas.includes(m) ? 'font-bold text-primary' : ''
                    }`}
                  >
                    {m}
                  </button>
                </TableHead>
              ))}
              <TableHead className="text-right">Valor</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {movimentos.map((m) => (
              <Fragment key={m.chave}>
                <TableRow className="bg-muted/40 font-semibold hover:bg-muted/40">
                  <TableCell>{expansor(m.chave, m.rotulo, nDocs(m.nDocumentos))}</TableCell>
                  {celulas(m)}
                </TableRow>
                {abertas.has(m.chave) &&
                  // Com um tipo só, o nível do meio repetiria a linha de cima.
                  (m.tipos.length === 1
                    ? documentos(m.tipos[0].chave, m.tipos[0].documentos, 'pl-10')
                    : m.tipos.map((t) => (
                        <Fragment key={t.chave}>
                          <TableRow>
                            <TableCell className="pl-10">
                              {expansor(t.chave, t.rotulo, nDocs(t.documentos.length))}
                            </TableCell>
                            {celulas(t)}
                          </TableRow>
                          {abertas.has(t.chave) && documentos(t.chave, t.documentos, 'pl-16')}
                        </Fragment>
                      )))}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </div>

      <p className="text-xs text-muted-foreground">
        Clique no movimento para abrir as notas, na nota para ver as peças e na marca para filtrar.
        {unidadesBloco50 > 0 &&
          ` Bloco 50%: ${fmt(unidadesBloco50)} unidades fora da soma, porque já contam na nota que ele completa. O valor entra.`}
      </p>

      <Dialog open={documento !== null} onOpenChange={(v) => !v && setDocumento(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          {documento && <Nota documento={documento} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Nota({ documento }: { documento: DocumentoErp }) {
  const l = documento.itens[0];
  // Aqui vale o que está escrito na nota, inclusive no bloco 50%.
  const unidades = documento.itens.reduce((s, i) => s + (Number(i.quantidade) || 0), 0);
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          Nota {l.numero_nota ?? '—'}
          {l.numero_pedido !== null && ` · Pedido ${l.numero_pedido}`}
        </DialogTitle>
        <DialogDescription>
          {[l.cliente_nome, dia(l.nota_movimento), `Empresa ${l.empresa}`, l.vendedor_nome]
            .filter(Boolean)
            .join(' · ')}
          <br />
          {[l.tipo_pedido_desc, l.operacao_desc, l.cfop && `CFOP ${l.cfop}`]
            .filter(Boolean)
            .join(' · ')}
        </DialogDescription>
      </DialogHeader>
      {documento.bloco50 && (
        <p className="rounded-xl bg-info-subtle p-3 text-sm text-info-strong">
          Bloco 50%: completa outra nota com as mesmas peças. As unidades não entram no total.
        </p>
      )}
      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Peça</TableHead>
              <TableHead className="text-right">Unidades</TableHead>
              <TableHead className="text-right">Valor</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {documento.itens.map((i, n) => (
              <TableRow key={`${i.codigo_auxiliar}-${n}`}>
                <TableCell>
                  <span className="font-medium">{i.codigo_auxiliar ?? '—'}</span>
                  <span className="block text-xs text-muted-foreground">{i.produto_desc}</span>
                </TableCell>
                <TableCell className={NUMERO}>{fmt(Number(i.quantidade) || 0)}</TableCell>
                <TableCell className={NUMERO}>{reais(Number(i.valor_liquido) || 0)}</TableCell>
              </TableRow>
            ))}
            <TableRow className="bg-muted/40 font-semibold hover:bg-muted/40">
              <TableCell>Total</TableCell>
              <TableCell className={NUMERO}>{fmt(unidades)}</TableCell>
              <TableCell className={NUMERO}>{reais(documento.valor)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
    </>
  );
}
