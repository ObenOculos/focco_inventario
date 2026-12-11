/**
 * As perguntas que a conferência levanta para o representante, já escritas.
 *
 * A conta diz QUANTO não bate; só o representante sabe por quê. Deixar a pergunta pronta é
 * o que faz a diferença virar conversa: sem ela o gestor vê um número e tem de redigir.
 *
 * O texto nunca afirma erro de ninguém. Nota atrasada, venda sem nota e contagem errada
 * dão a mesma diferença, e o sistema não distingue.
 */
import { remessaAConferir, retornoAindaNaMala } from '@/lib/reconciliacao';

export type TipoPergunta = 'contagem' | 'retorno' | 'remessa';

export interface PerguntaMala {
  tipo: TipoPergunta;
  /** A pergunta como vai para o representante. */
  texto: string;
}

interface LinhaConferida {
  codigo_auxiliar: string;
  remessa: number;
  retorno: number;
  esperado: number;
  quantidade_b: number;
}

/** Abaixo disto do previsto, o mais provável é a contagem ter parado no meio. */
const FRACAO_DE_CONTAGEM_PARCIAL = 0.5;
/** Mala pequena varia muito em porcentagem; não vale perguntar por meia dúzia. */
const MINIMO_PREVISTO = 20;

const fmt = (n: number) => n.toLocaleString('pt-BR');
const un = (n: number) => `${fmt(n)} ${n === 1 ? 'unidade' : 'unidades'}`;

export function perguntasDaMala(
  linhas: readonly LinhaConferida[],
  /** Dia da contagem, já no formato da tela ("21/10"). */
  dia: string,
  edicoes: Readonly<Record<string, number>> = {}
): PerguntaMala[] {
  let previsto = 0;
  let contou = 0;
  let enviada = 0;
  let aConferir = 0;
  let devolvida = 0;
  let aindaNaMala = 0;
  for (const l of linhas) {
    const qtd = edicoes[l.codigo_auxiliar] ?? l.quantidade_b;
    previsto += Math.max(0, l.esperado);
    contou += qtd;
    enviada += Math.max(0, l.remessa);
    aConferir += remessaAConferir(l.remessa, l.esperado, qtd);
    devolvida += l.retorno;
    aindaNaMala += retornoAindaNaMala(l.retorno, l.esperado, qtd);
  }

  // Contagem pela metade vem sozinha: com ela, toda remessa pareceria não ter chegado.
  if (previsto >= MINIMO_PREVISTO && contou < previsto * FRACAO_DE_CONTAGEM_PARCIAL) {
    return [
      {
        tipo: 'contagem',
        texto: `Sua contagem de ${dia} tem ${un(contou)}, bem menos que o previsto. Você contou a mala inteira?`,
      },
    ];
  }

  const perguntas: PerguntaMala[] = [];
  if (aindaNaMala > 0) {
    perguntas.push({
      tipo: 'retorno',
      texto: `Há nota de retorno de ${un(devolvida)} para o depósito, mas ${fmt(aindaNaMala)} ainda ${
        aindaNaMala === 1 ? 'estava' : 'estavam'
      } na sua contagem de ${dia}. Elas voltaram mesmo?`,
    });
  }
  if (aConferir > 0) {
    perguntas.push({
      tipo: 'remessa',
      texto: `Das ${un(enviada)} enviadas a você, ${fmt(aConferir)} não ${
        aConferir === 1 ? 'bateu' : 'bateram'
      } com a sua contagem de ${dia}. Elas chegaram?`,
    });
  }
  return perguntas;
}
