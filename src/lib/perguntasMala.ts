/**
 * As perguntas que a conferência levanta para o representante, já escritas.
 *
 * A conta diz QUANTO não bate; só o representante sabe por quê. Deixar a pergunta pronta é
 * o que faz a diferença virar conversa: sem ela o gestor vê um número e tem de redigir.
 *
 * O texto nunca afirma erro de ninguém. Nota atrasada, venda sem nota e contagem errada
 * dão a mesma diferença, e o sistema não distingue.
 *
 * PARA PERGUNTAR SOBRE UM PROBLEMA NOVO, acrescente uma regra em `REGRAS` (e, se faltar
 * número, um campo em `ContaDaMala`). Nada mais muda: a Visão geral, a página da mala e o
 * WhatsApp mostram o que sair daqui, para qualquer representante.
 */
import { normalizarCodigoErp } from '@/lib/codigoErp';
import { remessaAConferir, retornoAindaNaMala } from '@/lib/reconciliacao';

export type TipoPergunta = 'contagem' | 'retorno' | 'remessa' | 'falta';

export interface PerguntaMala {
  tipo: TipoPergunta;
  /** A pergunta como vai para o representante. */
  texto: string;
  /**
   * Feita sem as notas emitidas depois da contagem, que podem diminuí-la ou derrubá-la.
   * Quem chama busca essas notas e refaz; até lá, NÃO mostra.
   */
  provisoria: boolean;
}

interface LinhaConferida {
  codigo_auxiliar: string;
  remessa: number;
  retorno: number;
  esperado: number;
  quantidade_b: number;
}

/** O que saiu da mala em nota depois da contagem, por produto (chave do ERP). */
export type NotasDepois = ReadonlyMap<string, { venda: number; retorno?: number }>;

/** Abaixo disto do previsto, o mais provável é a contagem ter parado no meio. */
const FRACAO_DE_CONTAGEM_PARCIAL = 0.5;
/** Mala pequena varia muito em porcentagem; não vale perguntar por meia dúzia. */
const MINIMO_PREVISTO = 20;
/** Falta sem explicação só vira pergunta quando é muita, em unidades E em proporção. */
const MINIMO_FALTA = 20;
const FRACAO_DE_FALTA = 0.1;

const fmt = (n: number) => n.toLocaleString('pt-BR');
const un = (n: number) => `${fmt(n)} ${n === 1 ? 'unidade' : 'unidades'}`;

/** Tudo que as regras podem consultar, em unidades. */
interface ContaDaMala {
  /** Dia da contagem, já no formato da tela ("21/10"). */
  dia: string;
  previsto: number;
  contou: number;
  enviada: number;
  /** Da remessa, quanto a contagem não confirma. */
  aConferir: number;
  devolvida: number;
  /** Do retorno em nota, quanto a contagem ainda tem. */
  aindaNaMala: number;
  /** Falta que não vem de remessa nem tem nota de saída, nem depois da contagem. */
  semExplicacao: number;
}

interface Regra {
  tipo: TipoPergunta;
  /** `null` = não há o que perguntar. */
  pergunta: (c: ContaDaMala) => string | null;
  /** Disparou, é a única: com ela, os números das seguintes não querem dizer nada. */
  sozinha?: boolean;
  /** Vale também para representante inativo. */
  inativo?: boolean;
  /** Só é confiável com as notas emitidas depois da contagem. */
  usaNotasDepois?: boolean;
}

