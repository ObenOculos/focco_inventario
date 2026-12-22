import type { PecaFocco } from '@/hooks/useFoccoPecasQuery';
import type { EstoqueOticas } from '@/hooks/useOticasEstoqueQuery';
import type { EstoqueExterno, EstoqueInterno } from '@/hooks/usePanoramaQuery';
import { ehOculos } from '@/lib/centralEstoque';
import type { EmpresaGrupo } from '@/lib/estoqueUnificado';
import { nomeCurto } from '@/lib/faturamentoFocco';

/**
 * Estoque parado (Fábio, 22/12/2026, ponto 6): cada peça em cada local com a data de cadastro,
 * a última venda NAQUELE local e quantos dias está sem vender.
 *
 * Três situações que o Fábio pediu para não misturar:
 *  - `vendeu`: há venda registrada; os dias contam dela.
 *  - `nunca`: nenhuma venda e o histórico cobre a vida inteira do produto (cadastro depois do
 *    início do histórico); os dias contam do cadastro.
 *  - `desconhecido`: nenhuma venda dentro do histórico, mas o produto é mais antigo que ele
 *    (ou não tem cadastro): não dá para dizer "nunca". Nas Óticas o histórico começa no
 *    primeiro mês baixado do SSótica.
 *
 * "Vendeu nesta mala" = o representante dono da mala é o vendedor da nota (no Ciclone a venda
 * dele baixa do depósito). "Vendeu no depósito" = qualquer venda da Focco daquela cor.
 */

export type SituacaoVenda = 'vendeu' | 'nunca' | 'desconhecido';

export interface ItemParado {
  /** `local|ref|cor`: chave estável para a marcação de promoção. */
  id: string;
  empresa: EmpresaGrupo;
  localId: string;
  local: string;
  ref: string;
  cor: string;
  nome: string;
  marca: string;
  tipo: string;
  unidades: number;
  custo: number;
  /** Preço de tabela por unidade (só Focco). */
  precoTabela: number | null;
  cadastro: string | null;
  /** AAAA-MM-DD (Focco) ou AAAA-MM (Óticas, precisão de mês). */
  ultimaVenda: string | null;
  situacao: SituacaoVenda;
  /** Dias sem venda (desde a última venda, ou desde o cadastro quando nunca vendeu). */
  dias: number | null;
}

const DIA = 86_400_000;
const hoje = () => new Date(new Date().toISOString().slice(0, 10)).getTime();
const diasDesde = (iso: string) =>
  Math.max(0, Math.floor((hoje() - new Date(iso).getTime()) / DIA));
