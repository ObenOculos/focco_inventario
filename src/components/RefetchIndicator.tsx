interface RefetchIndicatorProps {
  isFetching: boolean;
  className?: string;
}

/**
 * Busca em segundo plano com dado já na tela: uma faixa fina correndo no topo da janela.
 *
 * Era um "↻ Atualizando..." solto ao lado do título — exatamente o texto de carregamento
 * avulso que o DESIGN_SYSTEM.md (§8) proíbe — e empurrava o título quando aparecia. A faixa
 * fica fora do fluxo (`fixed`), então nada pula, e não bloqueia: o dado de antes continua
 * legível até o novo chegar. Quem clicou em "Atualizar" vê também o giro no botão
 * (`BotaoAtualizar`).
 */
export function RefetchIndicator({ isFetching, className = '' }: RefetchIndicatorProps) {
  if (!isFetching) return null;

  return (
    <div
      role="status"
      className={`pointer-events-none fixed inset-x-0 top-0 z-50 h-1 overflow-hidden bg-primary/15 ${className}`}
    >
      <span className="sr-only">Atualizando os dados</span>
      <div className="h-full w-2/5 rounded-full bg-primary motion-safe:animate-faixa-carregando motion-reduce:w-full motion-reduce:opacity-60" />
    </div>
  );
}