/** Na ordem em que aparecem na mensagem. */
const REGRAS: readonly Regra[] = [
  {
    // Contagem pela metade vem sozinha: com ela, toda remessa pareceria não ter chegado.
    tipo: 'contagem',
    sozinha: true,
    pergunta: (c) =>
      c.previsto >= MINIMO_PREVISTO && c.contou < c.previsto * FRACAO_DE_CONTAGEM_PARCIAL
        ? `Sua contagem de ${c.dia} tem ${un(c.contou)}, bem menos que o previsto. Você contou a mala inteira?`
        : null,
  },
  {
    // Cobrar contagem ou remessa de quem já saiu não leva a nada, mas peça dada como
    // devolvida que segue com ele é mercadoria a buscar.
    tipo: 'retorno',
    inativo: true,
    pergunta: (c) =>
      c.aindaNaMala > 0
        ? `Há nota de retorno de ${un(c.devolvida)} para o depósito, mas ${fmt(c.aindaNaMala)} ainda ${
            c.aindaNaMala === 1 ? 'estava' : 'estavam'
          } na sua contagem de ${c.dia}. Elas voltaram mesmo?`
        : null,
  },
  {
    tipo: 'remessa',
    pergunta: (c) =>
      c.aConferir > 0
        ? `Das ${un(c.enviada)} enviadas a você, ${fmt(c.aConferir)} não ${
            c.aConferir === 1 ? 'bateu' : 'bateram'
          } com a sua contagem de ${c.dia}. Elas chegaram?`
        : null,
  },
  {
    tipo: 'falta',
    usaNotasDepois: true,
    pergunta: (c) =>
      c.semExplicacao >= MINIMO_FALTA && c.semExplicacao >= c.previsto * FRACAO_DE_FALTA
        ? `Na sua contagem de ${c.dia} faltam ${c.aConferir > 0 ? 'outras ' : ''}${un(
            c.semExplicacao
          )} sem nota de venda nem de retorno. Elas foram vendidas ou devolvidas?`
        : null,
  },
];

function contaDaMala(
  linhas: readonly LinhaConferida[],
  dia: string,
  edicoes: Readonly<Record<string, number>>,
  notasDepois: NotasDepois | undefined
): ContaDaMala {
  const c = { previsto: 0, contou: 0, enviada: 0, aConferir: 0, devolvida: 0, aindaNaMala: 0 };
  let saldo = 0;
  let comNotaDepois = 0;
  for (const l of linhas) {
    const qtd = edicoes[l.codigo_auxiliar] ?? l.quantidade_b;
    const daRemessa = remessaAConferir(l.remessa, l.esperado, qtd);
    c.previsto += Math.max(0, l.esperado);
    c.contou += qtd;
    c.enviada += Math.max(0, l.remessa);
    c.aConferir += daRemessa;
    c.devolvida += l.retorno;
    c.aindaNaMala += retornoAindaNaMala(l.retorno, l.esperado, qtd);

    saldo += l.esperado - qtd;
    const nota = notasDepois?.get(normalizarCodigoErp(l.codigo_auxiliar));
    // Só até a falta do próprio produto: venda nova de peça que foi contada não explica nada.
    if (nota)
      comNotaDepois += Math.min(
        Math.max(0, l.esperado - qtd - daRemessa),
        Math.max(0, nota.venda + (nota.retorno ?? 0))
      );
  }
  // Pelo SALDO da mala, o mesmo da "Diferença" na tela: trocar uma cor por outra na contagem
  // é falta de uma e sobra da outra, e não peça sumida. O que tem nota de retorno e ainda
  // foi contado é sobra já perguntada; sem devolvê-la, esconderia a falta do mesmo tamanho.
  const semExplicacao = Math.max(0, saldo - c.aConferir + c.aindaNaMala - comNotaDepois);
  return { ...c, dia, semExplicacao };
}

export function perguntasDaMala(
  linhas: readonly LinhaConferida[],
  /** Dia da contagem, já no formato da tela ("21/10"). */
  dia: string,
  {
    edicoes = {},
    ativo = true,
    notasDepois,
  }: {
    edicoes?: Readonly<Record<string, number>>;
    ativo?: boolean;
    /** Sem elas, as perguntas que dependem disso saem como `provisoria`. */
    notasDepois?: NotasDepois;
  } = {}
): PerguntaMala[] {
  const conta = contaDaMala(linhas, dia, edicoes, notasDepois);
  const perguntas: PerguntaMala[] = [];
  for (const regra of REGRAS) {
    const texto = regra.pergunta(conta);
    if (texto === null) continue;
    if (ativo || regra.inativo)
      perguntas.push({ tipo: regra.tipo, texto, provisoria: !!regra.usaNotasDepois && !notasDepois });
    if (regra.sozinha) break;
  }
  return perguntas;
}
