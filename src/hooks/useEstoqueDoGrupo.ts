import { useMemo } from 'react';
import { useEstoqueExternoQuery, useEstoqueInternoQuery } from '@/hooks/usePanoramaQuery';
import { usePowerEstoqueQuery } from '@/hooks/usePowerEstoqueQuery';
import { useOticasEstoqueQuery } from '@/hooks/useOticasEstoqueQuery';
import { montarEstoque, type EmpresaGrupo } from '@/lib/estoqueUnificado';

export type SituacaoFonte = 'ok' | 'carregando' | 'falhou';

/**
 * As quatro consultas do estoque do grupo, montadas numa lista só (`estoqueUnificado.ts`).
 * A página chama uma vez e passa adiante: o filtro de Loja precisa dos locais e a aba Estoque
 * das linhas, e as duas leituras têm de ser a mesma.
 *
 * As malas vêm no nível de CATEGORIA: no de produto a consulta leva ~18 s no Ciclone, contra
 * ~3 s, e a soma é a mesma. O produto só é pedido quando a tabela abre "Por referência"
 * (`useReferenciasDasMalas`), que é onde importa saber em que mala cada referência está.
 */
export function useEstoqueDoGrupo() {
  const interno = useEstoqueInternoQuery({ nivel: 'modelo' });
  const externo = useEstoqueExternoQuery({ nivel: 'categoria' });
  const power = usePowerEstoqueQuery();
  const oticas = useOticasEstoqueQuery();
  // A mais velha das duas consultas do Ciclone: é a idade do número que aparece somado.
  const consultadoEm =
    interno.dataUpdatedAt && externo.dataUpdatedAt
      ? Math.min(interno.dataUpdatedAt, externo.dataUpdatedAt)
      : 0;
  const montado = useMemo(
    () =>
      montarEstoque({
        interno: interno.data,
        externo: externo.data,
        consultadoEm: consultadoEm ? new Date(consultadoEm) : null,
        power: power.data,
        oticas: oticas.data,
      }),
    [interno.data, externo.data, consultadoEm, power.data, oticas.data]
  );
  const situacao = (q: { isPending: boolean; isError: boolean }): SituacaoFonte =>
    q.isError ? 'falhou' : q.isPending ? 'carregando' : 'ok';
  return {
    ...montado,
    situacao: {
      focco:
        interno.isError || externo.isError
          ? 'falhou'
          : interno.isPending || externo.isPending
            ? 'carregando'
            : 'ok',
      power: situacao(power),
      oticas: situacao(oticas),
    } as Record<EmpresaGrupo, SituacaoFonte>,
    tentarDeNovo: () => {
      if (interno.isError) void interno.refetch();
      if (externo.isError) void externo.refetch();
      if (power.isError) void power.refetch();
      if (oticas.isError) void oticas.refetch();
    },
  };
}

/**
 * As malas no nível de produto, só quando `ligado` (a tabela "Por referência" aberta): troca as
 * linhas de categoria das malas pelas de produto, que dizem a referência. `null` enquanto vem.
 */
export function useReferenciasDasMalas(ligado: boolean, consultadoEm: Date | null) {
  const q = useEstoqueExternoQuery(ligado ? { nivel: 'produto' } : null);
  return useMemo(
    () => (q.data ? montarEstoque({ externo: q.data, consultadoEm }).linhas : null),
    [q.data, consultadoEm]
  );
}
