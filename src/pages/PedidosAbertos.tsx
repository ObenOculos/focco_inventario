/**
 * Pedidos em aberto — pedidos de mala que ainda não viraram nota no Ciclone.
 *
 * Pedido do Erick (15/12/2026): a conta da mala só enxerga NOTA. Remessa entregue ao
 * representante com o pedido ainda aberto vira falta falsa na conferência. Aqui ficam
 * todos esses pedidos, e a caixinha de cada um decide se ele conta na conferência.
 *
 * O padrão é NÃO contar: nenhuma conferência muda sozinha. A escolha fica salva e vale na
 * página da mala para todo mundo.
 */
import { useMemo, useState } from 'react';
import { format, startOfYear } from 'date-fns';
import { AlertTriangle, ClipboardList, Info, PackageCheck, Receipt } from 'lucide-react';
import { CartaoResumo } from '@/components/CartaoResumo';
import { toast } from 'sonner';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { CabecalhoOrdenavel } from '@/components/CabecalhoOrdenavel';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useErpPedidosAbertosQuery } from '@/hooks/useConsultaErpQuery';
import { useMarcarPedido, usePedidosConsideradosQuery } from '@/hooks/usePedidosConsiderados';
import { useIsMobile } from '@/hooks/use-mobile';
import { fmt } from '@/lib/formatoEstoque';
import { nomeCurto } from '@/lib/faturamentoFocco';
import { alternarOrdem, type Ordenacao } from '@/lib/ordenacao';
import { agruparPedidos, type PedidoAberto } from '@/lib/pedidosAbertos';

const TODOS = 'todos';
const NENHUM: ReadonlySet<string> = new Set();
const reais = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dia = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

const ROTULO_TIPO = { remessa: 'Remessa', venda: 'Venda' } as const;
const VARIANTE_TIPO = { remessa: 'secondary', venda: 'info' } as const;

type FiltroTipo = typeof TODOS | 'remessa' | 'venda';
const TIPOS: { valor: FiltroTipo; rotulo: string }[] = [
  { valor: TODOS, rotulo: 'Todos' },
  { valor: 'remessa', rotulo: 'Remessa' },
  { valor: 'venda', rotulo: 'Venda' },
];
type FiltroConta = typeof TODOS | 'sim' | 'nao';
const CONTA: { valor: FiltroConta; rotulo: string }[] = [
  { valor: TODOS, rotulo: 'Todos' },
  { valor: 'sim', rotulo: 'Contando' },
  { valor: 'nao', rotulo: 'Não contando' },
];

type FiltroSituacao = typeof TODOS | 'separado' | 'em_nota';
const SITUACOES: { valor: FiltroSituacao; rotulo: string }[] = [
  { valor: TODOS, rotulo: 'Todos' },
  { valor: 'separado', rotulo: 'Separado' },
  { valor: 'em_nota', rotulo: 'Já em nota' },
];

type Campo = 'pedido' | 'emissao' | 'representante' | 'cliente' | 'pecas' | 'unidades' | 'valor';

