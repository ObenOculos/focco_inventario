import {
  semNotaAinda,
  type ItemPedidoAberto,
  type MovimentoErp,
  type NotaDoMovimento,
} from '@/hooks/useConsultaErpQuery';
import { chavePedido } from '@/hooks/usePedidosConsiderados';

/**
 * Pedidos de mala ainda sem nota: as contas que a tela "Pedidos em aberto" e a conferência
 * da mala fazem com eles. Sem React, para as duas usarem a MESMA soma.
 */

export interface PedidoAberto {
  chave: string;
  empresa: number;
  pedido: number;
  tipo: ItemPedidoAberto['tipo'];
  tipoDescricao: string;
  emissao: string;
  representanteCod: number | null;
  representante: string;
  cliente: string;
  criou: string;
  obs: string;
  /** Peça = código auxiliar distinto; unidade = quantidade. */
  pecas: number;
  unidades: number;
  valor: number;
  /** Separação conferida no Ciclone (todos os itens são do mesmo pedido). */
  conferido: boolean;
  /** Unidades destes itens que já saíram em outra nota depois do pedido. */
  faturadoDepois: number;
  notasDepois: string[];
  itens: ItemPedidoAberto[];
}

/** Um pedido por linha, o mais recente primeiro. */
export function agruparPedidos(itens: readonly ItemPedidoAberto[]): PedidoAberto[] {
  const por = new Map<string, PedidoAberto>();
  for (const i of itens) {
    const chave = chavePedido(i.empresa, i.pedido);
    let p = por.get(chave);
    if (!p) {
      p = {
        chave,
        empresa: i.empresa,
        pedido: i.pedido,
        tipo: i.tipo,
        tipoDescricao: i.tipo_pedido_desc,
        emissao: i.emissao,
        representanteCod: i.representante_cod,
        representante: i.representante_nome || i.cliente_nome,
        cliente: i.cliente_nome,
        criou: i.criou_pedido,
        obs: i.obs_pedido,
        pecas: 0,
        unidades: 0,
        valor: 0,
        conferido: !!i.conferido,
        faturadoDepois: 0,
        notasDepois: [],
        itens: [],
      };
      por.set(chave, p);
    }
    p.itens.push(i);
    p.unidades += i.quantidade;
    p.valor += i.valor;
    p.faturadoDepois += Math.min(i.quantidade, i.faturado_depois ?? 0);
    for (const n of (i.notas_depois ?? '').split(',')) {
      const nota = n.trim();
      if (nota && !p.notasDepois.includes(nota)) p.notasDepois.push(nota);
    }
  }
  for (const p of por.values()) p.pecas = new Set(p.itens.map((i) => i.key)).size;
  return [...por.values()].sort(
    (a, b) => b.emissao.localeCompare(a.emissao) || b.pedido - a.pedido
  );
}

/** O número que a conferência mostra no lugar do da nota: "Ped. 3060". */
export const rotuloPedido = (pedido: number) => `Ped. ${pedido}`;

/**
 * Soma os pedidos MARCADOS aos movimentos das notas, por produto.
 *
 * Remessa aberta entra como remessa e venda aberta como venda: é o que a nota vai dizer
 * quando sair. Produto só do pedido vira linha nova, senão a contagem dele seria sobra.
 */
export function somarPedidosAosMovimentos(
  movimentos: readonly MovimentoErp[],
  itens: readonly ItemPedidoAberto[],
  considerados: ReadonlySet<string>
): MovimentoErp[] {
  const marcados = itens.filter((i) => considerados.has(chavePedido(i.empresa, i.pedido)));
  if (marcados.length === 0) return [...movimentos];
  const por = new Map<string, MovimentoErp>(movimentos.map((m) => [m.key, { ...m }]));
  for (const i of marcados) {
    let m = por.get(i.key);
    if (!m) {
      m = { key: i.key, codigo_auxiliar: i.codigo_auxiliar, nome: i.nome, remessa: 0, venda: 0 };
      por.set(i.key, m);
    }
    // A parte que já saiu em nota já está nos movimentos: somar de novo baixaria duas vezes.
    m[i.tipo] += semNotaAinda(i);
  }
  return [...por.values()];
}

/** Os pedidos marcados no formato das notas, para a lista de notas e a coluna "Notas". */
export function pedidosComoNotas(
  itens: readonly ItemPedidoAberto[],
  considerados: ReadonlySet<string>
): NotaDoMovimento[] {
  return itens
    .filter((i) => considerados.has(chavePedido(i.empresa, i.pedido)) && semNotaAinda(i) > 0)
    .map((i) => ({
      key: i.key,
      tipo: i.tipo,
      loja: i.empresa,
      nota: rotuloPedido(i.pedido),
      data: i.emissao.slice(0, 10),
      quantidade: semNotaAinda(i),
      pedido: i.pedido,
      cliente: i.cliente_nome || null,
    }));
}
