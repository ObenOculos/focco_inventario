import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { CabecalhoOrdenavel } from '@/components/CabecalhoOrdenavel';
import { Pagination } from '@/components/Pagination';
import { usePagination } from '@/hooks/usePagination';
import type { NotaDoMovimento } from '@/hooks/useConsultaErpQuery';
import { normalizarCodigoErp } from '@/lib/codigoErp';
import { diaComAno } from '@/lib/notasMala';
import { alternarOrdem, type Ordenacao } from '@/lib/ordenacao';
import { ROTULO_FLUXO, type FiltroTipo, type TipoFluxo } from '@/lib/fluxoMala';

/**
 * O detalhe (analítico) da conta da mala: de onde vêm a Remessa, a Vendida e o Retorno.
 *
 * Pedido do Erick (15/12/2026): o SINTÉTICO é a conta no cartão do topo da conferência
 * (tinha + enviada − vendida − retorno = deveria ter); este é o ANALÍTICO, embaixo, em
 * duas leituras: um documento por linha, ou cada peça de cada documento com o sinal que
 * ela tem na conta. Clicar num número da conta abre aqui já filtrado pelo tipo.
 *
 * Os documentos são as notas do `/movimentos/notas` e os pedidos sem nota marcados para
 * contar ("Ped. 3060"). Se a soma deles não bater com a conta, um aviso diz quanto, em vez
 * de esconder.
 */

type Tipo = TipoFluxo;
const ROTULO = ROTULO_FLUXO;
const VARIANTE = {
  remessa: 'secondary',
  venda: 'info',
  retorno: 'warning',
  bonificacao: 'info',
} as const;
/** Na conta: a remessa soma, a venda e o retorno tiram da mala. */
const SINAL: Record<Tipo, 1 | -1> = { remessa: 1, venda: -1, retorno: -1, bonificacao: -1 };

const fmt = (n: number) => n.toLocaleString('pt-BR');
const comSinal = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));
const documento = (nota: string) => (nota.startsWith('Ped.') ? nota : `Nota ${nota}`);

/** A linha da conferência, já com a correção digitada. */
export interface LinhaDoFluxo {
  codigo_auxiliar: string;
  nome_produto: string;
  marca: string | null;
  remessa: number;
  venda: number;
  retorno: number;
}

interface Props {
  linhas: readonly LinhaDoFluxo[];
  /** Os documentos do período; o pai já cortou os que não são das linhas filtradas. */
  itens: readonly NotaDoMovimento[];
  /** Filtro de movimento da barra da página. */
  tipo: FiltroTipo;
}

// ── Analítico ──────────────────────────────────────────────────────────────────

interface LinhaAnalitica {
  id: string;
  data: string;
  tipo: Tipo;
  documento: string;
  loja: number;
  codigo: string;
  produto: string;
  marca: string;
  /** Com o sinal da conta: + entra na mala, − sai. */
  efeito: number;
}
type Campo = 'data' | 'documento' | 'codigo' | 'produto' | 'efeito';
const CAMPOS_BUSCA: (keyof LinhaAnalitica)[] = ['codigo', 'produto', 'documento', 'marca'];

