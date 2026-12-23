/**
 * Bipagem por lote: a cada 30 unidades a captura para e o vendedor confere o que bipou
 * (pedido de 23/12/2026). Achar o erro em 30 óculos que ainda estão na mesa leva um minuto;
 * achá-lo no fim, em 900, é recontar a mala.
 */
export const UNIDADES_POR_LOTE = 30;

export interface ItemLote {
  codigo: string;
  /** Pode ficar negativa enquanto se digita no campo; quem mostra usa `quantidadeNoLote`. */
  quantidade: number;
}

export interface Lote {
  /** O bipado mais recente primeiro. */
  itens: ItemLote[];
  /** Lote cheio, esperando o "confere". Mora aqui para a pausa sobreviver a recarregar a tela. */
  pausado: boolean;
}

export const LOTE_VAZIO: Lote = { itens: [], pausado: false };

export const quantidadeNoLote = (i: ItemLote) => Math.max(0, i.quantidade);

export const totalDoLote = (lote: Lote) =>
  lote.itens.reduce((soma, i) => soma + quantidadeNoLote(i), 0);

/** Um bipe aceito. Só o bipe fecha o lote: abrir a pausa com alguém digitando a cortaria. */
export function biparNoLote(lote: Lote, codigo: string): Lote {
  const atual = lote.itens.find((i) => i.codigo === codigo);
  const itens = [
    { codigo, quantidade: (atual ? quantidadeNoLote(atual) : 0) + 1 },
    ...lote.itens.filter((i) => i.codigo !== codigo),
  ];
  const novo = { itens, pausado: lote.pausado };
  if (lote.pausado || totalDoLote(novo) < UNIDADES_POR_LOTE) return novo;
  return { itens: itens.filter((i) => quantidadeNoLote(i) > 0), pausado: true };
}

/**
 * Quantidade mudada no `+`/`−` ou digitada. Só mexe em peça que já está no lote: corrigir
 * uma peça de um lote anterior não a traz de volta para a mesa.
 */
export function ajustarNoLote(lote: Lote, codigo: string, delta: number): Lote {
  if (delta === 0 || !lote.itens.some((i) => i.codigo === codigo)) return lote;
  return {
    ...lote,
    itens: lote.itens.map((i) =>
      i.codigo === codigo ? { ...i, quantidade: i.quantidade + delta } : i
    ),
  };
}

export function tirarDoLote(lote: Lote, codigo: string): Lote {
  return { ...lote, itens: lote.itens.filter((i) => i.codigo !== codigo) };
}
