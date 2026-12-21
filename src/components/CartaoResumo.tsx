import { useState, type ElementType, type ReactNode } from 'react';
import { ChevronDown, Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * Cartão de resumo no desenho do app de cobrança, que o Fábio usa todo dia e gosta
 * (21/12/2026): faixa colorida no topo, ícone e título pequenos, UM número grande, uma frase
 * curta, até quatro métricas em texto (sem caixinha) e o resto atrás de "ver detalhes".
 *
 * A ordem de leitura é a hierarquia: número → frase → métricas → links. Lá, quando tudo tinha
 * caixa, borda e cor, os quadros disputavam atenção e o gestor não sabia onde olhar.
 *
 * A cor da faixa diz o ASSUNTO (ou a empresa), nunca o estado: alerta mora na cor da métrica.
 * Classes escritas inteiras: o Tailwind não enxerga classe montada com variável.
 */

export type TomCartao =
  | 'primario'
  | 'neutro'
  | 'sucesso'
  | 'atencao'
  | 'alerta'
  | 'focco'
  | 'power'
  | 'oticas';

const FAIXA: Record<TomCartao, { faixa: string; icone: string }> = {
  primario: { faixa: 'border-t-primary', icone: 'text-primary' },
  neutro: { faixa: 'border-t-muted-foreground/40', icone: 'text-muted-foreground' },
  sucesso: { faixa: 'border-t-success', icone: 'text-success-strong' },
  // Quando o assunto do cartão É um problema (cores zeradas, negativas): a faixa avisa.
  atencao: { faixa: 'border-t-warning', icone: 'text-warning-strong' },
  alerta: { faixa: 'border-t-destructive', icone: 'text-destructive-strong' },
  // Cor de empresa nunca vai em texto (DESIGN_SYSTEM, "Empresas do grupo"): só na faixa.
  focco: { faixa: 'border-t-empresa-focco', icone: 'text-muted-foreground' },
  power: { faixa: 'border-t-empresa-power', icone: 'text-muted-foreground' },
  oticas: { faixa: 'border-t-empresa-oticas', icone: 'text-muted-foreground' },
};

export type TomMetrica = 'normal' | 'alerta' | 'atencao' | 'bom';

const COR_METRICA: Record<TomMetrica, string> = {
  normal: 'text-foreground',
  alerta: 'text-destructive-strong',
  atencao: 'text-warning-strong',
  bom: 'text-success-strong',
};

export interface MetricaCartao {
  valor: string;
  rotulo: string;
  tom?: TomMetrica;
}

/** ⓘ com a ressalva: o cartão fica limpo e a explicação continua a um toque. */
export function DicaInfo({
  children,
  rotulo = 'Explicação',
}: {
  children: ReactNode;
  rotulo?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={rotulo}
          className="rounded-full text-muted-foreground transition-colors hover:text-foreground"
        >
          <Info className="h-4 w-4" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-sm leading-snug">{children}</TooltipContent>
    </Tooltip>
  );
}

export function CartaoResumo({
  icone: Icone,
  titulo,
  tom = 'neutro',
  numero,
  frase,
  metricas = [],
  info,
  etiqueta,
  detalhes,
  children,
  className = '',
  onClick,
  ativo,
}: {
  icone?: ElementType;
  titulo: string;
  tom?: TomCartao;
  /** O número grande. `null` = carregando. Ausente = cartão de conteúdo (tabela). */
  numero?: ReactNode | null;
  frase?: ReactNode;
  metricas?: MetricaCartao[];
  info?: ReactNode;
  /** Canto direito do título: fonte e hora do dado, "3 de 12 lojas"… */
  etiqueta?: ReactNode;
  /** Atrás de "ver detalhes": fechado por padrão. */
  detalhes?: ReactNode;
  /** Conteúdo livre logo abaixo (tabela, filtros). */
  children?: ReactNode;
  className?: string;
  /** O cartão inteiro vira botão (abre o detalhe). Sem conteúdo clicável dentro, então. */
  onClick?: () => void;
  /** Com `onClick`: o cartão é um filtro ligado (anel em volta, `aria-pressed`). */
  ativo?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const f = FAIXA[tom];
  const Raiz = onClick ? 'button' : 'section';
  return (
    <Raiz
      {...(onClick ? { type: 'button' as const, onClick, 'aria-pressed': ativo } : {})}
      className={`flex min-w-0 flex-col rounded-2xl border border-t-4 border-border/80 bg-card px-5 pb-4 pt-3.5 text-left shadow-xs ${f.faixa} ${
        onClick ? 'transition-shadow hover:shadow-md' : ''
      } ${ativo ? 'ring-2 ring-ring ring-offset-2' : ''} ${className}`}
    >
      <div className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
        {Icone && <Icone className={`h-4 w-4 shrink-0 ${f.icone}`} aria-hidden="true" />}
        {/* Dentro de botão só cabe texto corrido: lá o título é span. */}
        {onClick ? (
          <span className="truncate">{titulo}</span>
        ) : (
          <h2 className="truncate">{titulo}</h2>
        )}
        {(etiqueta || info) && (
          <span className="ml-auto flex shrink-0 items-center gap-2 text-xs font-medium">
            {etiqueta}
            {info && <DicaInfo>{info}</DicaInfo>}
          </span>
        )}
      </div>

      {numero !== undefined && (
        <span className="mt-1 block truncate text-3xl font-extrabold leading-tight tracking-tight tabular-nums">
          {numero === null ? (
            <span className="inline-block h-8 w-32 animate-pulse rounded-lg bg-muted align-middle" />
          ) : (
            numero
          )}
        </span>
      )}
      {frase && <span className="block text-sm text-muted-foreground">{frase}</span>}

      {metricas.length > 0 && (
        <dl
          className={`mt-3 grid gap-x-4 gap-y-2 border-t border-border/60 pt-3 ${
            metricas.length >= 3 ? 'grid-cols-3' : 'grid-cols-2'
          }`}
        >
          {metricas.map((m) => (
            <div key={m.rotulo} className="min-w-0">
              <dd
                className={`truncate text-base font-bold leading-tight tabular-nums ${COR_METRICA[m.tom ?? 'normal']}`}
              >
                {m.valor}
              </dd>
              <dt className="truncate text-xs text-muted-foreground">{m.rotulo}</dt>
            </div>
          ))}
        </dl>
      )}

      {children && (
        <div className={numero !== undefined || frase ? 'mt-3' : 'mt-2'}>{children}</div>
      )}

      {detalhes && (
        <div className="mt-auto pt-3">
          {aberto && <div className="mb-2 border-t border-border/60 pt-3">{detalhes}</div>}
          <button
            type="button"
            aria-expanded={aberto}
            onClick={() => setAberto((v) => !v)}
            className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            {aberto ? 'menos detalhes' : 'ver detalhes'}
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${aberto ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      )}
    </Raiz>
  );
}
