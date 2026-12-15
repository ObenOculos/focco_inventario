import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '@/components/layout/AppLayout';
import { PageHeader } from '@/components/PageHeader';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import {
  SITUACOES,
  useAtividadesTiQuery,
  useAtualizarAtividadeTi,
  useCriarAtividadeTi,
  type AtividadeTi,
  type SituacaoAtividade,
} from '@/hooks/useAtividadesTi';

/**
 * Atividades da TI — os pedidos do gestor para o Erick (14/12/2026).
 *
 * O chat do gestor responde sobre os números da tela, mas não cria nem muda nada: o que ele
 * não sabe calcular, ou o que o Fábio quer que exista, vira um pedido aqui. Enquanto o chat
 * não chega, o pedido se cria à mão pelo botão "Novo pedido".
 *
 * Tabela com filtros (situação e intervalo De/Até, como o Fábio gosta) e o detalhe num
 * modal, nunca em outra página. Pedido não se apaga: o que não vai ser feito muda de
 * situação, com a resposta dizendo por quê.
 */

const VARIANTE: Record<SituacaoAtividade, 'info' | 'warning' | 'success' | 'neutral'> = {
  nova: 'info',
  andamento: 'warning',
  feita: 'success',
  recusada: 'neutral',
};
const rotuloSituacao = (s: SituacaoAtividade) => SITUACOES.find((x) => x.valor === s)?.rotulo ?? s;

type Filtro = 'abertas' | SituacaoAtividade | 'todas';
const ABERTAS: SituacaoAtividade[] = ['nova', 'andamento'];