export default function PedidosAbertos() {
  const hoje = format(new Date(), 'yyyy-MM-dd');
  const [periodo, setPeriodo] = useState({
    de: format(startOfYear(new Date()), 'yyyy-MM-dd'),
    ate: hoje,
  });
  const [tipo, setTipo] = useState<FiltroTipo>(TODOS);
  const [conta, setConta] = useState<FiltroConta>(TODOS);
  const [situacao, setSituacao] = useState<FiltroSituacao>(TODOS);
  const [representante, setRepresentante] = useState<string>(TODOS);
  const [ordem, setOrdem] = useState<Ordenacao<Campo>>({ campo: 'emissao', direcao: 'desc' });
  const [aberto, setAberto] = useState<PedidoAberto | null>(null);
  const celular = useIsMobile();

  const consulta = useErpPedidosAbertosQuery(periodo);
  const consideradosQ = usePedidosConsideradosQuery();
  const considerados = consideradosQ.data ?? NENHUM;
  const marcar = useMarcarPedido();

  const pedidos = useMemo(() => agruparPedidos(consulta.data ?? []), [consulta.data]);
  const representantes = useMemo(
    () =>
      [
        ...new Map(pedidos.map((p) => [String(p.representanteCod), p.representante])).entries(),
      ].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')),
    [pedidos]
  );

  const visiveis = useMemo(() => {
    const sinal = ordem.direcao === 'asc' ? 1 : -1;
    return pedidos
      .filter(
        (p) =>
          (tipo === TODOS || p.tipo === tipo) &&
          (representante === TODOS || String(p.representanteCod) === representante) &&
          (conta === TODOS || considerados.has(p.chave) === (conta === 'sim')) &&
          (situacao === TODOS || (situacao === 'separado' ? p.conferido : p.faturadoDepois > 0))
      )
      .sort((a, b) => {
        const x = a[ordem.campo];
        const y = b[ordem.campo];
        if (typeof x === 'string' && typeof y === 'string')
          return x.localeCompare(y, 'pt-BR') * sinal;
        return (Number(x) - Number(y)) * sinal;
      });
  }, [pedidos, tipo, representante, conta, situacao, considerados, ordem]);

  const total = visiveis.reduce(
    (t, p) => ({
      pecas: t.pecas + p.pecas,
      unidades: t.unidades + p.unidades,
      valor: t.valor + p.valor,
      separadas: t.separadas + (p.conferido ? p.unidades : 0),
      emNota: t.emNota + p.faturadoDepois,
      contando: t.contando + (considerados.has(p.chave) ? p.unidades - p.faturadoDepois : 0),
    }),
    { pecas: 0, unidades: 0, valor: 0, separadas: 0, emNota: 0, contando: 0 }
  );

  const trocarData = (campo: 'de' | 'ate', valor: string) => {
    const novo = { ...periodo, [campo]: valor };
    if (novo.de && novo.ate && novo.de <= novo.ate) setPeriodo(novo);
  };
  const onOrdenar = (c: Campo) =>
    setOrdem((o) => alternarOrdem(o, c, c === 'representante' || c === 'cliente' ? 'asc' : 'desc'));

  const alternar = (p: PedidoAberto, considerar: boolean) =>
    marcar.mutate(
      { empresa: p.empresa, pedido: p.pedido, considerar },
      {
        onSuccess: () =>
          toast.success(
            considerar
              ? `Pedido ${p.pedido} passa a contar na conferência de ${nomeCurto(p.representante)}.`
              : `Pedido ${p.pedido} saiu da conferência.`
          ),
        onError: () => toast.error('Não foi possível salvar. Tente de novo.'),
      }
    );

  const caixa = (p: PedidoAberto) => (
    <Checkbox
      checked={considerados.has(p.chave)}
      disabled={marcar.isPending || consideradosQ.isLoading}
      onCheckedChange={(v) => alternar(p, v === true)}
      onClick={(e) => e.stopPropagation()}
      aria-label={`Contar o pedido ${p.pedido} na conferência`}
    />
  );

  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader
          title="Pedidos em aberto"
          description="Pedidos de mala que ainda não viraram nota no Ciclone: o pedido, o que já foi separado, o que saiu em outra nota e o que conta na mala."
        />

        {/* Pedido × saída física × nota × baixa (Fábio, 22/12/2026, ponto 7). A baixa no
            Ciclone só acontece com a nota: pedido em aberto não tem movimento no kardex. */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <CartaoResumo
            icone={ClipboardList}
            titulo="Pedido sem nota"
            numero={fmt(total.unidades)}
            frase={`unidades em ${fmt(visiveis.length)} ${visiveis.length === 1 ? 'pedido' : 'pedidos'}, sem baixa no Ciclone`}
            info="No Ciclone, o estoque só baixa quando a nota é emitida. Enquanto o pedido está aberto, o depósito ainda mostra a peça, mesmo que ela já esteja com o representante."
          />
          <CartaoResumo
            icone={PackageCheck}
            titulo="Separado"
            numero={fmt(total.separadas)}
            frase="unidades com a separação conferida: saíram da prateleira"
          />
          <CartaoResumo
            icone={Receipt}
            titulo="Já em outra nota"
            tom={total.emNota > 0 ? 'atencao' : 'neutro'}
            numero={fmt(total.emNota)}
            frase="unidades da mesma peça faturadas depois para o mesmo cliente"
            info="O Ciclone às vezes fatura a remessa num pedido novo e deixa o antigo aberto. Essa parte é descontada sozinha do pedido marcado na conferência da mala: não baixa duas vezes. Vale cancelar o pedido antigo no Ciclone."
          />
          <CartaoResumo
            icone={AlertTriangle}
            titulo="Contando na mala"
            numero={fmt(total.contando)}
            frase="unidades dos pedidos marcados, sem o que já virou nota"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-sm text-muted-foreground">De:</span>
            <Input
              type="date"
              aria-label="Emissão do pedido: de"
              value={periodo.de}
              onChange={(e) => trocarData('de', e.target.value)}
              className="w-40 tabular-nums"
            />
            <span className="text-sm text-muted-foreground">Até:</span>
            <Input
              type="date"
              aria-label="Emissão do pedido: até"
              value={periodo.ate}
              onChange={(e) => trocarData('ate', e.target.value)}
              className="w-40 tabular-nums"
            />
          </div>
          <Segmentado<FiltroTipo> nome="Tipo" opcoes={TIPOS} valor={tipo} onValor={setTipo} />
          <Segmentado<FiltroSituacao>
            nome="Situação"
            opcoes={SITUACOES}
            valor={situacao}
            onValor={setSituacao}
          />
          <Segmentado<FiltroConta>
            nome="Na conferência"
            opcoes={CONTA}
            valor={conta}
            onValor={setConta}
          />
          <Select value={representante} onValueChange={setRepresentante}>
            <SelectTrigger
              aria-label="Representante"
              className={`w-full font-normal sm:w-64 ${representante !== TODOS ? 'border-primary/60' : ''}`}
            >
              <span className="truncate">
                <span className="text-muted-foreground">Representante: </span>
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TODOS}>Todos</SelectItem>
              {representantes.map(([cod, nome]) => (
                <SelectItem key={cod} value={cod}>
                  {nomeCurto(nome)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Como funciona"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent"
              >
                <Info className="h-4 w-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-sm text-sm">
              A conferência da mala só conta nota. Marque o pedido que já foi entregue ao
              representante para ele contar como remessa (ou venda) na página da mala. Quando a nota
              sair, a parte faturada é descontada sozinha (coluna &quot;Já em nota&quot;); desmarque
              quando o pedido inteiro tiver virado nota. A data é a da emissão do pedido.
            </TooltipContent>
          </Tooltip>
        </div>

        {consulta.isError ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-destructive-strong">
              {consulta.error.message || 'ERP fora do ar agora. Tente de novo daqui a pouco.'}
            </CardContent>
          </Card>
        ) : consulta.isLoading ? (
          <Skeleton className="h-64 rounded-2xl" />
        ) : visiveis.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              {pedidos.length === 0
                ? 'Nenhum pedido de mala em aberto no período. Tudo já virou nota.'
                : 'Nenhum pedido com esses filtros.'}
            </CardContent>
          </Card>
        ) : celular ? (
          <ul className="space-y-2">
            {visiveis.map((p) => (
              <li key={p.chave}>
                <Card>
                  <CardContent className="flex items-start gap-3 p-4">
                    <span className="pt-0.5">{caixa(p)}</span>
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => setAberto(p)}
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge variant={VARIANTE_TIPO[p.tipo]}>{ROTULO_TIPO[p.tipo]}</Badge>
                        <span className="font-semibold tabular-nums">Pedido {p.pedido}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {dia(p.emissao)}
                        </span>
                      </span>
                      <span className="mt-1 block truncate text-sm">
                        {nomeCurto(p.representante)}
                      </span>
                      <span className="block text-xs tabular-nums text-muted-foreground">
                        {fmt(p.pecas)} peças · {fmt(p.unidades)} unidades · {reais(p.valor)}
                      </span>
                      {(p.conferido || p.faturadoDepois > 0) && (
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {p.conferido && <Badge variant="success">Separado</Badge>}
                          {p.faturadoDepois > 0 && (
                            <Badge variant="warning">{fmt(p.faturadoDepois)} já em nota</Badge>
                          )}
                        </span>
                      )}
                    </button>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-2xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">Conta?</TableHead>
                  <CabecalhoOrdenavel
                    rotulo="Pedido"
                    campo="pedido"
                    ordenacao={ordem}
                    onOrdenar={onOrdenar}
                  />
                  <TableHead>Tipo</TableHead>
                  <CabecalhoOrdenavel
                    rotulo="Emissão"
                    campo="emissao"
                    ordenacao={ordem}
                    onOrdenar={onOrdenar}
                  />
                  <CabecalhoOrdenavel
                    rotulo="Representante"
                    campo="representante"
                    ordenacao={ordem}
                    onOrdenar={onOrdenar}
                  />
                  <CabecalhoOrdenavel
                    rotulo="Cliente"
                    campo="cliente"
                    ordenacao={ordem}
                    onOrdenar={onOrdenar}
                  />
                  <CabecalhoOrdenavel
                    rotulo="Peças"
                    campo="pecas"
                    ordenacao={ordem}
                    onOrdenar={onOrdenar}
                    alinhamento="right"
                  />
                  <CabecalhoOrdenavel
                    rotulo="Unidades"
                    campo="unidades"
                    ordenacao={ordem}
                    onOrdenar={onOrdenar}
                    alinhamento="right"
                  />
                  <CabecalhoOrdenavel
                    rotulo="Valor"
                    campo="valor"
                    ordenacao={ordem}
                    onOrdenar={onOrdenar}
                    alinhamento="right"
                  />
                  <TableHead>Separado</TableHead>
                  <TableHead className="text-right">Já em nota</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visiveis.map((p) => (
                  <TableRow key={p.chave} className="cursor-pointer" onClick={() => setAberto(p)}>
                    <TableCell>{caixa(p)}</TableCell>
                    <TableCell className="font-semibold tabular-nums">{p.pedido}</TableCell>
                    <TableCell>
                      <Badge variant={VARIANTE_TIPO[p.tipo]}>{ROTULO_TIPO[p.tipo]}</Badge>
                    </TableCell>
                    <TableCell className="tabular-nums">{dia(p.emissao)}</TableCell>
                    <TableCell>{nomeCurto(p.representante)}</TableCell>
                    <TableCell className="max-w-56 truncate text-muted-foreground">
                      {p.cliente}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(p.pecas)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(p.unidades)}</TableCell>
                    <TableCell className="text-right tabular-nums">{reais(p.valor)}</TableCell>
                    <TableCell>
                      {p.conferido ? (
                        <Badge variant="success">Separado</Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {p.faturadoDepois > 0 ? (
                        <span className="font-semibold text-warning-strong">
                          {fmt(p.faturadoDepois)}
                          <span className="block text-xs font-normal">
                            NF {p.notasDepois.join(', ')}
                          </span>
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={6} className="font-semibold">
                    {fmt(visiveis.length)} {visiveis.length === 1 ? 'pedido' : 'pedidos'}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {fmt(total.pecas)}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {fmt(total.unidades)}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {reais(total.valor)}
                  </TableCell>
                  <TableCell className="font-semibold tabular-nums">
                    {fmt(total.separadas)}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {fmt(total.emNota)}
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}
      </div>

      <Dialog open={!!aberto} onOpenChange={(v) => !v && setAberto(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          {aberto && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  Pedido {aberto.pedido}
                  <Badge variant={VARIANTE_TIPO[aberto.tipo]}>{ROTULO_TIPO[aberto.tipo]}</Badge>
                </DialogTitle>
                <DialogDescription>
                  {dia(aberto.emissao)} · Loja {aberto.empresa} · {nomeCurto(aberto.representante)}
                  {aberto.cliente !== aberto.representante && ` · Cliente: ${aberto.cliente}`}
                  {aberto.criou && ` · Digitado por ${nomeCurto(aberto.criou)}`}
                </DialogDescription>
              </DialogHeader>
              {aberto.obs && <p className="rounded-xl bg-muted p-3 text-sm">{aberto.obs}</p>}
              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-sm font-medium">
                {caixa(aberto)}
                Contar este pedido na conferência da mala
              </label>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Código</TableHead>
                    <TableHead>Produto</TableHead>
                    <TableHead>Marca</TableHead>
                    <TableHead className="text-right">Unidades</TableHead>
                    <TableHead className="text-right">Valor</TableHead>
                    <TableHead className="text-right">Já em nota</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {aberto.itens.map((i, n) => (
                    <TableRow key={`${i.key}-${n}`}>
                      <TableCell className="font-medium tabular-nums">
                        {i.codigo_auxiliar}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{i.nome}</TableCell>
                      <TableCell>{i.marca}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(i.quantidade)}</TableCell>
                      <TableCell className="text-right tabular-nums">{reais(i.valor)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {i.faturado_depois ? (
                          <span className="text-warning-strong">
                            {fmt(Math.min(i.quantidade, i.faturado_depois))}
                            {i.notas_depois && (
                              <span className="block text-xs">NF {i.notas_depois}</span>
                            )}
                          </span>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
