import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ehOculos } from '@/lib/centralEstoque';
import { normalizarCodigoErp } from '@/lib/codigoErp';
import {
  opcoesComparacao,
  useFichasProdutosQuery,
  useInventariosOpcoesQuery,
} from '@/hooks/useCompararInventariosQuery';
import {
  opcoesMovimentos,
  opcoesPrimeirosMovimentos,
  useErpRegrasQuery,
  type MovimentoErp,
} from '@/hooks/useConsultaErpQuery';
import { useEstoqueExternoQuery } from '@/hooks/usePanoramaQuery';
import { janelaDepoisDaContagem, paramsDaConferencia } from '@/hooks/usePerguntasDasMalas';
import { tresEstoquesDaMala, type PecaTres } from '@/lib/tresEstoques';

const diaIso = (iso: string) => format(new Date(iso), 'yyyy-MM-dd');
const SEM_MOVIMENTO: MovimentoErp[] = [];

export interface MalaTres {
  codigo: string;
  /** A contagem usada, ou `null` se ele não tem nenhuma. `aprovada` falso = ainda espera. */
  contagem: { id: string; data: string; aprovada: boolean } | null;
  /** `null` enquanto carrega. */
  pecas: PecaTres[] | null;
  falhou: boolean;
}

/**
 * Sistema × Teórico × Inventário de uma ou várias malas (ver `lib/tresEstoques.ts`).
 *
 * As consultas são as MESMAS da Ficha da mala e das perguntas (`paramsDaConferencia`,
 * `opcoesComparacao`): mesma chave de cache, então abrir a ficha depois reaproveita, e o
 * gateway não recebe a mesma pergunta duas vezes.
 *
 * `ligado` falso não consulta nada: com 20 malas são ~60 consultas ao Ciclone, e elas só
 * valem quando alguém escolhe as malas no filtro.
 */
/**
 * Qual contagem entra no Inventário (Erick, 22/12/2026): a última APROVADA, que é a regra da
 * ficha, ou a última ENVIADA, mesmo esperando aprovação — sem ela, quem mandou contagem nova
 * aparecia com a de meses atrás. Devolvida para recontar nunca entra.
 */
export type BaseInventario = 'aprovada' | 'ultima';

