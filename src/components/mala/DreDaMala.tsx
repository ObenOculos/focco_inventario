import { Fragment, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { NotaDoMovimento } from '@/hooks/useConsultaErpQuery';
import { categoriaDa, SEM_CATEGORIA, type ComCategorias } from '@/lib/categoriasProduto';
import { normalizarCodigoErp } from '@/lib/codigoErp';
import { ROTULO_FLUXO, type FiltroTipo, type TipoFluxo } from '@/lib/fluxoMala';
import { diaComAno } from '@/lib/notasMala';

/**
 * A conta da mala como uma DRE: uma linha por passo, com o sinal na frente, o total e uma
 * coluna por marca (pedido do Erick, 15/12/2026: "similar a uma DRE, linha por linha").
 *
 *   (=) Tinha em 11/09
 *   (+) Remessa          ▸ abre as notas de remessa
 *   (−) Vendida          ▸ abre as notas de venda
 *   (−) Retorno          ▸ abre as notas de retorno
 *   (=) Deveria ter
 *       Contou em 02/12
 *   (=) Diferença        ▸ abre faltam, sobram e o valor da falta
 *       Bateu
 *
 * É o SINTÉTICO da página; o analítico (peça a peça) fica na outra leitura. Clicar numa nota
 * leva às peças dela; clicar numa marca filtra a página por ela.
 */

const fmt = (n: number) => n.toLocaleString('pt-BR');
const comSinal = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));
const reais = (n: number) =>
  n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const documento = (nota: string) => (nota.startsWith('Ped.') ? nota : `Nota ${nota}`);
const TIPOS: readonly TipoFluxo[] = ['remessa', 'venda', 'retorno'];

/** A linha da conferência, já com a correção digitada. */
export interface LinhaDre extends ComCategorias {
  codigo_auxiliar: string;
  quantidade_a: number;
  quantidade_b: number;
  remessa: number;
  venda: number;
  retorno: number;
  esperado: number;
  valor_unitario: number;
}

/** Os valores de uma linha da DRE: total e por marca. */
type Valores = { total: number; marca: Map<string, number> };
const novo = (): Valores => ({ total: 0, marca: new Map() });
const somar = (v: Valores, marca: string, n: number) => {
  v.total += n;
  v.marca.set(marca, (v.marca.get(marca) ?? 0) + n);
};

interface Documento {
  chave: string;
  tipo: TipoFluxo;
  nota: string;
  loja: number;
  data: string;
  valores: Valores;
}

type Expansivel = TipoFluxo | 'diferenca';