/** Fim do mês "AAAA-MM": a venda pode ter sido no último dia, então conta o mínimo garantido. */
const fimDoMes = (mes: string) => {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
const igual = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

function situar(
  ultima: string | null,
  cadastro: string | null,
  desde: string | null
): Pick<ItemParado, 'situacao' | 'dias'> {
  if (ultima)
    return { situacao: 'vendeu', dias: diasDesde(ultima.length === 7 ? fimDoMes(ultima) : ultima) };
  if (cadastro && desde && cadastro >= desde)
    return { situacao: 'nunca', dias: diasDesde(cadastro) };
  return { situacao: 'desconhecido', dias: null };
}

export function montarParado(dados: {
  pecas?: PecaFocco[];
  vendasDesde?: string | null;
  deposito?: EstoqueInterno[];
  malas?: EstoqueExterno[];
  oticas?: EstoqueOticas;
}): ItemParado[] {
  const { pecas, vendasDesde, deposito, malas, oticas } = dados;
  const itens: ItemParado[] = [];
  const peca = new Map((pecas ?? []).map((p) => [p.codigo, p]));

  /** Última venda da cor; `vendedor` null = qualquer vendedor (o depósito). */
  const ultimaFocco = (ref: string, cor: string, vendedor: number | null) => {
    let max: string | null = null;
    for (const [c, v, dia] of peca.get(ref)?.vendas ?? []) {
      if (!igual(c, cor)) continue;
      if (vendedor !== null && v !== vendedor) continue;
      if (!max || dia > max) max = dia;
    }
    return max;
  };

  for (const l of deposito ?? []) {
    if (!ehOculos(l.tipo) || l.quantidade <= 0) continue;
    const ref = String(l.codigo_produto ?? '').trim();
    const cor = String(l.cor ?? '').trim();
    const p = peca.get(ref);
    const cadastro = p?.cadastro ?? null;
    const ultima = ultimaFocco(ref, cor, null);
    itens.push({
      id: `deposito|${ref}|${cor}`,
      empresa: 'focco',
      localId: 'deposito',
      local: 'Depósito',
      ref,
      cor,
      nome: l.nome_produto ?? p?.descricao ?? '',
      marca: (l.marca ?? '').toUpperCase(),
      tipo: (l.tipo ?? '').toUpperCase(),
      unidades: l.quantidade,
      custo: l.custo,
      precoTabela: l.quantidade ? l.valor / l.quantidade : null,
      cadastro,
      ultimaVenda: ultima,
      ...situar(ultima, cadastro, vendasDesde ?? null),
    });
  }

  for (const l of malas ?? []) {
    if (!ehOculos(l.tipo) || l.quantidade <= 0) continue;
    const ref = String(l.codigo_produto ?? '').trim();
    const cor = String(l.cor ?? '').trim();
    const p = peca.get(ref);
    const cadastro = p?.cadastro ?? null;
    const dono = l.terceiro_cod;
    const ultima = dono == null ? null : ultimaFocco(ref, cor, dono);
    itens.push({
      id: `mala:${dono ?? '?'}|${ref}|${cor}`,
      empresa: 'focco',
      localId: `mala:${dono ?? '?'}`,
      local: `Mala · ${nomeCurto(l.terceiro || `Terceiro ${dono ?? '?'}`)}`,
      ref,
      cor,
      nome: l.nome_produto ?? p?.descricao ?? '',
      marca: (l.marca ?? '').toUpperCase(),
      tipo: (l.tipo ?? '').toUpperCase(),
      unidades: l.quantidade,
      custo: l.custo,
      precoTabela: l.quantidade ? l.valor / l.quantidade : null,
      cadastro,
      ultimaVenda: ultima,
      ...situar(ultima, cadastro, vendasDesde ?? null),
    });
  }

  if (oticas) {
    const nomeLoja = new Map(oticas.lojas.map((l) => [l.codigo, l.nome]));
    for (const p of oticas.produtos) {
      for (const [cod, s] of Object.entries(p.lojas)) {
        const unidades = s.saldo - (s.negativo ?? 0);
        if (unidades <= 0 || !nomeLoja.has(cod)) continue;
        const ultima = oticas.ultima_venda?.[cod]?.[p.codigo] ?? null;
        itens.push({
          id: `otica:${cod}|${p.codigo}|`,
          empresa: 'oticas',
          localId: `otica:${cod}`,
          local: nomeLoja.get(cod) ?? cod,
          ref: p.nome,
          cor: '',
          nome: p.nome,
          marca: p.marca.toUpperCase(),
          tipo: p.grupo.toUpperCase(),
          unidades,
          custo: s.custo ?? 0,
          precoTabela: null,
          cadastro: null,
          ultimaVenda: ultima,
          // Sem data de cadastro no SSótica: sem venda no histórico é sempre "desconhecido".
          ...situar(ultima, null, null),
        });
      }
    }
  }
  return itens;
}

export const FAIXAS_PARADO = [
  { valor: '90', rotulo: '90 dias ou mais' },
  { valor: '180', rotulo: '180 dias ou mais' },
  { valor: '365', rotulo: '1 ano ou mais' },
  { valor: 'nunca', rotulo: 'Nunca vendeu no local' },
  { valor: 'desconhecido', rotulo: 'Sem venda no histórico' },
] as const;

export function casaFaixa(i: ItemParado, faixa: string | null) {
  if (!faixa) return true;
  if (faixa === 'nunca') return i.situacao === 'nunca';
  if (faixa === 'desconhecido') return i.situacao === 'desconhecido';
  return i.dias !== null && i.dias >= Number(faixa);
}

/** Mais dias sem venda primeiro; "desconhecido" no fim; empate pelo maior custo. */
export function ordemParado(a: ItemParado, b: ItemParado) {
  return (
    (b.dias ?? -1) - (a.dias ?? -1) || b.custo - a.custo || a.ref.localeCompare(b.ref, 'pt-BR')
  );
}

// ── Promoção ──────────────────────────────────────────────────────────────────

export interface ItemPromocao {
  id: string;
  local: string;
  localId: string;
  ref: string;
  cor: string;
  marca: string;
  /** Saldo no local quando foi marcado. */
  saldo: number;
  custoUnitario: number;
  precoTabela: number | null;
  /** Digitados (texto, para não brigar com o campo enquanto a pessoa escreve). */
  quantidade: string;
  preco: string;
}

/**
 * O rascunho antigo, do navegador. Desde 22/12/2026 a promoção mora em `promocao_itens` (ver
 * `usePromocaoItens`); o localStorage sobra para subir o que já estava marcado e para quando
 * a tabela ainda não existe no banco.
 */
const CHAVE = 'estoque-parado:promocao:v1';

export function lerRascunho(): Record<string, ItemPromocao> {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export function gravarRascunho(r: Record<string, ItemPromocao>) {
  try {
    localStorage.setItem(CHAVE, JSON.stringify(r));
  } catch {
    /* navegador sem espaço ou em modo privado: segue só na memória */
  }
}

export function apagarRascunhoLocal() {
  try {
    localStorage.removeItem(CHAVE);
  } catch {
    /* sem acesso ao localStorage: nada a apagar */
  }
}

export function paraPromocao(i: ItemParado): ItemPromocao {
  return {
    id: i.id,
    local: i.local,
    localId: i.localId,
    ref: i.ref,
    cor: i.cor,
    marca: i.marca,
    saldo: i.unidades,
    custoUnitario: i.unidades ? i.custo / i.unidades : 0,
    precoTabela: i.precoTabela,
    quantidade: String(i.unidades),
    preco: '',
  };
}

/** "12,50" ou "12.5" → 12.5; inválido ou ≤ 0 → null. */
export function lerDinheiro(t: string): number | null {
  const s = t
    .trim()
    .replace(/\./g, (m, i, all) => (all.includes(',') ? '' : m))
    .replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

export function lerQuantidade(t: string, max: number): number | null {
  if (!/^\d+$/.test(t.trim())) return null;
  const n = Number(t);
  return n >= 1 && n <= max ? n : null;
}
