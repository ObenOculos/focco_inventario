import type { NotaDoMovimento } from '@/hooks/useConsultaErpQuery';

export const ROTULO_TIPO: Record<NotaDoMovimento['tipo'], string> = {
  remessa: 'Remessa',
  venda: 'Venda',
  retorno: 'Retorno',
  bonificacao: 'Bonificação',
};
/** A ordem da conta: + remessa, − venda, − retorno, − bonificação. */
const ORDEM: readonly NotaDoMovimento['tipo'][] = ['remessa', 'venda', 'retorno', 'bonificacao'];

export const diaDaNota = (iso: string) => iso.slice(5, 10).split('-').reverse().join('/');

/** `Remessa 16249, 16250 · Retorno 1132`, na ordem da conta. Vazio sem nota nenhuma. */
export function textoDasNotas(notas: readonly NotaDoMovimento[]): string {
  return ORDEM
    .map((tipo) => {
      const numeros = [...new Set(notas.filter((n) => n.tipo === tipo).map((n) => n.nota))];
      return numeros.length ? `${ROTULO_TIPO[tipo]} ${numeros.join(', ')}` : '';
    })
    .filter(Boolean)
    .join(' · ');
}

/**
 * `NF 638 +5 (remessa) · NF 16198 −1 (venda Fabrizio)`: a conta da peça, nota a nota, na
 * ordem em que aconteceu. É a versão da planilha, lida longe da tela, sem a janela da peça
 * para abrir; a tela segue com o `textoDasNotas`, mais curto.
 */
export function contaDasNotas(notas: readonly NotaDoMovimento[]): string {
  return juntarPorNota(notas)
    .reverse()
    .map((n) => {
      const documento = n.nota.startsWith('Ped.') ? n.nota : `NF ${n.nota}`;
      const quem = n.deOutro ? ` ${n.deOutro}` : '';
      const sinal = n.tipo === 'remessa' ? '+' : '−';
      return `${documento} ${sinal}${n.quantidade} (${ROTULO_TIPO[n.tipo].toLowerCase()}${quem})`;
    })
    .join(' · ');
}

/** Uma linha por nota, somando as peças; a mais recente primeiro. */
export function juntarPorNota(itens: readonly NotaDoMovimento[]): NotaDoMovimento[] {
  const por = new Map<string, NotaDoMovimento>();
  for (const n of itens) {
    const chave = `${n.tipo}|${n.loja}|${n.nota}|${n.data}`;
    const atual = por.get(chave);
    por.set(chave, { ...n, key: chave, quantidade: (atual?.quantidade ?? 0) + n.quantidade });
  }
  return [...por.values()].sort(
    (a, b) => b.data.localeCompare(a.data) || b.nota.localeCompare(a.nota, 'pt-BR', { numeric: true })
  );
}

/**
 * `24/01/22`: com o ano, para listas que podem cruzar anos ("desde o início" vai a 2021).
 * O `diaDaNota` sem ano fica para o que é sempre de um período curto.
 */
export const diaComAno = (iso: string) => {
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a.slice(2)}`;
};
