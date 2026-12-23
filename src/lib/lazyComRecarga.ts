import { lazy, type ComponentType } from 'react';

const CHAVE = 'optistock_recarga_versao';
/** Uma falha logo depois de recarregar não é versão velha: recarregar de novo viraria laço. */
const INTERVALO_MINIMO_MS = 60 * 1000;

const recarregouHaPouco = () => {
  try {
    return Date.now() - Number(sessionStorage.getItem(CHAVE) ?? 0) < INTERVALO_MINIMO_MS;
  } catch {
    // Sem sessionStorage não há como evitar o laço; melhor cair na tela de erro.
    return true;
  }
};

/**
 * Recarregar sem servidor trocaria o app pela página de erro do navegador, e o vendedor
 * que conta sem sinal perderia a tela. `navigator.onLine` não basta: ele diz "conectado"
 * num Wi-Fi sem internet.
 */
const servidorResponde = async () => {
  try {
    const resposta = await fetch('/', {
      method: 'HEAD',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    return resposta.ok;
  } catch {
    return false;
  }
};

/**
 * `lazy` que sobrevive a um deploy.
 *
 * Cada build troca o hash dos arquivos, e a aba aberta antes do deploy continua pedindo os
 * nomes antigos, que não existem mais. Foi assim que um envio de contagem BEM-SUCEDIDO
 * terminou em tela de erro (23/12/2026): gravou, foi abrir o Histórico e o arquivo tinha
 * sumido. Recarregar busca o índice novo, e a URL já é a da tela de destino.
 */
export const lazyComRecarga = (importar: () => Promise<{ default: ComponentType }>) =>
  lazy(async () => {
    try {
      return await importar();
    } catch (erro) {
      if (recarregouHaPouco() || !(await servidorResponde())) throw erro;
      sessionStorage.setItem(CHAVE, String(Date.now()));
      window.location.reload();
      // Nunca resolve: mantém o carregando até a página nova assumir, sem piscar o erro.
      return new Promise<never>(() => {});
    }
  });