type Atalho = 'este-mes' | 'tres-meses' | 'tudo';
const ATALHOS: { valor: Atalho; rotulo: string }[] = [
  { valor: 'este-mes', rotulo: 'Este mês' },
  { valor: 'tres-meses', rotulo: '3 meses' },
  { valor: 'tudo', rotulo: 'Tudo' },
];

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function doAtalho(a: Atalho): { de: string; ate: string } {
  const hoje = new Date();
  if (a === 'este-mes')
    return { de: iso(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ate: iso(hoje) };
  if (a === 'tres-meses')
    return { de: iso(new Date(hoje.getFullYear(), hoje.getMonth() - 2, 1)), ate: iso(hoje) };
  return { de: '', ate: '' };
}

const data = (s: string) =>
  new Date(s).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

export default function AtividadesTi() {
  const consulta = useAtividadesTiQuery();
  const [filtro, setFiltro] = useState<Filtro>('abertas');
  const [periodo, setPeriodo] = useState(doAtalho('tudo'));
  const [aberta, setAberta] = useState<AtividadeTi | null>(null);
  const [criando, setCriando] = useState(false);

  const todas = useMemo(() => consulta.data ?? [], [consulta.data]);
  const noPeriodo = todas.filter((a) => {
    const dia = iso(new Date(a.created_at));
    return (!periodo.de || dia >= periodo.de) && (!periodo.ate || dia <= periodo.ate);
  });
  const conta = (f: Filtro) =>
    noPeriodo.filter((a) =>
      f === 'todas' ? true : f === 'abertas' ? ABERTAS.includes(a.situacao) : a.situacao === f
    ).length;
  const opcoesFiltro: { valor: Filtro; rotulo: string }[] = [
    { valor: 'abertas', rotulo: `Abertas (${conta('abertas')})` },
    ...SITUACOES.map((s) => ({
      valor: s.valor as Filtro,
      rotulo: `${s.rotulo} (${conta(s.valor)})`,
    })),
    { valor: 'todas', rotulo: `Todas (${conta('todas')})` },
  ];
  const linhas = noPeriodo.filter((a) =>
    filtro === 'todas'
      ? true
      : filtro === 'abertas'
        ? ABERTAS.includes(a.situacao)
        : a.situacao === filtro
  );
  const atalho = ATALHOS.find((a) => {
    const p = doAtalho(a.valor);
    return p.de === periodo.de && p.ate === periodo.ate;
  })?.valor;

  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader
          title="Atividades da TI"
          description="Pedidos para a TI: o que ainda não existe no sistema e alguém quer que exista."
          isFetching={consulta.isFetching && !consulta.isLoading}
          action={
            <Button onClick={() => setCriando(true)}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Novo pedido
            </Button>
          }
        />

        <section className="space-y-4 rounded-2xl border bg-card p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Segmentado<Atalho>
              nome="Intervalo"
              opcoes={ATALHOS}
              valor={atalho ?? null}
              onValor={(a) => setPeriodo(doAtalho(a))}
            />
            <div className="flex items-center gap-1.5">
              <Input
                type="date"
                aria-label="Pedido de"
                value={periodo.de}
                onChange={(e) => setPeriodo((p) => ({ ...p, de: e.target.value }))}
                className="w-40 tabular-nums"
              />
              <span className="text-sm text-muted-foreground">até</span>
              <Input
                type="date"
                aria-label="Pedido até"
                value={periodo.ate}
                onChange={(e) => setPeriodo((p) => ({ ...p, ate: e.target.value }))}
                className="w-40 tabular-nums"
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <Segmentado<Filtro>
              nome="Situação"
              opcoes={opcoesFiltro}
              valor={filtro}
              onValor={setFiltro}
            />
          </div>

          <div className="overflow-x-auto rounded-xl border border-border/80">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">Pedido</th>
                  <th className="px-3 py-3 text-left">Pedido por</th>
                  <th className="px-3 py-3 text-left">Data</th>
                  <th className="px-3 py-3 text-left">Tela</th>
                  <th className="px-4 py-3 text-left">Situação</th>
                </tr>
              </thead>
              <tbody>
                {consulta.isLoading ? (
                  [0, 1, 2].map((i) => (
                    <tr key={i} className="border-t border-border/60">
                      <td colSpan={5} className="px-4 py-3">
                        <Skeleton className="h-5 w-full" />
                      </td>
                    </tr>
                  ))
                ) : consulta.isError ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-destructive-strong">
                      Não foi possível carregar os pedidos. Tente atualizar a página.
                    </td>
                  </tr>
                ) : linhas.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                      Nenhum pedido nesse recorte.
                    </td>
                  </tr>
                ) : (
                  linhas.map((a) => (
                    <tr
                      key={a.id}
                      className="cursor-pointer border-t border-border/60 hover:bg-muted/40"
                      onClick={() => setAberta(a)}
                    >
                      <td className="max-w-md px-4 py-2.5">
                        <button
                          type="button"
                          className="text-left font-medium hover:underline"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAberta(a);
                          }}
                        >
                          {a.titulo}
                        </button>
                        {a.descricao && (
                          <p className="line-clamp-1 text-xs text-muted-foreground">
                            {a.descricao}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2.5">{a.autor}</td>
                      <td className="px-3 py-2.5 tabular-nums">{data(a.created_at)}</td>
                      <td className="px-3 py-2.5 text-muted-foreground">{a.tela ?? '—'}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant={VARIANTE[a.situacao]}>{rotuloSituacao(a.situacao)}</Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <NovoPedido aberto={criando} onFechar={() => setCriando(false)} />
      <DetalhePedido atividade={aberta} onFechar={() => setAberta(null)} />
    </AppLayout>
  );
}

function NovoPedido({ aberto, onFechar }: { aberto: boolean; onFechar: () => void }) {
  const criar = useCriarAtividadeTi();
  const [titulo, setTitulo] = useState('');
  const [descricao, setDescricao] = useState('');
  const [tela, setTela] = useState('');
  const valido = titulo.trim().length >= 3;

  const fechar = () => {
    setTitulo('');
    setDescricao('');
    setTela('');
    onFechar();
  };
  const enviar = () =>
    criar.mutate(
      { titulo, descricao, tela },
      {
        onSuccess: () => {
          toast.success('Pedido enviado para a TI.');
          fechar();
        },
        onError: () => toast.error('Não foi possível enviar o pedido.'),
      }
    );

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && fechar()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Novo pedido para a TI</DialogTitle>
          <DialogDescription>O que você quer que o sistema mostre ou faça?</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="pedido-titulo">Pedido</Label>
            <Input
              id="pedido-titulo"
              value={titulo}
              maxLength={200}
              placeholder="Ex.: margem por marca no estoque por ano"
              onChange={(e) => setTitulo(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pedido-descricao">Detalhes</Label>
            <Textarea
              id="pedido-descricao"
              value={descricao}
              maxLength={5000}
              rows={5}
              placeholder="O que precisa aparecer, para que serve, um exemplo…"
              onChange={(e) => setDescricao(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pedido-tela">Tela (opcional)</Label>
            <Input
              id="pedido-tela"
              value={tela}
              maxLength={300}
              placeholder="Ex.: Visão geral › Focco › Estoque"
              onChange={(e) => setTela(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={fechar}>
            Cancelar
          </Button>
          <Button onClick={enviar} disabled={!valido || criar.isPending}>
            Enviar pedido
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** O trecho da conversa que gerou o pedido, quando veio do chat: `{ conversa: [{papel, texto}] }`. */
function Conversa({ contexto }: { contexto: AtividadeTi['contexto'] }) {
  const conversa =
    contexto &&
    typeof contexto === 'object' &&
    !Array.isArray(contexto) &&
    Array.isArray(contexto.conversa)
      ? (contexto.conversa as { papel?: string; texto?: string }[])
      : null;
  if (!conversa?.length) return null;
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-semibold">Trecho da conversa</p>
      <div className="max-h-60 space-y-2 overflow-y-auto rounded-xl bg-muted p-3 text-sm">
        {conversa.map((m, i) => (
          <p key={i}>
            <span className="font-semibold">{m.papel === 'assistente' ? 'Chat' : 'Pedido'}:</span>{' '}
            {m.texto}
          </p>
        ))}
      </div>
    </div>
  );
}

function DetalhePedido({
  atividade,
  onFechar,
}: {
  atividade: AtividadeTi | null;
  onFechar: () => void;
}) {
  return (
    <Dialog open={atividade !== null} onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {atividade && <Detalhe key={atividade.id} a={atividade} onFechar={onFechar} />}
      </DialogContent>
    </Dialog>
  );
}

function Detalhe({ a, onFechar }: { a: AtividadeTi; onFechar: () => void }) {
  const atualizar = useAtualizarAtividadeTi();
  const [situacao, setSituacao] = useState<SituacaoAtividade>(a.situacao);
  const [resposta, setResposta] = useState(a.resposta ?? '');
  const mudou = situacao !== a.situacao || resposta.trim() !== (a.resposta ?? '');

  const salvar = () =>
    atualizar.mutate(
      { id: a.id, situacao, resposta },
      {
        onSuccess: () => {
          toast.success('Pedido atualizado.');
          onFechar();
        },
        onError: () => toast.error('Não foi possível salvar.'),
      }
    );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{a.titulo}</DialogTitle>
        <DialogDescription>
          Pedido por {a.autor} em {data(a.created_at)}
          {a.origem === 'chat' ? ', pelo chat' : ''}
          {a.tela ? ` · ${a.tela}` : ''}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        {a.descricao && <p className="whitespace-pre-wrap text-sm">{a.descricao}</p>}
        <Conversa contexto={a.contexto} />
        <div className="grid gap-4 border-t pt-4">
          <div className="space-y-1.5">
            <Label htmlFor="pedido-situacao">Situação</Label>
            <Select value={situacao} onValueChange={(v) => setSituacao(v as SituacaoAtividade)}>
              <SelectTrigger id="pedido-situacao" className="sm:w-60">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SITUACOES.map((s) => (
                  <SelectItem key={s.valor} value={s.valor}>
                    {s.rotulo}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pedido-resposta">Resposta da TI</Label>
            <Textarea
              id="pedido-resposta"
              value={resposta}
              maxLength={5000}
              rows={3}
              placeholder="Ex.: feito, está na aba Estoque da Focco."
              onChange={(e) => setResposta(e.target.value)}
            />
          </div>
          {a.concluida_em && (
            <p className="text-xs text-muted-foreground">
              {a.situacao === 'feita' ? 'Concluído' : 'Encerrado'} em {data(a.concluida_em)}.
            </p>
          )}
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onFechar}>
          Fechar
        </Button>
        <Button onClick={salvar} disabled={!mudou || atualizar.isPending}>
          Salvar
        </Button>
      </DialogFooter>
    </>
  );
}
