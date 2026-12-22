import { useMemo, useState, type ReactNode } from 'react';
import { format } from 'date-fns';
import { Check, ChevronRight, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DicaInfo } from '@/components/CartaoResumo';
import { useTresEstoquesDasMalas } from '@/hooks/useTresEstoquesDasMalas';
import { NIVEIS } from '@/lib/categoriasProduto';
import { fmt } from '@/lib/formatoEstoque';
import {
  arvoreTres,
  somarTres,
  type NoTres,
  type PecaTres,
  type TresNumeros,
} from '@/lib/tresEstoques';

/**
 * Sistema × Teórico × Inventário de uma mala, ou de todas lado a lado (pedido do Erick,
 * 21/12/2026). O Teórico fica no MEIO e as duas diferenças são contra ele: a régua é o
 * que as notas dizem, e a pergunta é quanto o Ciclone e a contagem se afastam dela.
 */

const TH = 'px-3 py-3 text-right font-semibold';
const TD = 'px-3 py-2.5 text-right tabular-nums';

const dia = (iso: string) => format(new Date(iso), 'dd/MM');

/** Diferença com sinal E palavra: a cor sozinha não diz falta de sobra a quem não vê cor. */
export function Diferenca({
  valor,
  empilhada = false,
}: {
  valor: number | null;
  /** A palavra embaixo do número: a coluna fica estreita na tabela das malas. */
  empilhada?: boolean;
}) {
  if (valor === null) return <span className="text-muted-foreground">—</span>;
  if (valor === 0)
    return (
      <span className="inline-flex items-center gap-1 text-success-strong">
        <Check className="h-3.5 w-3.5" aria-hidden="true" />0
      </span>
    );
  return (
    <span
      className={`font-semibold ${valor < 0 ? 'text-destructive-strong' : 'text-warning-strong'}`}
    >
      {valor > 0 ? '+' : '−'}
      {fmt(Math.abs(valor))}{' '}
      <span className={`text-xs font-normal ${empilhada ? 'block' : ''}`}>
        {valor < 0 ? 'falta' : 'sobra'}
      </span>
    </span>
  );
}

function Numeros({ n, forte }: { n: TresNumeros; forte?: boolean }) {
  return (
    <>
      <td className={TD}>{fmt(n.sistema)}</td>
      <td className={`${TD} bg-muted/30 ${forte ? 'font-bold' : 'font-semibold'}`}>
        {fmt(n.teorico)}
      </td>
      <td className={TD}>{n.inventario === null ? '—' : fmt(n.inventario)}</td>
      <td className={TD}>
        <Diferenca valor={n.sistema - n.teorico} />
      </td>
      <td className={`${TD} pr-4`}>
        <Diferenca valor={n.inventario === null ? null : n.inventario - n.teorico} />
      </td>
    </>
  );
}

function Cabecalho({ primeira, contagem }: { primeira: string; contagem: string | null }) {
  return (
    <thead className="sticky top-0 z-10 bg-muted text-xs uppercase tracking-wider text-muted-foreground">
      <tr>
        <th className="px-4 py-3 text-left font-semibold">{primeira}</th>
        <th className={TH}>Sistema</th>
        <th className={`${TH} bg-muted-foreground/10 text-foreground`}>Teórico</th>
        <th className={TH}>Inventário{contagem && ` (${contagem})`}</th>
        <th className={TH}>Sistema − Teórico</th>
        <th className={`${TH} pr-4`}>Inventário − Teórico</th>
      </tr>
    </thead>
  );
}

export const INFO_TRES =
  'Sistema: saldo da mala no Ciclone agora. Teórico: só as notas — remessa menos venda menos retorno, desde a mala vazia na 1ª venda até hoje (o "Desde a 1ª venda" da Ficha da mala). Inventário: a última contagem APROVADA mais o que as notas mexeram depois dela, para comparar com o Teórico na mesma data. Pedidos de mala sem nota não entram.';

const semAcento = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/**
 * A conta de UMA mala num modal (regra do Fábio: detalhe em modal, nunca outra página). Abre
 * pelo clique na mala — em "Onde está o estoque" e na tabela da aba Malas —, e só então
 * consulta o Ciclone: são 3 ou 4 consultas por mala.
 */
export function ContaDaMala({
  mala,
  onFechar,
  acao,
}: {
  mala: { codigo: string; nome: string } | null;
  onFechar: () => void;
  /** Botão extra no rodapé (ex.: "Abrir a ficha da mala"). */
  acao?: ReactNode;
}) {
  return (
    <Dialog open={mala !== null} onOpenChange={(v) => !v && onFechar()}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-6xl"
        // Sem foco automático: ele caía no ⓘ e a dica abria por cima do título.
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Sistema × Teórico × Inventário{mala ? ` · ${mala.nome}` : ''}</DialogTitle>
        </DialogHeader>
        {mala && <ConteudoDaMala key={mala.codigo} codigo={mala.codigo} />}
        {acao && <div className="flex justify-end">{acao}</div>}
      </DialogContent>
    </Dialog>
  );
}