export function useTresEstoquesDasMalas(
  codigos: readonly string[],
  ligado: boolean,
  base: BaseInventario = 'aprovada'
) {
  const inventarios = useInventariosOpcoesQuery();
  const regras = useErpRegrasQuery(ligado);
  const sistema = useEstoqueExternoQuery(ligado ? { nivel: 'produto' } : null);
  const hoje = format(new Date(), 'yyyy-MM-dd');

  /** A contagem de cada um, pela `base` (a lista vem da mais nova para a mais antiga). */
  const aprovadas = useMemo(
    () =>
      codigos.map((c) => {
        const i = (inventarios.data ?? []).find(
          (x) =>
            x.codigo_vendedor === c &&
            (base === 'aprovada' ? x.status === 'aprovado' : x.status !== 'revisao')
        );
        return i ? { id: i.id, data: i.data_inventario, aprovada: i.status === 'aprovado' } : null;
      }),
    [codigos, inventarios.data, base]
  );
  const prontoParaPedir = ligado && !!inventarios.data;

  const primeiros = useQueries({
    queries: codigos.map((c) => {
      const o = opcoesPrimeirosMovimentos(Number(c));
      return { ...o, enabled: o.enabled && ligado };
    }),
  });
  const comparacoes = useQueries({
    queries: codigos.map((_, i) => {
      // `null` no lado A = mala vazia: a RPC devolve a contagem inteira em `quantidade_b`.
      const o = opcoesComparacao(null, aprovadas[i]?.id ?? null);
      return { ...o, enabled: o.enabled && prontoParaPedir };
    }),
  });
  const antes = useQueries({
    queries: codigos.map((c, i) => {
      const p = primeiros[i]?.data;
      // Mala vazia na 1ª venda; sem venda, na 1ª remessa — o mesmo começo da ficha.
      const de = p ? (p.venda ?? p.remessa) : null;
      const a = aprovadas[i];
      return opcoesMovimentos(
        prontoParaPedir && de
          ? paramsDaConferencia(c, { de, ate: a ? diaIso(a.data) : hoje }, regras.data)
          : null
      );
    }),
  });
  const depois = useQueries({
    queries: codigos.map((c, i) => {
      const a = aprovadas[i];
      return opcoesMovimentos(
        prontoParaPedir && a
          ? paramsDaConferencia(c, janelaDepoisDaContagem(diaIso(a.data)), regras.data)
          : null
      );
    }),
  });

  // Códigos que só aparecem nas notas: a categoria vem do catálogo.
  const semCategoria = useMemo(() => {
    const conhecidos = new Set<string>();
    for (const s of sistema.data ?? [])
      if (s.codigo_auxiliar) conhecidos.add(normalizarCodigoErp(s.codigo_auxiliar));
    for (const c of comparacoes)
      for (const l of c.data ?? []) conhecidos.add(normalizarCodigoErp(l.codigo_auxiliar));
    const faltam = new Set<string>();
    for (const q of [...antes, ...depois])
      for (const m of q.data ?? []) if (!conhecidos.has(m.key)) faltam.add(m.codigo_auxiliar);
    return [...faltam].sort();
  }, [sistema.data, comparacoes, antes, depois]);
  const fichas = useFichasProdutosQuery(ligado ? semCategoria : []);

  const malas = useMemo(
    (): MalaTres[] =>
      codigos.map((c, i) => {
        const a = aprovadas[i];
        const comp = comparacoes[i];
        const ant = antes[i];
        const dep = depois[i];
        const falhou =
          sistema.isError ||
          primeiros[i]?.isError ||
          comp?.isError ||
          ant?.isError ||
          dep?.isError ||
          regras.isError;
        const pronto =
          !!sistema.data &&
          !!ant?.data &&
          (!a || (!!comp?.data && (!!dep?.data || !janelaDepoisDaContagem(diaIso(a.data))))) &&
          !fichas.isLoading;
        if (!pronto) return { codigo: c, contagem: a, pecas: null, falhou: !!falhou };
        const vendedor = Number(c);
        return {
          codigo: c,
          contagem: a,
          falhou: false,
          pecas: tresEstoquesDaMala({
            sistema: sistema.data!.filter((s) => s.terceiro_cod === vendedor && ehOculos(s.tipo)),
            contagem: a ? (comp!.data ?? []) : null,
            antes: ant!.data ?? SEM_MOVIMENTO,
            depois: dep?.data ?? SEM_MOVIMENTO,
            categoriasDoCatalogo: (k) => fichas.data?.get(k),
          }),
        };
      }),
    [codigos, aprovadas, comparacoes, antes, depois, primeiros, sistema, regras.isError, fichas]
  );

  return { malas, carregandoContagens: inventarios.isLoading };
}

export interface MovimentoNoPeriodo {
  remessa: number;
  venda: number;
  retorno: number;
}

/**
 * Remessa, venda e retorno de cada mala num intervalo (Erick, 22/12/2026): o ritmo da mala,
 * à parte do Teórico, que é saldo e por isso sempre conta desde a mala vazia. Mesma consulta
 * da ficha (`paramsDaConferencia`), então o cache é compartilhado. `null` enquanto carrega.
 */
export function useMovimentoDasMalas(
  codigos: readonly string[],
  janela: { de: string; ate: string } | null,
  ligado: boolean
) {
  const regras = useErpRegrasQuery(ligado);
  const consultas = useQueries({
    queries: codigos.map((c) =>
      opcoesMovimentos(ligado && janela ? paramsDaConferencia(c, janela, regras.data) : null)
    ),
  });
  return useMemo(() => {
    const por = new Map<string, MovimentoNoPeriodo | null | 'falhou'>();
    codigos.forEach((c, i) => {
      const q = consultas[i];
      if (q?.isError) return por.set(c, 'falhou');
      if (!q?.data) return por.set(c, null);
      por.set(
        c,
        q.data.reduce(
          (t, m) => ({
            remessa: t.remessa + m.remessa,
            venda: t.venda + m.venda,
            retorno: t.retorno + (m.retorno ?? 0),
          }),
          { remessa: 0, venda: 0, retorno: 0 }
        )
      );
    });
    return por;
  }, [codigos, consultas]);
}