/** ANALÍTICO: cada peça de cada documento, com o sinal que ela tem na conta. */
export function MovimentoPecaAPeca({
  linhas,
  itens,
  tipo,
  busca,
  nome,
  periodo,
}: Props & {
  /** A busca da barra da página. */
  busca: string;
  /** Período das notas e nome do representante, para o arquivo do Excel. */
  periodo: string;
  nome: string;
}) {
  const [ordem, setOrdem] = useState<Ordenacao<Campo>>({ campo: 'data', direcao: 'asc' });

  const produtos = useMemo(
    () => new Map(linhas.map((l) => [normalizarCodigoErp(l.codigo_auxiliar), l] as const)),
    [linhas]
  );
  const todas = useMemo(
    () =>
      itens.map((n, i): LinhaAnalitica => {
        const p = produtos.get(n.key);
        return {
          id: `${n.tipo}|${n.loja}|${n.nota}|${n.key}|${i}`,
          data: n.data,
          tipo: n.tipo,
          documento: documento(n.nota),
          loja: n.loja,
          codigo: p?.codigo_auxiliar ?? n.key,
          produto: p?.nome_produto ?? '',
          marca: p?.marca ?? '',
          efeito: SINAL[n.tipo] * n.quantidade,
        };
      }),
    [itens, produtos]
  );
  const filtradas = useMemo(() => {
    const sinal = ordem.direcao === 'asc' ? 1 : -1;
    return todas
      .filter((l) => tipo === 'todos' || l.tipo === tipo)
      .sort((a, b) => {
        const x = a[ordem.campo];
        const y = b[ordem.campo];
        const c =
          typeof x === 'number' && typeof y === 'number'
            ? x - y
            : String(x).localeCompare(String(y), 'pt-BR', { numeric: true });
        return c * sinal || a.data.localeCompare(b.data);
      });
  }, [todas, tipo, ordem]);
  const paginacao = usePagination({
    data: filtradas,
    itemsPerPage: 50,
    searchTerm: busca,
    searchFields: CAMPOS_BUSCA,
  });
  const totais = useMemo(() => {
    const t = { entra: 0, sai: 0 };
    for (const l of paginacao.filteredData) {
      if (l.efeito > 0) t.entra += l.efeito;
      else t.sai -= l.efeito;
    }
    return t;
  }, [paginacao.filteredData]);

  const onOrdenar = (c: Campo) =>
    setOrdem((o) => alternarOrdem(o, c, c === 'efeito' ? 'desc' : 'asc'));

  const exportar = async () => {
    if (paginacao.filteredData.length === 0) {
      toast.error('Não há linhas para exportar.');
      return;
    }
    try {
      const XLSX = await import('xlsx');
      const planilha = paginacao.filteredData.map((l) => ({
        Data: diaComAno(l.data),
        Tipo: ROTULO[l.tipo],
        Documento: l.documento,
        Loja: l.loja,
        Código: l.codigo,
        Produto: l.produto,
        Marca: l.marca,
        'Efeito na mala': l.efeito,
      }));
      const ws = XLSX.utils.json_to_sheet(planilha);
      ws['!cols'] = [10, 10, 14, 6, 16, 40, 14, 14].map((wch) => ({ wch }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Fluxo');
      XLSX.writeFile(wb, `mala_${nome}_${periodo}_fluxo.xlsx`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível gerar o Excel.');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={exportar}>
          <Download className="mr-1.5 h-4 w-4" />
          Excel
        </Button>
      </div>

      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <CabecalhoOrdenavel
                rotulo="Data"
                campo="data"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
              />
              <TableHead>Tipo</TableHead>
              <CabecalhoOrdenavel
                rotulo="Documento"
                campo="documento"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
              />
              <TableHead>Loja</TableHead>
              <CabecalhoOrdenavel
                rotulo="Código"
                campo="codigo"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
              />
              <CabecalhoOrdenavel
                rotulo="Produto"
                campo="produto"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
              />
              <CabecalhoOrdenavel
                rotulo="Efeito na mala"
                campo="efeito"
                ordenacao={ordem}
                onOrdenar={onOrdenar}
                alinhamento="right"
              />
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginacao.paginatedData.map((l) => (
              <TableRow key={l.id}>
                <TableCell className="tabular-nums">{diaComAno(l.data)}</TableCell>
                <TableCell>
                  <Badge variant={VARIANTE[l.tipo]}>{ROTULO[l.tipo]}</Badge>
                </TableCell>
                <TableCell className="tabular-nums">{l.documento}</TableCell>
                <TableCell className="tabular-nums">{l.loja}</TableCell>
                <TableCell className="font-medium tabular-nums">{l.codigo}</TableCell>
                <TableCell className="max-w-72 truncate text-muted-foreground">
                  {l.produto}
                </TableCell>
                <TableCell
                  className={`text-right font-semibold tabular-nums ${
                    l.efeito > 0 ? 'text-success-strong' : 'text-destructive-strong'
                  }`}
                >
                  {comSinal(l.efeito)}
                </TableCell>
              </TableRow>
            ))}
            {paginacao.totalItems === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="py-6 text-center text-sm text-muted-foreground">
                  Nada com esses filtros.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
          {paginacao.totalItems > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={6} className="font-semibold">
                  {fmt(paginacao.totalItems)} {paginacao.totalItems === 1 ? 'linha' : 'linhas'} ·
                  entrou {fmt(totais.entra)} · saiu {fmt(totais.sai)}
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">
                  {comSinal(totais.entra - totais.sai)}
                </TableCell>
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>
      {paginacao.totalPages > 1 && (
        <Pagination
          currentPage={paginacao.currentPage}
          totalPages={paginacao.totalPages}
          itemsPerPage={paginacao.itemsPerPage}
          totalItems={paginacao.totalItems}
          startIndex={paginacao.startIndex}
          endIndex={paginacao.endIndex}
          onPageChange={paginacao.onPageChange}
          onItemsPerPageChange={paginacao.onItemsPerPageChange}
          unidade="linhas"
        />
      )}
    </div>
  );
}
