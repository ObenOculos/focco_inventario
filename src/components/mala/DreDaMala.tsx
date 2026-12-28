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
import { NOME_CICLONE, ROTULO_FLUXO, type FiltroTipo, type TipoFluxo } from '@/lib/fluxoMala';
import { diaComAno } from '@/lib/notasMala';
import { Button } from '@/components/ui/button';
import { Segmentado } from '@/components/comparativo/Segmentado';

/**
 * Leitura da conta: unidades (a quantidade) ou peças (quantos produtos distintos a linha
 * toca). Pedido do Erick, 15/12/2026 — as duas juntas na tabela confundiam; um seletor
 * deixa uma de cada vez, sempre com o sufixo ("2.000 und", "145 pçs") para não haver
 * dúvida de qual se está lendo.
 */
type Leitura = 'und' | 'pcs';

/**
 * A conta da mala como uma DRE: uma linha por passo, com o sinal na frente, o total e uma
 * coluna por marca (pedido do Erick, 15/12/2026: "similar a uma DRE, linha por linha").
 *
 *   (=) Tinha em 11/09
 *   (+) Remessa          ▸ abre as notas de remessa
 *   (−) Venda mala       ▸ abre as notas de venda
 *   (−) Retorno          ▸ abre as notas de retorno
 *   (−) Bonificação      ▸ só com "Descontar bonificações" marcado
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
const TIPOS_SEMPRE: readonly TipoFluxo[] = ['remessa', 'venda', 'retorno'];
const TIPOS_COM_BONIFICACAO: readonly TipoFluxo[] = [...TIPOS_SEMPRE, 'bonificacao'];

/** A linha da conferência, já com a correção digitada. */
export interface LinhaDre extends ComCategorias {
  codigo_auxiliar: string;
  quantidade_a: number;
  quantidade_b: number;
  remessa: number;
  venda: number;
  retorno: number;
  bonificacao: number;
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

/** Um documento da conta: a nota (ou o pedido sem nota) e o que ele mexeu, por marca. */
export interface Documento {
  chave: string;
  tipo: TipoFluxo;
  nota: string;
  loja: number;
  data: string;
  pedido: number | null;
  cliente: string | null;
  /** Uma linha da nota, para o cabeçalho do espelho (operação, CFOP, vendedor…). */
  cabecalho: NotaDoMovimento;
  valores: Valores;
  /** Quantos itens distintos a nota tem, por marca: a leitura "Peças" da conta. */
  pecas: Valores;
}

type Expansivel = TipoFluxo | 'diferenca';

export function DreDaMala({
  linhas,
  itens,
  situacaoNotas,
  onBuscarNotas,
  comMovimento,
  rotuloAtual,
  rotuloPartida,
  retornoForaDaConta = false,
  comBonificacao = false,
  tipo,
  marcasAtivas,
  onMarca,
  onDocumento,
}: {
  linhas: readonly LinhaDre[];
  /** Notas e pedidos marcados; o pai já cortou os que não são das linhas filtradas. */
  itens: readonly NotaDoMovimento[];
  /** A lista de notas vem à parte da conta: pode ainda estar vindo, ou ter falhado. */
  situacaoNotas: 'buscando' | 'falhou' | 'pronta';
  onBuscarNotas: () => void;
  comMovimento: boolean;
  /** A 1ª linha da conta: "Tinha em 11/09", "Mala vazia no início"… */
  rotuloPartida: string;
  rotuloAtual: string;
  /** "Notas de retorno: não descontar": a linha fica, zerada e avisando. */
  retornoForaDaConta?: boolean;
  /** "Descontar bonificações" marcado: a linha própria aparece. */
  comBonificacao?: boolean;
  /** Filtro "Movimento" da página: deixa só aquela linha aberta. */
  tipo: FiltroTipo;
  marcasAtivas: readonly string[];
  onMarca: (marca: string) => void;
  /** Clique numa nota: a página abre a nota com as peças dela. */
  onDocumento: (doc: Documento) => void;
}) {
  const tipos = comBonificacao ? TIPOS_COM_BONIFICACAO : TIPOS_SEMPRE;
  const [abertas, setAbertas] = useState<ReadonlySet<Expansivel>>(new Set());
  const [leitura, setLeitura] = useState<Leitura>('und');
  const alternar = (e: Expansivel) =>
    setAbertas((atual) => {
      const nova = new Set(atual);
      if (nova.has(e)) nova.delete(e);
      else nova.add(e);
      return nova;
    });
  const aberta = (e: Expansivel) => abertas.has(e) || (e !== 'diferenca' && tipo === e);

  const d = useMemo(() => {
    const zerado = () => ({
      tinha: novo(),
      remessa: novo(),
      venda: novo(),
      retorno: novo(),
      bonificacao: novo(),
      deveria: novo(),
      contou: novo(),
      diferenca: novo(),
      faltam: novo(),
      sobram: novo(),
      valorFalta: novo(),
      bateu: novo(),
      pecas: novo(),
    });
    const v = zerado();
    // Em peças, cada linha conta 1 onde o número dela não é zero. A soma da conta
    // (tinha + remessa − venda) só fecha em unidades; em peças cada linha responde
    // "quantos produtos mexeram aqui".
    const p = zerado();
    const um = (n: number) => (n !== 0 ? 1 : 0);
    const marcaDe = new Map<string, string>();
    for (const l of linhas) {
      const m = categoriaDa(l, 'marca');
      marcaDe.set(normalizarCodigoErp(l.codigo_auxiliar), m);
      const dif = l.quantidade_b - l.esperado;
      somar(v.tinha, m, l.quantidade_a);
      somar(v.remessa, m, l.remessa);
      somar(v.venda, m, l.venda);
      somar(v.retorno, m, l.retorno);
      somar(v.bonificacao, m, l.bonificacao);
      somar(v.deveria, m, l.esperado);
      somar(v.contou, m, l.quantidade_b);
      somar(v.diferenca, m, dif);
      somar(v.faltam, m, dif < 0 ? -dif : 0);
      somar(v.sobram, m, dif > 0 ? dif : 0);
      somar(v.valorFalta, m, dif < 0 ? -dif * l.valor_unitario : 0);
      somar(v.bateu, m, dif === 0 ? 1 : 0);
      somar(v.pecas, m, 1);
      somar(p.tinha, m, um(l.quantidade_a));
      somar(p.remessa, m, um(l.remessa));
      somar(p.venda, m, um(l.venda));
      somar(p.retorno, m, um(l.retorno));
      somar(p.bonificacao, m, um(l.bonificacao));
      somar(p.deveria, m, um(l.esperado));
      somar(p.contou, m, um(l.quantidade_b));
      // Em peças não há sinal que some: a diferença é quantas peças divergem.
      somar(p.diferenca, m, um(dif));
      somar(p.faltam, m, dif < 0 ? 1 : 0);
      somar(p.sobram, m, dif > 0 ? 1 : 0);
    }
    p.valorFalta = v.valorFalta;
    p.bateu = v.bateu;
    p.pecas = v.pecas;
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
        pedido: n.pedido ?? null,
        cliente: n.cliente ?? null,
        cabecalho: n,
        valores: novo(),
        pecas: novo(),
      };
      const marcaN = marcaDe.get(n.key) ?? SEM_CATEGORIA;
      somar(doc.valores, marcaN, n.quantidade);
      somar(doc.pecas, marcaN, 1);
      docs.set(chave, doc);
    }
    const documentos = [...docs.values()].sort(
      (a, b) =>
        a.data.localeCompare(b.data) || a.nota.localeCompare(b.nota, 'pt-BR', { numeric: true })
    );
    return { v, p, marcas, documentos };
  }, [linhas, itens]);

  const { marcas, documentos } = d;
  const emPecas = leitura === 'pcs';
  const v = emPecas ? d.p : d.v;
  /** "2.000 und" / "145 pçs": o número nunca aparece sem dizer o que conta. */
  const qtd = (n: number) => `${fmt(n)} ${emPecas ? 'pçs' : 'und'}`;
  const qtdSinal = (n: number) => (emPecas ? qtd(n) : `${n > 0 ? '+' : ''}${qtd(n)}`);
  const docsDe = (t: TipoFluxo) => documentos.filter((x) => x.tipo === t);
  /** Tipo cujos documentos não somam o que está na conta: a lista de notas não veio inteira. */
  const descasados =
    comMovimento && situacaoNotas !== 'buscando'
      ? tipos.filter((t) => docsDe(t).reduce((s, x) => s + x.valores.total, 0) !== d.v[t].total)
      : [];

  const colunas = marcas.length + 2;
  const ctx: Ctx = { marcas, marcasAtivas, aberta, alternar, qtd, semSinal: emPecas };
  const documentosDe = (t: TipoFluxo) => {
    const lista = docsDe(t);
    if (lista.length === 0)
      return (
        <TableRow>
          <TableCell />
          <TableCell colSpan={colunas - 1} className="pl-12 text-sm text-muted-foreground">
            {situacaoNotas === 'buscando' ? 'Buscando as notas…' : 'Nenhum documento no período.'}
          </TableCell>
        </TableRow>
      );
    return lista.map((x) => (
      <Sublinha
        ctx={ctx}
        key={x.chave}
        valores={emPecas ? x.pecas : x.valores}
        rotulo={
          // Nota, pedido e cliente: é por esses três que o gestor acha o documento no
          // Ciclone (pedido do Erick, 15/12/2026). Pedido sem nota já É o pedido.
          <button
            type="button"
            onClick={() => onDocumento(x)}
            className="flex flex-wrap items-baseline gap-x-1.5 text-left tabular-nums hover:text-primary"
            aria-label={`Abrir ${documento(x.nota)}`}
          >
            <span className="font-medium text-foreground underline-offset-2 hover:underline">
              {documento(x.nota)}
            </span>
            {x.pedido !== null && !x.nota.startsWith('Ped.') && <span>· Ped. {x.pedido}</span>}
            {x.cliente && (
              <span className="max-w-[18rem] truncate text-foreground/80">· {x.cliente}</span>
            )}
            <span>
              · {diaComAno(x.data)} · Loja {x.loja}
            </span>
          </button>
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
      <div className="flex justify-end">
        <Segmentado<Leitura>
          nome="Ler a conta em"
          valor={leitura}
          onValor={setLeitura}
          tamanho="sm"
          opcoes={[
            { valor: 'und', rotulo: 'Unidades' },
            { valor: 'pcs', rotulo: 'Peças' },
          ]}
        />
      </div>
      {descasados.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-warning-subtle p-3 text-sm text-warning-strong">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            {situacaoNotas === 'falhou'
              ? 'A lista de notas não carregou.'
              : `A lista de notas não fecha com a conta: ${descasados
                  .map((t) => {
                    const notas = docsDe(t).reduce((s, x) => s + x.valores.total, 0);
                    return `${ROTULO_FLUXO[t]}, ${fmt(d.v[t].total)} na conta e ${fmt(notas)} nas notas`;
                  })
                  .join('; ')}.`}
          </span>
          <Button variant="outline" onClick={onBuscarNotas}>
            Buscar de novo
          </Button>
        </div>
      )}
      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12" />
              <TableHead>{emPecas ? 'Peças' : 'Unidades'}</TableHead>
              <TableHead className="text-right">Total</TableHead>
              {marcas.map((m) => (
                <TableHead key={m} className="text-right">
                  <button
                    type="button"
                    onClick={() => onMarca(m)}
                    aria-pressed={marcasAtivas.includes(m)}
                    className={`hover:text-primary hover:underline ${
                      marcasAtivas.includes(m) ? 'font-bold text-primary' : ''
                    }`}
                  >
                    {m}
                  </button>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <Linha ctx={ctx} sinal="(=)" rotulo={rotuloPartida} valores={v.tinha} />
            {comMovimento &&
              tipos.map((t) => (
                <Fragment key={t}>
                  {t === 'retorno' && retornoForaDaConta ? (
                    <Linha
                      ctx={ctx}
                      sinal=""
                      rotulo={`${ROTULO_FLUXO.retorno} · fora da conta (em "Mudar a conta")`}
                      titulo={NOME_CICLONE.retorno}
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
                      titulo={NOME_CICLONE[t]}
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
              rotulo={
                emPecas
                  ? 'Diferença · peças que não bateram'
                  : comMovimento
                    ? 'Diferença (contou − deveria)'
                    : 'Diferença (contou − tinha)'
              }
              valores={v.diferenca}
              forte
              expansivel="diferenca"
              formato={qtdSinal}
              tom={
                emPecas
                  ? (n) => (n > 0 ? 'text-destructive-strong' : 'text-success-strong')
                  : tomDif
              }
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
        Clique em {ROTULO_FLUXO.remessa}, {ROTULO_FLUXO.venda}, {ROTULO_FLUXO.retorno} ou Diferença
        para abrir a linha; numa nota para ver as peças dela; no nome da marca para filtrar a
        página.
      </p>
    </div>
  );
}

interface Ctx {
  /** Formato padrão das quantidades: com o sufixo da leitura escolhida. */
  qtd: (n: number) => string;
  /** Em peças a conta não fecha por soma (a mesma peça vem na remessa e na venda): sem (+)(−). */
  semSinal: boolean;
  marcas: readonly string[];
  marcasAtivas: readonly string[];
  aberta: (e: Expansivel) => boolean;
  alternar: (e: Expansivel) => void;
}

const CELULA = 'text-right tabular-nums';

const tomDif = (n: number) =>
  n < 0 ? 'text-destructive-strong' : n > 0 ? 'text-warning-strong' : 'text-success-strong';

function Valores({
  ctx,
  valores: x,
  formato,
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
  const f = formato ?? ctx.qtd;
  return (
    <>
      <TableCell className={`${CELULA} ${tom?.(x.total) ?? ''}`}>{f(x.total)}</TableCell>
      {ctx.marcas.map((m) => {
        const n = x.marca.get(m) ?? 0;
        const vazio = zeroVale ? !x.marca.has(m) : n === 0;
        return (
          <TableCell
            key={m}
            className={`${CELULA} ${vazio ? 'text-muted-foreground/60' : (tom?.(n) ?? '')} ${
              ctx.marcasAtivas.includes(m) ? 'bg-primary/5' : ''
            }`}
          >
            {vazio ? '—' : f(n)}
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
  titulo,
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
  /** Dica ao passar o mouse: o nome por extenso no Ciclone. */
  titulo?: string;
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
        {ctx.semSinal ? '' : sinal}
      </TableCell>
      <TableCell className={forte ? 'font-semibold' : undefined}>
        {expansivel ? (
          <button
            type="button"
            aria-expanded={estaAberta}
            onClick={() => ctx.alternar(expansivel)}
            className="flex items-center gap-1.5 text-left hover:text-primary"
            title={titulo}
          >
            <Icone className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {rotulo}
          </button>
        ) : (
          <span className="pl-5" title={titulo}>
            {rotulo}
          </span>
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
