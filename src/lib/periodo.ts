import { endOfMonth, format, startOfMonth, startOfYear, subDays, subMonths } from 'date-fns';

/** Os intervalos dos atalhos de período (`FiltroPeriodo`), fora do componente para o fast refresh. */
export interface Periodo {
  de: string;
  ate: string;
}

export type Atalho = '30d' | 'mes' | 'mes-passado' | '90d' | 'ano' | 'escolher';

const iso = (d: Date) => format(d, 'yyyy-MM-dd');

export function intervaloDo(a: Exclude<Atalho, 'escolher'>): Periodo {
  const hoje = new Date();
  switch (a) {
    case '30d':
      return { de: iso(subDays(hoje, 29)), ate: iso(hoje) };
    case 'mes':
      return { de: iso(startOfMonth(hoje)), ate: iso(hoje) };
    case 'mes-passado': {
      const m = subMonths(hoje, 1);
      return { de: iso(startOfMonth(m)), ate: iso(endOfMonth(m)) };
    }
    case '90d':
      return { de: iso(subDays(hoje, 89)), ate: iso(hoje) };
    case 'ano':
      return { de: iso(startOfYear(hoje)), ate: iso(hoje) };
  }
}

export const ATALHOS: { valor: Atalho; rotulo: string }[] = [
  { valor: '30d', rotulo: 'Últimos 30 dias' },
  { valor: 'mes', rotulo: 'Mês atual' },
  { valor: 'mes-passado', rotulo: 'Mês passado' },
  { valor: '90d', rotulo: 'Últimos 90 dias' },
  { valor: 'ano', rotulo: 'No ano' },
  { valor: 'escolher', rotulo: 'Escolher datas' },
];

/** O intervalo inicial padrão dos filtros de período. */
export const ULTIMOS_30_DIAS = (): Periodo => intervaloDo('30d');