export function DreDaMala({
  linhas,
  itens,
  comMovimento,
  rotuloAnterior,
  rotuloAtual,
  partidaVazia,
  retornoForaDaConta = false,
  tipo,
  marcaAtiva,
  onMarca,
  onDocumento,
}: {
  linhas: readonly LinhaDre[];
  /** Notas e pedidos marcados; o pai já cortou os que não são das linhas filtradas. */
  itens: readonly NotaDoMovimento[];
  comMovimento: boolean;
  rotuloAnterior: string;
  rotuloAtual: string;
  partidaVazia: boolean;
  /** "Notas de retorno: não descontar": a linha fica, zerada e avisando. */
  retornoForaDaConta?: boolean;
  /** Filtro "Movimento" da página: deixa só aquela linha aberta. */
  tipo: FiltroTipo;
  marcaAtiva: string | null;
  onMarca: (marca: string) => void;
  onDocumento: (numero: string) => void;
}) {
  const [abertas, setAbertas] = useState<ReadonlySet<Expansivel>>(new Set());
  const alternar = (e: Expansivel) =>
    setAbertas((atual) => {
      const nova = new Set(atual);
      if (nova.has(e)) nova.delete(e);
      else nova.add(e);
      return nova;
    });
  const aberta = (e: Expansivel) => abertas.has(e) || (e !== 'diferenca' && tipo === e);

  const d = useMemo(() => {
    const v = {
      tinha: novo(),
      remessa: novo(),
      venda: novo(),
      retorno: novo(),
      deveria: novo(),
      contou: novo(),
      diferenca: novo(),
      faltam: novo(),
      sobram: novo(),
      valorFalta: novo(),
      bateu: novo(),
      pecas: novo(),
    };
    const marcaDe = new Map<string, string>();
    for (const l of linhas) {
      const m = categoriaDa(l, 'marca');
      marcaDe.set(normalizarCodigoErp(l.codigo_auxiliar), m);
      const dif = l.quantidade_b - l.esperado;
      somar(v.tinha, m, l.quantidade_a);
      somar(v.remessa, m, l.remessa);
      somar(v.venda, m, l.venda);
      somar(v.retorno, m, l.retorno);
      somar(v.deveria, m, l.esperado);
      somar(v.contou, m, l.quantidade_b);
      somar(v.diferenca, m, dif);
      somar(v.faltam, m, dif < 0 ? -dif : 0);
      somar(v.sobram, m, dif > 0 ? dif : 0);
      somar(v.valorFalta, m, dif < 0 ? -dif * l.valor_unitario : 0);
      somar(v.bateu, m, dif === 0 ? 1 : 0);
      somar(v.pecas, m, 1);
    }
    // A maior marca primeiro; "sem cadastro" sempre no fim.
    const marcas = [...v.deveria.marca.keys()]
      .concat([...v.contou.marca.keys()].filter((m) => !v.deveria.marca.has(m)))
      .sort((a, b) =>
        a === SEM_CATEGORIA
          ? 1
          : b === SEM_CATEGORIA
            ? -1
            : (v.deveria.marca.get(b) ?? 0) - (v.deveria.marca.get(a) ?? 0)
      );

    const docs = new Map<string, Documento>();
    for (const n of itens) {
      const chave = `${n.tipo}|${n.loja}|${n.nota}|${n.data}`;
      const doc = docs.get(chave) ?? {
        chave,
        tipo: n.tipo,
        nota: n.nota,
        loja: n.loja,
        data: n.data,
        valores: novo(),
      };
      somar(doc.valores, marcaDe.get(n.key) ?? SEM_CATEGORIA, n.quantidade);
      docs.set(chave, doc);
    }
    const documentos = [...docs.values()].sort(
      (a, b) =>
        a.data.localeCompare(b.data) || a.nota.localeCompare(b.nota, 'pt-BR', { numeric: true })
    );
    return { v, marcas, documentos };
  }, [linhas, itens]);

  const { v, marcas, documentos } = d;
  const docsDe = (t: TipoFluxo) => documentos.filter((x) => x.tipo === t);
  /** Tipo cujos documentos não somam o que está na conta: a lista de notas não veio inteira. */
  const descasados = comMovimento
    ? TIPOS.filter((t) => docsDe(t).reduce((s, x) => s + x.valores.total, 0) !== v[t].total)
    : [];

  const colunas = marcas.length + 2;
  const ctx: Ctx = { marcas, marcaAtiva, aberta, alternar };
  const documentosDe = (t: TipoFluxo) => {
    const lista = docsDe(t);
    if (lista.length === 0)
      return (
        <TableRow>
          <TableCell />
          <TableCell colSpan={colunas - 1} className="pl-12 text-sm text-muted-foreground">
            Nenhum documento no período.
          </TableCell>
        </TableRow>
      );
    return lista.map((x) => (
      <Sublinha
        ctx={ctx}
        key={x.chave}
        valores={x.valores}
        onClick={() => onDocumento(x.nota)}
        rotulo={
          <span className="tabular-nums">
            <span className="font-medium text-foreground hover:underline">{documento(x.nota)}</span>
            {' · '}
            {diaComAno(x.data)} · Loja {x.loja}
          </span>
        }
      />
    ));
  };

  const pctBateu: Valores = {
    total: v.pecas.total ? Math.round((v.bateu.total / v.pecas.total) * 100) : 0,
    // Só as marcas com peça: nelas 0% é resposta ("nada bateu"), não ausência.
    marca: new Map(
      marcas
        .filter((m) => (v.pecas.marca.get(m) ?? 0) > 0)
        .map((m) => [
          m,
          Math.round(((v.bateu.marca.get(m) ?? 0) / (v.pecas.marca.get(m) ?? 1)) * 100),
        ])
    ),
  };

  return (
    <div className="space-y-3">
      {descasados.length > 0 && (
        <p className="flex items-start gap-2 rounded-xl bg-warning-subtle p-3 text-sm text-warning-strong">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            As notas não fecham com a conta em {descasados.map((t) => ROTULO_FLUXO[t]).join(', ')}.
            A lista de notas pode não ter carregado; a conta vale.
          </span>
        </p>
      )}
      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12" />
              <TableHead>Unidades</TableHead>
              <TableHead className="text-right">Total</TableHead>
              {marcas.map((m) => (
                <TableHead key={m} className="text-right">
                  <button
                    type="button"
                    onClick={() => onMarca(m)}
                    aria-pressed={marcaAtiva === m}
                    className={`hover:text-primary hover:underline ${
                      marcaAtiva === m ? 'font-bold text-primary' : ''
                    }`}
                  >
                    {m}
                  </button>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <Linha
              ctx={ctx}
              sinal="(=)"
              rotulo={partidaVazia ? 'Mala vazia no início' : `Tinha em ${rotuloAnterior}`}
              valores={v.tinha}
            />
            {comMovimento &&
              TIPOS.map((t) => (
                <Fragment key={t}>
                  {t === 'retorno' && retornoForaDaConta ? (
                    <Linha
                      ctx={ctx}
                      sinal=""
                      rotulo="Retorno · fora da conta (escolhido no passo 3)"
                      valores={v.retorno}
                    />
                  ) : (
                    <Linha
                      ctx={ctx}
                      sinal={t === 'remessa' ? '(+)' : '(−)'}
                      rotulo={`${ROTULO_FLUXO[t]} · ${fmt(docsDe(t).length)} ${
                        docsDe(t).length === 1 ? 'documento' : 'documentos'
                      }`}
                      valores={v[t]}
                      expansivel={t}
                    />
                  )}
                  {aberta(t) && !(t === 'retorno' && retornoForaDaConta) && documentosDe(t)}
                </Fragment>
              ))}
            {comMovimento && (
              <Linha ctx={ctx} sinal="(=)" rotulo="Deveria ter" valores={v.deveria} forte />
            )}
            <Linha
              ctx={ctx}
              sinal=""
              rotulo={`Contou em ${rotuloAtual}`}
              valores={v.contou}
              forte={!comMovimento}
            />
            <Linha
              ctx={ctx}
              sinal="(=)"
              rotulo={comMovimento ? 'Diferença (contou − deveria)' : 'Diferença (contou − tinha)'}
              valores={v.diferenca}
              forte
              expansivel="diferenca"
              formato={comSinal}
              tom={tomDif}
            />
            {aberta('diferenca') && (
              <>
                <Sublinha ctx={ctx} rotulo="Faltam" valores={v.faltam} />
                <Sublinha ctx={ctx} rotulo="Sobram" valores={v.sobram} />
                <Sublinha
                  ctx={ctx}
                  rotulo="Valor da falta"
                  valores={v.valorFalta}
                  formato={reais}
                />
              </>
            )}
            <Linha
              ctx={ctx}
              sinal=""
              rotulo={`Bateu · ${fmt(v.bateu.total)} de ${fmt(v.pecas.total)} peças`}
              valores={pctBateu}
              formato={(n) => `${n}%`}
              zeroVale
            />
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        Clique em Remessa, Vendida, Retorno ou Diferença para abrir a linha; numa nota para ver as
        peças dela; no nome da marca para filtrar a página.
      </p>
    </div>
  );
}

interface Ctx {
  marcas: readonly string[];
  marcaAtiva: string | null;
  aberta: (e: Expansivel) => boolean;
  alternar: (e: Expansivel) => void;
}

const CELULA = 'text-right tabular-nums';

const tomDif = (n: number) =>
  n < 0 ? 'text-destructive-strong' : n > 0 ? 'text-warning-strong' : 'text-success-strong';

function Valores({
  ctx,
  valores: x,
  formato = fmt,
  tom,
  zeroVale = false,
}: {
  ctx: Ctx;
  valores: Valores;
  formato?: (n: number) => string;
  tom?: (n: number) => string;
  /** Zero é um valor (0% bateu); "—" só para a marca que não tem o número. */
  zeroVale?: boolean;
}) {
  return (
    <>
      <TableCell className={`${CELULA} ${tom?.(x.total) ?? ''}`}>{formato(x.total)}</TableCell>
      {ctx.marcas.map((m) => {
        const n = x.marca.get(m) ?? 0;
        const vazio = zeroVale ? !x.marca.has(m) : n === 0;
        return (
          <TableCell
            key={m}
            className={`${CELULA} ${vazio ? 'text-muted-foreground/60' : (tom?.(n) ?? '')} ${
              ctx.marcaAtiva === m ? 'bg-primary/5' : ''
            }`}
          >
            {vazio ? '—' : formato(n)}
          </TableCell>
        );
      })}
    </>
  );
}

/** Uma linha da conta, com o sinal na frente; as expansíveis abrem o detalhe embaixo. */
function Linha({
  ctx,
  sinal,
  rotulo,
  valores,
  forte,
  expansivel,
  formato,
  tom,
  zeroVale,
}: {
  ctx: Ctx;
  zeroVale?: boolean;
  sinal: string;
  rotulo: string;
  valores: Valores;
  forte?: boolean;
  expansivel?: Expansivel;
  formato?: (n: number) => string;
  tom?: (n: number) => string;
}) {
  const estaAberta = expansivel ? ctx.aberta(expansivel) : false;
  const Icone = estaAberta ? ChevronDown : ChevronRight;
  return (
    <TableRow className={forte ? 'bg-muted/40 font-semibold hover:bg-muted/40' : undefined}>
      <TableCell className="w-12 text-center font-mono text-sm text-muted-foreground">
        {sinal}
      </TableCell>
      <TableCell className={forte ? 'font-semibold' : undefined}>
        {expansivel ? (
          <button
            type="button"
            aria-expanded={estaAberta}
            onClick={() => ctx.alternar(expansivel)}
            className="flex items-center gap-1.5 text-left hover:text-primary"
          >
            <Icone className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {rotulo}
          </button>
        ) : (
          <span className="pl-5">{rotulo}</span>
        )}
      </TableCell>
      <Valores ctx={ctx} valores={valores} formato={formato} tom={tom} zeroVale={zeroVale} />
    </TableRow>
  );
}

/** O detalhe de uma linha aberta: uma nota, ou faltam/sobram. */
function Sublinha({
  ctx,
  rotulo,
  valores,
  onClick,
  formato,
}: {
  ctx: Ctx;
  rotulo: React.ReactNode;
  valores: Valores;
  onClick?: () => void;
  formato?: (n: number) => string;
}) {
  return (
    <TableRow
      className={`text-sm text-muted-foreground ${onClick ? 'cursor-pointer' : ''}`}
      onClick={onClick}
    >
      <TableCell />
      <TableCell className="pl-12">{rotulo}</TableCell>
      <Valores ctx={ctx} valores={valores} formato={formato} />
    </TableRow>
  );
}
