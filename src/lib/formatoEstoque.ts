/** Número e dinheiro como o "Estoque do grupo" escreve — iguais entre as empresas. */

export const fmt = (n: number) => n.toLocaleString('pt-BR');

export const fmtReais = (n: number) =>
  n >= 1_000_000
    ? `R$ ${(n / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`
    : `R$ ${(n / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`;
