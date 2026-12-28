import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { PageLoader } from '@/components/PageLoader';
import { StatusInventarioBadge, rotuloStatusInventario } from '@/components/StatusInventarioBadge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { RefetchIndicator } from '@/components/RefetchIndicator';
import { Pagination } from '@/components/Pagination';
import { usePagination } from '@/hooks/usePagination';
import { useFiltroAno } from '@/hooks/useFiltroAno';
import { FileCode, Package, X } from 'lucide-react';
import { format } from 'date-fns';
import { DialogGerarXml } from '@/components/DialogGerarXml';
import { buscarItensContados } from '@/lib/xmlConferencia';
import {
  useInventariosParaXmlQuery,
  type InventarioXml,
} from '@/hooks/useInventariosParaXmlQuery';

const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Geração de XML Ciclone a partir de um inventário.
 *
 * Estruturada nos mesmos dois blocos de Comparar Inventários — **escopo** em cima
 * (ano · vendedor · status) e **resultado** embaixo (contagem no cabeçalho, lista no corpo).
 * A separação não é estética: ano, vendedor e status definem *o que entra na lista*,
 * enquanto a busca filtra *o que já entrou*. Antes os quatro dividiam a mesma barra.
 *
 * A listagem continua em cartões: nesta tela cada inventário é um alvo de ação — escolher
 * um e gerar o arquivo — e não uma linha para comparar com as vizinhas. Os cartões agora
 * moram DENTRO do cartão de resultado, em vez de flutuarem soltos na página.
 */
