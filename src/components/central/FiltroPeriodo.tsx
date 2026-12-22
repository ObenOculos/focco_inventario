import { CalendarDays } from 'lucide-react';
import { Segmentado } from '@/components/comparativo/Segmentado';
import { Input } from '@/components/ui/input';
import { ATALHOS, intervaloDo, type Atalho, type Periodo } from '@/lib/periodo';

/**
 * Período no desenho do app de cobrança (Erick, 22/12/2026): os atalhos lado a lado, o escolhido
 * aceso, e "Escolher datas" abre o De/Até logo abaixo. Um intervalo digitado que coincide com
 * um atalho acende o atalho: o filtro diz sempre o que está valendo.
 *
 * Os atalhos vão no `Segmentado` (e não em pílula redonda, como na cobrança): o design system
 * reserva `rounded-full` para avatar e ponto de status.
 */
export function FiltroPeriodo({
  valor,
  onValor,
  escolhendo,
  onEscolhendo,
  rotulo = 'Período',
}: {
  valor: Periodo;
  onValor: (p: Periodo) => void;
  /** "Escolher datas" aceso: guardado por quem usa, para o De/Até não sumir ao digitar. */
  escolhendo: boolean;
  onEscolhendo: (v: boolean) => void;
  rotulo?: string;
}) {
  const ativo: Atalho = escolhendo
    ? 'escolher'
    : ((ATALHOS.find(
        (a) =>
          a.valor !== 'escolher' &&
          intervaloDo(a.valor).de === valor.de &&
          intervaloDo(a.valor).ate === valor.ate
      )?.valor as Atalho | undefined) ?? 'escolher');
  const valido = !!valor.de && !!valor.ate && valor.de <= valor.ate;

  return (
    <div className="space-y-2">
      <div className="max-w-full overflow-x-auto">
        <Segmentado<Atalho>
          nome={rotulo}
          opcoes={ATALHOS}
          valor={ativo}
          onValor={(a) => {
            if (a === 'escolher') return onEscolhendo(true);
            onEscolhendo(false);
            onValor(intervaloDo(a));
          }}
        />
      </div>
      {ativo === 'escolher' && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">De</span>
            <Input
              type="date"
              value={valor.de}
              max={valor.ate || undefined}
              onChange={(e) => onValor({ ...valor, de: e.target.value })}
              aria-invalid={!valido}
              className="w-40 tabular-nums"
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">até</span>
            <Input
              type="date"
              value={valor.ate}
              min={valor.de || undefined}
              onChange={(e) => onValor({ ...valor, ate: e.target.value })}
              aria-invalid={!valido}
              className="w-40 tabular-nums"
            />
          </label>
          {!valido && (
            <span className="text-xs text-destructive-strong">A data inicial passa da final.</span>
          )}
        </div>
      )}
    </div>
  );
}
