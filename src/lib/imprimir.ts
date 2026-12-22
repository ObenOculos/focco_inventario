/**
 * Relatório para imprimir ou salvar em PDF numa janela própria, sem o menu e os filtros do
 * app. Serve ao que vai para fora (o vendedor recebe o PDF pelo WhatsApp): a promoção da
 * mala e o extrato da mala.
 *
 * Janela própria em vez de CSS de impressão na página: a página tem tabelas roláveis, cartões
 * e menus que precisariam de regra `print:` um a um, e uma regra esquecida vaza custo e margem
 * — que é justamente o que o relatório do vendedor NÃO pode mostrar.
 */

export interface SecaoRelatorio {
  titulo?: string;
  /** Texto curto acima da tabela. */
  nota?: string;
  colunas: string[];
  /** Índices das colunas numéricas (alinhadas à direita). */
  numericas?: number[];
  linhas: (string | number)[][];
  /** Linha de total, em negrito. */
  total?: (string | number)[];
}

const esc = (v: unknown) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string
  );

const celula = (v: string | number) => (typeof v === 'number' ? v.toLocaleString('pt-BR') : v);

export function imprimirRelatorio(dados: {
  titulo: string;
  subtitulo?: string;
  /** Linhas pequenas de rodapé (data da posição, de onde vem o dado). */
  rodape?: string[];
  secoes: SecaoRelatorio[];
}): boolean {
  const janela = window.open('', '_blank', 'width=900,height=700');
  if (!janela) return false;
  const tabela = (s: SecaoRelatorio) => {
    const num = new Set(s.numericas ?? []);
    const td = (v: string | number, i: number, tag = 'td') =>
      `<${tag}${num.has(i) ? ' class="n"' : ''}>${esc(celula(v))}</${tag}>`;
    return `
      ${s.titulo ? `<h2>${esc(s.titulo)}</h2>` : ''}
      ${s.nota ? `<p class="nota">${esc(s.nota)}</p>` : ''}
      <table>
        <thead><tr>${s.colunas.map((c, i) => td(c, i, 'th')).join('')}</tr></thead>
        <tbody>${s.linhas.map((l) => `<tr>${l.map((v, i) => td(v, i)).join('')}</tr>`).join('')}</tbody>
        ${s.total ? `<tfoot><tr>${s.total.map((v, i) => td(v, i)).join('')}</tr></tfoot>` : ''}
      </table>`;
  };
  janela.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<title>${esc(dados.titulo)}</title>
<style>
  body { font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; color: #1f2933; margin: 32px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 15px; margin: 24px 0 6px; }
  .sub { color: #52606d; margin: 0 0 16px; font-size: 13px; }
  .nota { color: #52606d; font-size: 12px; margin: 0 0 6px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { border-bottom: 1px solid #d9dee3; padding: 6px 8px; text-align: left; }
  th { background: #f1f3f5; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
  .n { text-align: right; font-variant-numeric: tabular-nums; }
  tfoot td { font-weight: 700; border-top: 2px solid #9aa5b1; }
  footer { margin-top: 24px; color: #7b8794; font-size: 11px; }
  @media print { body { margin: 12mm; } button { display: none; } }
</style></head><body>
<h1>${esc(dados.titulo)}</h1>
${dados.subtitulo ? `<p class="sub">${esc(dados.subtitulo)}</p>` : ''}
${dados.secoes.map(tabela).join('')}
${dados.rodape?.length ? `<footer>${dados.rodape.map(esc).join('<br>')}</footer>` : ''}
<script>window.onload = () => window.print();</script>
</body></html>`);
  janela.document.close();
  return true;
}