function ConteudoDaMala({ codigo }: { codigo: string }) {
  const codigos = useMemo(() => [codigo], [codigo]);
  const { malas } = useTresEstoquesDasMalas(codigos, true);
  const dados = malas[0];
  const [busca, setBusca] = useState('');
  const termo = semAcento(busca.trim());
  const achadas = useMemo(
    () =>
      termo && dados?.pecas
        ? dados.pecas.filter((p) => semAcento(`${p.codigo} ${p.nome}`).includes(termo))
        : [],
    [termo, dados?.pecas]
  );
  const temContagem = !!dados?.contagem;
  const arvore = useMemo(
    () => (dados?.pecas ? arvoreTres(dados.pecas, temContagem) : null),
    [dados?.pecas, temContagem]
  );
  const total = dados?.pecas ? somarTres(dados.pecas, temContagem) : null;
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const alternar = (k: string) =>
    setAbertos((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  if (dados?.falhou)
    return (
      <p className="rounded-xl bg-destructive-subtle p-4 text-sm text-destructive-strong">
        Não foi possível buscar as notas desta mala no Ciclone. Tente de novo em instantes.
      </p>
    );
  if (!arvore || !total)
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          Somando as notas desde a 1ª venda e a última contagem aprovada…
        </p>
        <div className="h-64 animate-pulse rounded-xl bg-muted" />
      </div>
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
        <span className="text-muted-foreground">
          {dados?.contagem
            ? `Contagem aprovada de ${dia(dados.contagem.data)}`
            : 'Sem contagem aprovada'}
        </span>
        <DicaInfo>{INFO_TRES}</DicaInfo>
      </div>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar peça (ex.: OB1108)"
          aria-label="Buscar peça"
          className="pl-9"
        />
      </div>
      <div className="max-h-[60vh] overflow-auto rounded-xl border border-border/80">
        <table className="w-full text-sm">
          <Cabecalho
            primeira={termo ? 'Peça' : NIVEIS.map((n) => n.rotulo).join(' › ')}
            contagem={dados?.contagem ? dia(dados.contagem.data) : null}
          />
          <tbody>
            {termo
              ? achadas.map((p) => <LinhaPeca key={p.chave} peca={p} recuo="pl-4" comCategoria />)
              : arvore.map((no) => (
                  <Ramo key={no.chave} no={no} nivel={0} abertos={abertos} onAlternar={alternar} />
                ))}
            {(termo ? achadas.length : arvore.length) === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  {termo
                    ? 'Nenhuma peça com essa busca.'
                    : 'Nada nesta mala: nem saldo, nem nota, nem contagem.'}
                </td>
              </tr>
            )}
          </tbody>
          {!termo && (
            <tfoot className="border-t bg-muted/40 font-bold">
              <tr>
                <td className="px-4 py-3">Total</td>
                <Numeros n={total} forte />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Clique numa linha para abrir a categoria seguinte; no grupo, as peças aparecem da maior
        diferença para a menor.
      </p>
    </div>
  );
}

const RECUO = ['pl-4', 'pl-9', 'pl-14', 'pl-[4.75rem]', 'pl-24'];

function Ramo({
  no,
  nivel,
  abertos,
  onAlternar,
}: {
  no: NoTres;
  nivel: number;
  abertos: Set<string>;
  onAlternar: (k: string) => void;
}) {
  const aberto = abertos.has(no.chave);
  return (
    <>
      <tr
        onClick={() => onAlternar(no.chave)}
        className={`cursor-pointer border-t border-border/60 hover:bg-muted/40 ${
          nivel === 0 ? '' : 'text-[13px]'
        }`}
      >
        <td className={`py-2.5 pr-3 ${RECUO[nivel]}`}>
          <button
            type="button"
            aria-expanded={aberto}
            className={`flex items-center gap-1.5 text-left ${nivel === 0 ? 'font-semibold' : 'font-medium'}`}
          >
            <ChevronRight
              className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${aberto ? 'rotate-90' : ''}`}
              aria-hidden="true"
            />
            <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              {NIVEIS[nivel].rotulo}
            </span>
            {no.valor}
          </button>
        </td>
        <Numeros n={no} />
      </tr>
      {aberto &&
        (no.filhos.length > 0
          ? no.filhos.map((f) => (
              <Ramo
                key={f.chave}
                no={f}
                nivel={nivel + 1}
                abertos={abertos}
                onAlternar={onAlternar}
              />
            ))
          : no.pecas.map((p) => <LinhaPeca key={p.chave} peca={p} recuo={RECUO[nivel + 1]} />))}
    </>
  );
}

function LinhaPeca({
  peca: p,
  recuo,
  comCategoria,
}: {
  peca: PecaTres;
  recuo: string;
  /** Na busca a peça está fora da árvore: diz onde ela fica. */
  comCategoria?: boolean;
}) {
  const categorias = NIVEIS.map((n) => p[n.chave])
    .filter(Boolean)
    .join(' › ');
  return (
    <tr className="border-t border-border/40 bg-muted/20 text-[13px]">
      <td className={`py-2 pr-3 ${recuo}`}>
        <span className="font-medium tabular-nums">{p.codigo}</span>
        {p.nome && <span className="block text-xs text-muted-foreground">{p.nome}</span>}
        {comCategoria && categorias && (
          <span className="block text-2xs uppercase tracking-wider text-muted-foreground">
            {categorias}
          </span>
        )}
      </td>
      <Numeros n={p} />
    </tr>
  );
}
