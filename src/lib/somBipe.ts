/**
 * Som de acerto e de erro a cada bipe (pedido de 23/12/2026): quem bipa olha para a peça,
 * não para a tela, e o "pi" do leitor só diz que ele LEU, não que a contagem aceitou.
 *
 * Gerado na hora, sem arquivo: toca sem internet, que é onde a contagem costuma acontecer.
 * Os dois diferem em altura, número de toques E timbre, para não depender de ouvido bom nem
 * se confundir com o apito do próprio leitor.
 */

let contexto: AudioContext | null = null;

/**
 * Chamar DENTRO do toque ou da tecla. O navegador só libera áudio em resposta a um gesto, e
 * o resultado do bipe chega depois da consulta ao banco, quando o gesto já passou.
 */
export function prepararSom(): void {
  try {
    contexto ??= new AudioContext();
    // Também volta de "interrupted": o iPhone suspende o áudio ao receber uma ligação.
    if (contexto.state !== 'running') void contexto.resume().catch(() => undefined);
  } catch {
    /* aparelho sem áudio: a contagem segue pela tela e pela vibração */
  }
}

function nota(frequencia: number, inicio: number, duracao: number, tipo: OscillatorType) {
  if (!contexto) return;
  const oscilador = contexto.createOscillator();
  const volume = contexto.createGain();
  const t = contexto.currentTime + inicio;
  oscilador.type = tipo;
  oscilador.frequency.value = frequencia;
  // Sobe e desce em rampa: ligar e desligar seco produz um estalo no alto-falante.
  volume.gain.setValueAtTime(0.0001, t);
  volume.gain.exponentialRampToValueAtTime(0.35, t + 0.01);
  volume.gain.exponentialRampToValueAtTime(0.0001, t + duracao);
  oscilador.connect(volume).connect(contexto.destination);
  oscilador.start(t);
  oscilador.stop(t + duracao);
}

function tocar(notas: () => void) {
  prepararSom();
  try {
    notas();
  } catch {
    /* som é apoio: nunca pode derrubar o bipe */
  }
}

/** Um toque curto e agudo. */
export const somAcerto = () => tocar(() => nota(1320, 0, 0.12, 'sine'));

/** Dois toques graves e ásperos. */
export const somErro = () =>
  tocar(() => {
    nota(220, 0, 0.18, 'square');
    nota(165, 0.22, 0.28, 'square');
  });
