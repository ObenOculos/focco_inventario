import type { LugarFocco, MarcaMesFocco, MotivoEstoque } from '@/hooks/useFoccoMesQuery';

/**
 * A mesma marca com os números em R$ (a custo de depósito) no lugar das peças: o resto da
 * tabela não precisa saber em que unidade está.
 */
export function emReais(m: MarcaMesFocco): MarcaMesFocco {
  const motivos = (l: MotivoEstoque[]) => l.map((x) => ({ ...x, pecas: x.valor ?? 0 }));
  return {
    ...m,
    inicio: m.inicio_valor ?? {},
    fim: m.fim_valor ?? {},
    entradas: motivos(m.entradas),
    saidas: motivos(m.saidas),
  };
}

/** O mesmo, a preço de venda (preço de tabela do cadastro). */
export function emVenda(m: MarcaMesFocco): MarcaMesFocco {
  const motivos = (l: MotivoEstoque[]) => l.map((x) => ({ ...x, pecas: x.venda ?? 0 }));
  return {
    ...m,
    inicio: m.inicio_venda ?? {},
    fim: m.fim_venda ?? {},
    entradas: motivos(m.entradas),
    saidas: motivos(m.saidas),
  };
}

export const LUGARES: { lugar: LugarFocco; rotulo: string }[] = [
  { lugar: 'focco02', rotulo: 'na Focco 02' },
  { lugar: 'focco01', rotulo: 'na Focco 01' },
  { lugar: 'malas', rotulo: 'nas malas' },
];

export const somaDe = (r: Partial<Record<LugarFocco, number>>) =>
  Object.values(r).reduce<number>((t, v) => t + (v ?? 0), 0);

/** Várias marcas como se fossem uma só: saldos por lugar somados, motivos juntados. */
export function totalDe(marcas: MarcaMesFocco[], nome = 'Total'): MarcaMesFocco {
  const lugar = (k: 'inicio' | 'fim') =>
    Object.fromEntries(
      LUGARES.map(({ lugar: l }) => [l, marcas.reduce((t, m) => t + (m[k][l] ?? 0), 0)])
    );
  const juntar = (k: 'entradas' | 'saidas') => {
    const por = new Map<string, MotivoEstoque>();
    for (const m of marcas.flatMap((x) => x[k])) {
      const a = por.get(m.motivo);
      por.set(m.motivo, a ? { ...a, pecas: a.pecas + m.pecas } : { ...m });
    }
    return [...por.values()];
  };
  return {
    marca: nome,
    inicio: lugar('inicio'),
    fim: lugar('fim'),
    entradas: juntar('entradas'),
    saidas: juntar('saidas'),
  };
}
