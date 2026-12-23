import { chaveCodigoAuxiliar } from '@/lib/codigoAuxiliar';

/**
 * Trava do bipe repetido: a mesma peça bipada de novo em menos de 10 segundos não conta
 * (pedido de 23/12/2026). O leitor físico dispara duas vezes com facilidade, e a segunda
 * leitura inflava a contagem sem ninguém perceber.
 *
 * O relógio é POR PEÇA, e não só do último bipe: A, B, A em poucos segundos também é
 * repetição de A. E conta do último bipe ACEITO: se o bloqueado renovasse o prazo, quem
 * insistisse ficaria preso para sempre.
 */
export const INTERVALO_MESMA_PECA_MS = 10_000;

/** Entre dois avisos da mesma peça: a câmera parada no código lê várias vezes por segundo. */
const INTERVALO_AVISO_MS = 2_000;

export class TravaBipeRepetido {
  private aceitos = new Map<string, number>();
  private avisados = new Map<string, number>();

  /**
   * Aceita o bipe e já o registra, no mesmo passo: dois bipes simultâneos esperam a mesma
   * consulta ao banco, e separar a pergunta do registro deixaria os dois passarem.
   */
  tentar(codigo: string, agora = Date.now()): boolean {
    const chave = chaveCodigoAuxiliar(codigo);
    const ultimo = this.aceitos.get(chave);
    const passou = ultimo === undefined ? Infinity : agora - ultimo;
    // Negativo é relógio do aparelho acertado para trás: não pode travar a peça.
    if (passou >= 0 && passou < INTERVALO_MESMA_PECA_MS) return false;
    this.registrar(codigo, agora);
    return true;
  }

  registrar(codigo: string, agora = Date.now()): void {
    const chave = chaveCodigoAuxiliar(codigo);
    this.aceitos.set(chave, agora);
    this.avisados.delete(chave);
  }

  deveAvisar(codigo: string, agora = Date.now()): boolean {
    const chave = chaveCodigoAuxiliar(codigo);
    if (agora - (this.avisados.get(chave) ?? -Infinity) < INTERVALO_AVISO_MS) return false;
    this.avisados.set(chave, agora);
    return true;
  }

  /** O bipe não valeu (desfeito, sem cadastro, item removido): pode bipar de novo já. */
  liberar(codigo: string): void {
    this.aceitos.delete(chaveCodigoAuxiliar(codigo));
  }

  limpar(): void {
    this.aceitos.clear();
    this.avisados.clear();
  }
}
