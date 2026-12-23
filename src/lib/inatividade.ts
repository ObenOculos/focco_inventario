/**
 * Relógio de inatividade da sessão: 1 hora sem uso derruba a conta (pedido de 23/12/2026).
 *
 * O instante do último uso mora no localStorage, e não só em memória, por dois motivos: as
 * abas dividem o mesmo relógio (usar uma mantém a outra viva) e fechar o app também conta
 * como inatividade — um contador em memória recomeçaria do zero ao reabrir.
 */

export const LIMITE_INATIVIDADE_MS = 60 * 60 * 1000;

const CHAVE = 'optistock_ultima_atividade';

// Reserva para quando a chave some ou o localStorage lança (modo privativo).
let emMemoria = Date.now();

export function registrarAtividade(): void {
  emMemoria = Date.now();
  try {
    localStorage.setItem(CHAVE, String(emMemoria));
  } catch {
    /* sem localStorage: vale o relógio em memória desta aba */
  }
}

export function esquecerAtividade(): void {
  emMemoria = Date.now();
  try {
    localStorage.removeItem(CHAVE);
  } catch {
    /* nada a apagar */
  }
}

/** Sem registro (primeira abertura depois desta versão), conta a partir de agora. */
export function sessaoVencida(): boolean {
  let ultima = emMemoria;
  try {
    const gravada = Number(localStorage.getItem(CHAVE));
    if (gravada > 0) ultima = gravada;
  } catch {
    /* fica o relógio em memória */
  }
  return Date.now() - ultima >= LIMITE_INATIVIDADE_MS;
}
