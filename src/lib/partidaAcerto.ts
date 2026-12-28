import type { FichaProduto, LinhaComparacao } from '@/hooks/useCompararInventariosQuery';
import type {
  MovimentoErp,
  NotaDoMovimento,
  ParametrosMovimentos,
  SaldoNoAcerto,
} from '@/hooks/useConsultaErpQuery';
import { ehAcessorio, normalizarCodigoErp } from '@/lib/codigoErp';

/**
 * Duas escolhas de "Mudar a conta" na ficha da mala (Erick, 28/12/2026).
 *
 * 1. PARTIR DO ÚLTIMO ACERTO DE ESTOQUE. No Ciclone a venda da mala baixa do depósito, e o
 *    acerto depois tira a mesma peça da mala. Descontar o acerto contaria a peça duas vezes;
 *    partir dele, não. A mala NÃO estava vazia nesse dia (Michel tinha 997 unidades), então
 *    a conta começa no saldo que o Ciclone tinha, e não do zero: do zero, tudo o que já
 *    estava com o representante viraria sobra.
 *
 * 2. DESCONTAR BONIFICAÇÕES. Não são venda da mala, e a maioria parece sair do depósito
 *    (das 399 do Michel, só 88 explicavam uma falta). Por isso nasce desmarcado.
 */

/** Tipos de pedido 3 e 4: BONIFICAÇÃO e BONIFICAÇÃO - URGENTE. */
const TIPOS_BONIFICACAO = [3, 4];

/** Põe na coluna "tinha" o saldo do acerto; peça que ninguém contou vira linha própria. */
export function comSaldoDoAcerto(
  linhas: readonly LinhaComparacao[],
  saldo: readonly SaldoNoAcerto[],
  fichas: ReadonlyMap<string, FichaProduto>
): LinhaComparacao[] {
  const resta = new Map(saldo.map((s) => [s.key, s] as const));
  const contadas = linhas.map((l) => {
    const chave = normalizarCodigoErp(l.codigo_auxiliar);
    const s = ehAcessorio(l.codigo_auxiliar) ? undefined : resta.get(chave);
    if (!s) return l;
    // Sai do mapa: duas grafias do mesmo código não podem receber o saldo duas vezes.
    resta.delete(chave);
    return { ...l, quantidade_a: s.quantidade, diferenca: l.quantidade_b - s.quantidade };
  });
  const semContagem = [...resta.values()].map((s): LinhaComparacao => {
    const ficha = fichas.get(s.key);
    return {
      codigo_auxiliar: s.codigo_auxiliar,
      nome_produto: s.nome || s.codigo_auxiliar,
      valor_unitario: ficha?.valor ?? 0,
      quantidade_a: s.quantidade,
      quantidade_b: 0,
      diferenca: -s.quantidade,
      presente_em_a: false,
      presente_em_b: false,
      marca: ficha?.marca ?? null,
      tipo: ficha?.tipo ?? null,
      subtipo: ficha?.subtipo ?? null,
      grupo: ficha?.grupo ?? null,
    };
  });
  return [...contadas, ...semContagem];
}

/**
 * A consulta das bonificações: a MESMA rota das vendas, pedindo os tipos 3 e 4 como "venda".
 * Sem `operacoes`: as da conferência deixam a bonificação de fora. Só o campo `venda` da
 * resposta interessa (a remessa e o retorno já vêm na consulta principal).
 */
export function paramsDasBonificacoes(p: ParametrosMovimentos): ParametrosMovimentos {
  return {
    vendedor: p.vendedor,
    de: p.de,
    ate: p.ate,
    empresas: p.empresas,
    base_data: p.base_data,
    tipos_venda: TIPOS_BONIFICACAO,
  };
}

/**
 * Só a bonificação de peça que passou pela mala: estava nela no início, foi remetida ou foi
 * contada. Sem isto, 201 das 399 do Michel eram expositor e um código genérico de brinde
 * ("OCULOS DE SOL ACETATO"), que nunca estiveram com ele e viravam sobra falsa.
 */
export function bonificacoesDaMala(
  bonificacoes: readonly MovimentoErp[],
  linhas: readonly LinhaComparacao[],
  saldo: readonly SaldoNoAcerto[],
  movimentos: readonly MovimentoErp[]
): MovimentoErp[] {
  const naMala = new Set([
    ...linhas.map((l) => normalizarCodigoErp(l.codigo_auxiliar)),
    ...saldo.map((s) => s.key),
    ...movimentos.filter((m) => m.remessa > 0).map((m) => m.key),
  ]);
  return bonificacoes.filter((b) => b.venda && naMala.has(b.key));
}

/** Junta a bonificação aos movimentos, em campo próprio, separada da venda. */
export function somarBonificacoes(
  movimentos: readonly MovimentoErp[],
  bonificacoes: readonly MovimentoErp[]
): MovimentoErp[] {
  const por = new Map<string, MovimentoErp>(movimentos.map((m) => [m.key, m]));
  for (const b of bonificacoes) {
    if (!b.venda) continue;
    const m = por.get(b.key) ?? { ...b, remessa: 0, venda: 0, retorno: 0 };
    por.set(b.key, { ...m, bonificacao: b.venda });
  }
  return [...por.values()];
}

/** As notas das bonificações que entraram na conta (`bonificacoesDaMala`). */
export function notasDeBonificacao(
  notas: readonly NotaDoMovimento[],
  contadas: readonly MovimentoErp[]
): NotaDoMovimento[] {
  const chaves = new Set(contadas.map((b) => b.key));
  return notas
    .filter((n) => n.tipo === 'venda' && chaves.has(n.key))
    .map((n) => ({ ...n, tipo: 'bonificacao' }));
}
