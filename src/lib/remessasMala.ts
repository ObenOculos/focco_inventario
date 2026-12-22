import type { NotaDoMovimento } from '@/hooks/useConsultaErpQuery';

/**
 * Estoque virtual da mala, nota por nota (Fábio, 22/12/2026, ponto 8): de cada remessa,
 * quanto foi enviado, quanto voltou, quanto foi vendido e quanto ainda está em aberto.
 *
 * O Ciclone não liga o retorno nem a venda a uma remessa específica — só ao produto. Então
 * a conta é "a primeira que entra é a primeira que sai": cada devolução e cada venda da
 * peça abate da remessa mais antiga dela que ainda tem saldo. É a mesma regra que um
 * conferente usaria com as notas na mesa.
 */

export interface ItemRemessa {
  key: string;
  enviado: number;
  devolvido: number;
  vendido: number;
  aberto: number;
  /** Valor líquido da peça NA remessa: é o que vai no XML de retorno. */
  valorUnitario: number;
}

export interface Remessa {
  id: string;
  loja: number;
  nota: string;
  data: string;
  enviado: number;
  devolvido: number;
  vendido: number;
  aberto: number;
  itens: ItemRemessa[];
}

export interface ContaRemessas {
  remessas: Remessa[];
  /** Devolvido ou vendido sem remessa no período para abater: veio de antes do "De". */
  semRemessaNoPeriodo: { devolvido: number; vendido: number };
}

export function montarRemessas(notas: readonly NotaDoMovimento[]): ContaRemessas {
  const remessas = new Map<string, Remessa>();
  // Fila de cada peça: as linhas de remessa dela, da mais antiga para a mais nova.
  const fila = new Map<string, ItemRemessa[]>();
  const ordem = [...notas].sort((a, b) => a.data.localeCompare(b.data));

  for (const n of ordem) {
    if (n.tipo !== 'remessa' || n.quantidade <= 0) continue;
    const id = `${n.loja}|${n.nota}|${n.data}`;
    let r = remessas.get(id);
    if (!r) {
      r = {
        id,
        loja: n.loja,
        nota: n.nota,
        data: n.data,
        enviado: 0,
        devolvido: 0,
        vendido: 0,
        aberto: 0,
        itens: [],
      };
      remessas.set(id, r);
    }
    let item = r.itens.find((i) => i.key === n.key);
    if (!item) {
      item = { key: n.key, enviado: 0, devolvido: 0, vendido: 0, aberto: 0, valorUnitario: 0 };
      r.itens.push(item);
      fila.set(n.key, [...(fila.get(n.key) ?? []), item]);
    }
    const valorAntes = item.valorUnitario * item.enviado;
    item.enviado += n.quantidade;
    item.aberto += n.quantidade;
    item.valorUnitario = (valorAntes + (n.valor ?? 0)) / item.enviado;
  }

  const sem = { devolvido: 0, vendido: 0 };
  // Devolução antes de venda: é ela que fecha a remessa no Ciclone.
  for (const tipo of ['retorno', 'venda'] as const) {
    for (const n of ordem) {
      if (n.tipo !== tipo || n.quantidade <= 0) continue;
      let resta = n.quantidade;
      for (const item of fila.get(n.key) ?? []) {
        if (resta <= 0) break;
        const abate = Math.min(resta, item.aberto);
        if (abate <= 0) continue;
        item.aberto -= abate;
        if (tipo === 'retorno') item.devolvido += abate;
        else item.vendido += abate;
        resta -= abate;
      }
      if (resta > 0) sem[tipo === 'retorno' ? 'devolvido' : 'vendido'] += resta;
    }
  }

  for (const r of remessas.values()) {
    for (const i of r.itens) {
      r.enviado += i.enviado;
      r.devolvido += i.devolvido;
      r.vendido += i.vendido;
      r.aberto += i.aberto;
    }
    r.itens.sort((a, b) => b.aberto - a.aberto || a.key.localeCompare(b.key));
  }
  return {
    remessas: [...remessas.values()].sort((a, b) => b.data.localeCompare(a.data)),
    semRemessaNoPeriodo: sem,
  };
}
