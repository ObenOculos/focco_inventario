import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { format } from 'date-fns';
import { selecaoPadrao } from '@/components/RegrasConciliacaoDialog';
import {
  opcoesComparacao,
  useInventariosOpcoesQuery,
  type FichaProduto,
  type InventarioOpcao,
} from '@/hooks/useCompararInventariosQuery';
import {
  empresasDaEscolha,
  opcoesMovimentos,
  useErpRegrasQuery,
  type ParametrosMovimentos,
  type RegrasErp,
} from '@/hooks/useConsultaErpQuery';
import { perguntasDaMala, type PerguntaMala } from '@/lib/perguntasMala';
import { janelaDeReconciliacao, janelaValida, reconciliarLinhas, type Janela } from '@/lib/reconciliacao';

/** Preço e categoria não entram em pergunta nenhuma: não vale buscar as fichas. */
const SEM_FICHAS = new Map<string, FichaProduto>();

const diaIso = (iso: string) => format(new Date(iso), 'yyyy-MM-dd');

/**
 * Os parâmetros da conferência de uma mala: regras do gateway sem retoque, as duas
 * empresas, data de EMISSÃO (a do pedido fica mais perto do envio físico que a da nota).
 *
 * Uma cópia só para a página da mala e a Visão geral fazerem a MESMA consulta: com a chave
 * igual, abrir a mala reaproveita o que a Visão geral já trouxe, e os números não discordam.
 */
export function paramsDaConferencia(
  codigo: string,
  janela: Janela | null,
  regras: RegrasErp | undefined
): ParametrosMovimentos | null {
  const vendedor = Number(codigo);
  if (!regras || !janela || !janelaValida(janela) || !Number.isFinite(vendedor)) return null;
  const p = selecaoPadrao(regras);
  return {
    vendedor,
    de: janela.de,
    ate: janela.ate,
    empresas: empresasDaEscolha('ambas'),
    base_data: 'emissao',
    tipos_venda: p.tiposVenda,
    tipos_remessa: p.tiposRemessa,
    operacoes: p.operacoes,
  };
}

export interface PerguntasDeUmaMala {
  codigo: string;
  inventario: string;
  perguntas: PerguntaMala[];
}

function soOsDados<T>(resultados: { data?: T; isError: boolean; isLoading: boolean }[]) {
  return {
    dados: resultados.map((r) => r.data),
    falhou: resultados.some((r) => r.isError),
    carregando: resultados.some((r) => r.isLoading),
  };
}

/**
 * O que perguntar a cada representante, pela ÚLTIMA contagem dele contra a anterior. A
 * pergunta some sozinha quando uma contagem nova bate.
 *
 * Do inativo só interessa a nota de retorno: cobrar contagem ou remessa de quem já saiu não
 * leva a nada, mas peça dada como devolvida que segue com ele é mercadoria a buscar.
 */
export function usePerguntasDasMalas(
  vendedores: readonly { codigo_vendedor: string | null; ativo: boolean }[] | undefined,
  habilitado: boolean
) {
  const inventarios = useInventariosOpcoesQuery();
  const regras = useErpRegrasQuery(habilitado);

  const pares = useMemo(() => {
    const querem = new Map((vendedores ?? []).map((v) => [v.codigo_vendedor, v.ativo] as const));
    const por = new Map<string, InventarioOpcao[]>();
    // A consulta já vem da mais recente para a mais antiga.
    for (const i of inventarios.data ?? []) {
      if (!querem.has(i.codigo_vendedor)) continue;
      por.set(i.codigo_vendedor, [...(por.get(i.codigo_vendedor) ?? []), i]);
    }
    return [...por].flatMap(([codigo, lista]) => {
      const atual = lista[0];
      const anterior = lista.find((i) => i.data_inventario < atual.data_inventario);
      return anterior ? [{ codigo, ativo: !!querem.get(codigo), atual, anterior }] : [];
    });
  }, [vendedores, inventarios.data]);

  const comparacoes = useQueries({
    queries: pares.map((p) => {
      const o = opcoesComparacao(p.anterior.id, p.atual.id);
      return { ...o, enabled: o.enabled && habilitado };
    }),
    combine: soOsDados,
  });
  const movimentos = useQueries({
    queries: pares.map((p) =>
      opcoesMovimentos(
        habilitado
          ? paramsDaConferencia(
              p.codigo,
              janelaDeReconciliacao(
                diaIso(p.anterior.data_inventario),
                diaIso(p.atual.data_inventario)
              ),
              regras.data
            )
          : null
      )
    ),
    combine: soOsDados,
  });

  const malas = useMemo(
    () =>
      pares.flatMap((p, i): PerguntasDeUmaMala[] => {
        const linhas = comparacoes.dados[i];
        const mov = movimentos.dados[i];
        if (!linhas || !mov) return [];
        const por = new Map(mov.map((m) => [m.key, m] as const));
        const perguntas = perguntasDaMala(
          reconciliarLinhas(linhas, por, por, SEM_FICHAS, por),
          format(new Date(p.atual.data_inventario), 'dd/MM')
        ).filter((q) => p.ativo || q.tipo === 'retorno');
        return perguntas.length ? [{ codigo: p.codigo, inventario: p.atual.id, perguntas }] : [];
      }),
    [pares, comparacoes.dados, movimentos.dados]
  );

  return {
    malas,
    carregando:
      !habilitado ||
      inventarios.isLoading ||
      regras.isLoading ||
      comparacoes.carregando ||
      movimentos.carregando,
    falhou: inventarios.isError || regras.isError || comparacoes.falhou || movimentos.falhou,
  };
}