export function XmlPorInventarioTab() {
  const navigate = useNavigate();
  const { data: inventarios = [], isLoading, isFetching } = useInventariosParaXmlQuery();

  const { anos, ano, setAno, itensDoAno } = useFiltroAno(inventarios);
  const [statusFilter, setStatusFilter] = useState<string>('todos');
  const [vendedorFilter, setVendedorFilter] = useState<string>('todos');

  const [xmlInv, setXmlInv] = useState<InventarioXml | null>(null);

  // Vendedores e status são apurados DENTRO do ano: oferecer opção que não existe no
  // recorte atual leva o usuário a um resultado vazio sem explicação.
  const vendedoresUnicos = useMemo(() => {
    const map = new Map<string, string>();
    itensDoAno.forEach((i) => {
      if (!map.has(i.codigo_vendedor)) map.set(i.codigo_vendedor, i.nome_vendedor);
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [itensDoAno]);

  const statusDisponiveis = useMemo(() => {
    const counts = new Map<string, number>();
    itensDoAno.forEach((i) => counts.set(i.status, (counts.get(i.status) ?? 0) + 1));
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [itensDoAno]);

  // Facetas aplicadas antes da paginação; a busca textual fica a cargo do usePagination
  const facetados = useMemo(
    () =>
      itensDoAno.filter((i) => {
        if (statusFilter !== 'todos' && i.status !== statusFilter) return false;
        if (vendedorFilter !== 'todos' && i.codigo_vendedor !== vendedorFilter) return false;
        return true;
      }),
    [itensDoAno, statusFilter, vendedorFilter]
  );

  // Sem busca textual: o campo procurava por nome e código de vendedor, exatamente o que o
  // select de Vendedor logo acima resolve — e com precisão, em vez de por correspondência
  // parcial. Dois controles para o mesmo recorte só dividem a atenção.
  const { paginatedData, ...paginationProps } = usePagination({
    data: facetados,
    itemsPerPage: 12,
  });

  const filtrosAtivos = statusFilter !== 'todos' || vendedorFilter !== 'todos';

  const limparFiltros = () => {
    setStatusFilter('todos');
    setVendedorFilter('todos');
  };

  // Trocar de ano zera os recortes de dentro dele — o vendedor escolhido pode não ter
  // inventário no ano novo, e o status pode não ocorrer lá.
  const trocarAno = (novo: string) => {
    setAno(novo);
    setStatusFilter('todos');
    setVendedorFilter('todos');
  };

  return (
    <div className="space-y-6">
      {/* ── Escopo ───────────────────────────────────────────────────────────────
          Sem título nem descrição: o <h1> da página e o rótulo da aba já dizem o que
          é a tela, e o card de filtros não precisa se apresentar. A ressalva de que
          gerar não altera nada foi para o diálogo, onde é lida na hora de gerar. */}
      <Card>
        <CardContent className="p-4 sm:p-5">
          <div className="grid items-end gap-3 lg:grid-cols-[auto_minmax(0,1.2fr)_minmax(0,1fr)_auto]">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Ano
              </Label>
              <Select value={ano} onValueChange={trocarAno} disabled={isLoading}>
                <SelectTrigger className="w-full lg:w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {anos.map((a) => (
                    <SelectItem key={a} value={a}>
                      {a}
                    </SelectItem>
                  ))}
                  <SelectItem value="todos">Todos</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Vendedor
              </Label>
              <Select value={vendedorFilter} onValueChange={setVendedorFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="Todos" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os vendedores</SelectItem>
                  {vendedoresUnicos.map(([codigo, nome]) => (
                    <SelectItem key={codigo} value={codigo}>
                      {nome} ({codigo})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Status
              </Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="Todos" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os status ({itensDoAno.length})</SelectItem>
                  {statusDisponiveis.map(([status, count]) => (
                    <SelectItem key={status} value={status}>
                      {rotuloStatusInventario(status)} ({count})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {filtrosAtivos && (
              <Button variant="ghost" onClick={limparFiltros} className="w-full lg:w-auto">
                <X className="h-4 w-4" />
                Limpar
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ── Resultado ────────────────────────────────────────────────────────────── */}
      {isLoading ? (
        <Card>
          <PageLoader inline label="Carregando inventários" />
        </Card>
      ) : (
        <Card>
          <CardHeader className="pb-4">
            <div className="flex items-center gap-2">
              <CardTitle>
                {paginationProps.totalItems}{' '}
                {paginationProps.totalItems === 1 ? 'inventário' : 'inventários'}
              </CardTitle>
              {filtrosAtivos && (
                <span className="text-xs font-normal text-muted-foreground">
                  de {itensDoAno.length}
                </span>
              )}
              <RefetchIndicator isFetching={isFetching && !isLoading} />
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            {paginationProps.totalItems === 0 ? (
              <div className="flex flex-col items-center px-6 py-16 text-center">
                <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                  <Package className="size-7" />
                </div>
                <p className="text-base font-semibold">
                  {inventarios.length === 0
                    ? 'Nenhum inventário registrado'
                    : 'Nenhum inventário no recorte atual'}
                </p>
                <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                  {inventarios.length === 0
                    ? 'Inventários salvos pelos vendedores aparecem aqui.'
                    : `Não há inventário em ${ano === 'todos' ? 'nenhum ano' : ano} com esses filtros.`}
                </p>
                {filtrosAtivos && (
                  <Button variant="ghost" size="sm" onClick={limparFiltros} className="mt-3">
                    Limpar filtros
                  </Button>
                )}
              </div>
            ) : (
              <>
                {/* Cartões, e não tabela: aqui cada inventário é um alvo de ação — a leitura
                    é "escolher um e gerar", não "comparar números entre linhas". O botão de
                    largura total dentro do cartão é o ponto da tela. */}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {paginatedData.map((inv) => {
                    const semItens = inv.total_unidades === 0;
                    return (
                      <div
                        key={inv.id}
                        className="flex flex-col gap-3 rounded-xl border border-border/80 p-4 transition-colors hover:border-primary/40"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold">{inv.nome_vendedor}</p>
                            <p className="font-mono text-xs text-muted-foreground">
                              {inv.codigo_vendedor}
                            </p>
                          </div>
                          <StatusInventarioBadge status={inv.status} />
                        </div>

                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span className="flex items-center gap-1.5">
                            <Package size={14} />
                            <span className="tabular-nums">
                              {inv.total_produtos} {inv.total_produtos === 1 ? 'peça' : 'peças'} · {inv.total_unidades} un.
                            </span>
                          </span>
                          <span className="tabular-nums">
                            {format(new Date(inv.data_inventario), 'dd/MM/yyyy')}
                          </span>
                        </div>

                        <div className="text-xs text-muted-foreground">
                          Valor:{' '}
                          <strong className="tabular-nums text-foreground">
                            {moeda(inv.valor_total)}
                          </strong>
                        </div>

                        <div className="mt-auto grid grid-cols-2 gap-2">
                          <Button size="sm" variant="outline" asChild>
                            <Link
                              to={`/central/mala/${inv.codigo_vendedor}?aba=conferir&inventario=${inv.id}`}
                            >
                              Abrir
                            </Link>
                          </Button>
                          <Button size="sm" disabled={semItens} onClick={() => setXmlInv(inv)}>
                            <FileCode className="h-4 w-4" />
                            {semItens ? 'Sem itens' : 'Gerar XML'}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {paginationProps.totalPages > 1 && <Pagination {...paginationProps} />}
              </>
            )}
          </CardContent>
        </Card>
      )}

      {xmlInv && (
        <DialogGerarXml
          codigoVendedor={xmlInv.codigo_vendedor}
          nomeVendedor={xmlInv.nome_vendedor}
          dataInventario={xmlInv.data_inventario}
          status={xmlInv.status}
          itensDe={() => buscarItensContados(xmlInv.id)}
          onConferir={(recorte) =>
            navigate(
              `/central/mala/${xmlInv.codigo_vendedor}?aba=conferir&inventario=${xmlInv.id}&xml=${recorte}`
            )
          }
          onFechar={() => setXmlInv(null)}
        />
      )}
    </div>
  );
}
