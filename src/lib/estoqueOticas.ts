import type { EstoqueOticas, ProdutoOtica, SaldoNaLoja } from '@/hooks/useOticasEstoqueQuery';

/**
 * O que falta em cada ótica, e qual outra loja tem.
 *
 * Com a venda dos últimos 30 dias, falta é saldo menor que ela, a mesma régua da mala.
 * Sem ela (a exportação do SSótica só traz o período escolhido na hora), falta é o produto
 * ZERADO que a loja já vendeu bem: menos preciso, mas não inventa quantidade a repor.
 */

/** Sem venda recente, quanto a loja precisa já ter vendido para o zerado contar. */
const VENDEU_BEM = 10;
/** Abaixo disto a loja que cede ficaria sem. */
const MINIMO_PARA_CEDER = 10;

export interface FaltaNaLoja {
  produto: ProdutoOtica;
  loja: string;
  saldo: number;
  vendeu: number;
  /** A loja com mais sobra deste produto; `null` quando nenhuma tem o bastante. */
  outra: { loja: string; saldo: number } | null;
}

const VAZIO: SaldoNaLoja = { saldo: 0, vendeu: 0, venda: 0 };

export const naLoja = (p: ProdutoOtica, loja: string): SaldoNaLoja => p.lojas[loja] ?? VAZIO;

/** Quanto a loja tem além do que ela mesma precisa. */
const sobra = (s: SaldoNaLoja, comVenda: boolean) => s.saldo - (comVenda ? s.venda : 0);

export function emFalta(s: SaldoNaLoja, comVenda: boolean): boolean {
  return comVenda ? s.venda > 0 && s.saldo < s.venda : s.saldo <= 0 && s.vendeu >= VENDEU_BEM;
}

export function faltasDasOticas(dados: EstoqueOticas): FaltaNaLoja[] {
  const comVenda = dados.periodo_venda !== null;
  // Saldo digitado errado não é falta: o produto está na lista "a conferir" daquela loja.
  const duvidosos = new Set(
    dados.a_conferir.filter((x) => x.motivo === 'saldo').map((x) => `${x.loja}|${x.produto}`)
  );
  const faltas: FaltaNaLoja[] = [];
  for (const produto of dados.produtos) {
    for (const l of dados.lojas) {
      const s = naLoja(produto, l.codigo);
      if (!emFalta(s, comVenda) || duvidosos.has(`${l.nome}|${produto.nome}`)) continue;
      const melhor = dados.lojas
        .filter((o) => o.codigo !== l.codigo)
        .map((o) => ({ loja: o.codigo, saldo: sobra(naLoja(produto, o.codigo), comVenda) }))
        .sort((a, b) => b.saldo - a.saldo)[0];
      faltas.push({
        produto,
        loja: l.codigo,
        saldo: s.saldo,
        vendeu: comVenda ? s.venda : s.vendeu,
        outra: melhor && melhor.saldo >= MINIMO_PARA_CEDER ? melhor : null,
      });
    }
  }
  return faltas.sort((a, b) => b.vendeu - a.vendeu);
}
