import type { GrauPower, LinhaLente } from '@/hooks/usePowerEstoqueQuery';

/**
 * Regras de leitura das lentes da Power. A conta (alvo, reposição) é do gateway
 * (`erp-gateway/power.py`); aqui só se dá nome e forma ao que veio de lá.
 */

/**
 * falta    vendeu em 30 dias e não tem saldo (zero ou negativo)
 * acabando vendeu e tem menos que o alvo
 * ok       vendeu e tem o alvo
 * negativo não vendeu em 30 dias, mas o saldo está abaixo de zero
 * parado   tem saldo e não vendeu em 30 dias
 * vazio    sem saldo; vendeu no ano, mas não nos últimos 30 dias
 */
export type SituacaoGrau = 'falta' | 'acabando' | 'ok' | 'negativo' | 'parado' | 'vazio';

export function situacaoDoGrau([, , , , saldo, vendeu30, , alvo]: GrauPower): SituacaoGrau {
  if (vendeu30 > 0) return saldo <= 0 ? 'falta' : saldo < alvo ? 'acabando' : 'ok';
  return saldo < 0 ? 'negativo' : saldo > 0 ? 'parado' : 'vazio';
}

export const reporDoGrau = ([, , , , saldo, , , alvo]: GrauPower) =>
  Math.max(alvo - Math.max(saldo, 0), 0);

/** Dioptria como se escreve na receita: +2,75 · −0,50 · 0,00. */
export function dioptria(n: number, comSinal = true): string {
  const modulo = Math.abs(n).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (n === 0 || !comSinal) return modulo;
  return `${n > 0 ? '+' : '−'}${modulo}`;
}

/** Na visão simples o grau é esférico × cilíndrico; nas outras, base × adição. */
export const ehEsferico = (l: LinhaLente) => l.grupo === 'Visão simples' && !l.bloco;

export function nomeDoGrau(l: LinhaLente, [, a, b, olho]: GrauPower): string {
  if (l.bloco) return `Base ${dioptria(a, false)}`;
  if (ehEsferico(l)) return `Esf ${dioptria(a)} · Cil ${dioptria(b ?? 0)}`;
  const lado = olho === 'D' ? ' · direito' : olho === 'E' ? ' · esquerdo' : '';
  return `Base ${dioptria(a, false)} · Ad ${dioptria(b ?? 0)}${lado}`;
}

export interface Grade {
  /** Vazio quando a lente não separa olho. */
  titulo: string;
  linhas: number[];
  colunas: number[];
  celula: Map<string, GrauPower>;
}

export const chaveDaCelula = (a: number, b: number) => `${a}|${b}`;

/**
 * Uma grade por olho (ou uma só). Entram apenas as linhas e colunas com algum grau vivo:
 * o catálogo tem até 2 mil graus por lente, e a maioria nunca teve saldo nem venda.
 */
export function montarGrades(l: LinhaLente): Grade[] {
  const porOlho = new Map<string, GrauPower[]>();
  for (const g of l.graus) {
    const titulo = g[3] === 'D' ? 'Olho direito' : g[3] === 'E' ? 'Olho esquerdo' : '';
    porOlho.set(titulo, [...(porOlho.get(titulo) ?? []), g]);
  }
  return [...porOlho.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([titulo, graus]) => ({
      titulo,
      // Esférico do mais positivo ao mais negativo; base e adição crescendo. O cilíndrico
      // é sempre negativo no Microbit e anda do zero para longe dele.
      linhas: [...new Set(graus.map((g) => g[1]))].sort((x, y) => (ehEsferico(l) ? y - x : x - y)),
      colunas: [...new Set(graus.map((g) => g[2] ?? 0))].sort((x, y) =>
        ehEsferico(l) ? y - x : x - y
      ),
      celula: new Map(graus.map((g) => [chaveDaCelula(g[1], g[2] ?? 0), g])),
    }));
}

/** "Policarbonato 1.59 · Foto + Antirreflexo", com o que o Microbit informa. */
export const detalheDaLinha = (l: LinhaLente) =>
  [l.grupo + (l.bloco ? ' (bloco)' : ''), l.material, l.tratamento].filter(Boolean).join(' · ');
