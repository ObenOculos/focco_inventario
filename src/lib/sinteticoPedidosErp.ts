import type { PedidoIndexado } from './filtrosPedidosErp';
import { normalizarCodigoErp } from './codigoErp';
import { ehBloco50, unidadesQueContam } from './movimentoPedidosErp';

/**
 * O Sintético da Consulta ao ERP: movimento → tipo de pedido → documento, com uma coluna por
 * marca. É o desenho da "A conta" da mala (`DreDaMala`) sem "deveria ter" nem diferença: aqui
 * não há contagem para comparar, só o que o Ciclone registrou.
 */

/** Uma medida no total e por marca. */
export interface Medida {
  total: number;
  marca: Map<string, number>;
}

export interface Medidas {
  unidades: Medida;
  /** Códigos auxiliares distintos. Não soma entre linhas: a mesma peça vem em várias. */
  pecas: Medida;
  valor: number;
}

export interface DocumentoErp extends Medidas {
  chave: string;
  itens: PedidoIndexado[];
  bloco50: boolean;
  cancelada: boolean;
}

export interface TipoSintetico extends Medidas {
  chave: string;
  rotulo: string;
  documentos: DocumentoErp[];
}

export interface MovimentoSintetico extends Medidas {
  chave: string;
  rotulo: string;
  nDocumentos: number;
  tipos: TipoSintetico[];
}

export interface Sintetico {
  marcas: string[];
  movimentos: MovimentoSintetico[];
  /** Unidades de bloco 50% deixadas fora da soma. */
  unidadesBloco50: number;
}

const SEM_MARCA = '(sem marca)';
const marcaDe = (l: PedidoIndexado) => l.marca || SEM_MARCA;

/** Na ordem da conta da mala; o resto vem depois, do maior para o menor. */
const ORDEM = ['REMESSA', 'VENDA', 'RETORNO DE REMESSA'];

/** Venda de outro vendedor a cliente da carteira do consultado: não é venda dele. */
const DE_OUTRO = 'resp. do cliente';

function medir(itens: PedidoIndexado[]): Medidas {
  const unidades: Medida = { total: 0, marca: new Map() };
  const vistos = new Map<string, Set<string>>();
  const todos = new Set<string>();
  let valor = 0;
  for (const l of itens) {
    const m = marcaDe(l);
    const q = unidadesQueContam(l);
    unidades.total += q;
    unidades.marca.set(m, (unidades.marca.get(m) ?? 0) + q);
    valor += Number(l.valor_liquido) || 0;
    const codigo = normalizarCodigoErp(l.codigo_auxiliar) || String(l.produto_cod ?? '');
    todos.add(codigo);
    const daMarca = vistos.get(m) ?? new Set<string>();
    daMarca.add(codigo);
    vistos.set(m, daMarca);
  }
  return {
    unidades,
    pecas: { total: todos.size, marca: new Map([...vistos].map(([m, s]) => [m, s.size])) },
    valor,
  };
}

function agrupar(
  itens: PedidoIndexado[],
  chaveDe: (l: PedidoIndexado) => string
): [string, PedidoIndexado[]][] {
  const mapa = new Map<string, PedidoIndexado[]>();
  for (const l of itens) {
    const chave = chaveDe(l);
    const atual = mapa.get(chave);
    if (atual) atual.push(l);
    else mapa.set(chave, [l]);
  }
  return [...mapa];
}

export function montarSintetico(linhas: PedidoIndexado[]): Sintetico {
  const movimentos = agrupar(
    linhas,
    (l) => `${l._movimento}|${l.papel_vendedor === DE_OUTRO ? 'outro' : ''}`
  ).map(([chave, doMovimento]): MovimentoSintetico => {
    const [nome, outro] = chave.split('|');
    const tipos = agrupar(doMovimento, (l) => l._tipo).map(([tipo, doTipo]): TipoSintetico => ({
      chave: `${chave}|${tipo}`,
      rotulo: doTipo[0].tipo_pedido_desc || 'Sem pedido (nota de entrada)',
      ...medir(doTipo),
      // O número da nota se repete entre empresas e séries, e no retorno entre representantes.
      documentos: agrupar(
        doTipo,
        (l) => `${l.empresa}|${l.numero_nota}|${l.serie_nota}|${l.cliente_nome}`
      )
        .map(([nota, itens]) => ({
          chave: `${chave}|${tipo}|${nota}`,
          itens,
          bloco50: itens.some(ehBloco50),
          cancelada: itens[0].nota_situacao_cod === 'C',
          ...medir(itens),
        }))
        .sort((a, b) =>
          (b.itens[0].nota_movimento ?? '').localeCompare(a.itens[0].nota_movimento ?? '')
        ),
    }));
    tipos.sort((a, b) => b.valor - a.valor);
    return {
      chave,
      rotulo: `${nome || 'SEM CLASSIFICAÇÃO'}${outro ? ' · de outro vendedor, cliente da carteira' : ''}`,
      nDocumentos: tipos.reduce((s, t) => s + t.documentos.length, 0),
      tipos,
      ...medir(doMovimento),
    };
  });

  const posicao = (m: MovimentoSintetico) => {
    const i = ORDEM.indexOf(m.chave.split('|')[0]);
    return i === -1 ? ORDEM.length : i;
  };
  movimentos.sort(
    (a, b) =>
      posicao(a) - posicao(b) ||
      (posicao(a) < ORDEM.length ? a.chave.localeCompare(b.chave) : b.valor - a.valor)
  );

  const geral = medir(linhas);
  return {
    movimentos,
    marcas: [...geral.unidades.marca].sort((a, b) => b[1] - a[1]).map(([m]) => m),
    unidadesBloco50: linhas.reduce(
      (s, l) => s + (ehBloco50(l) ? Number(l.quantidade) || 0 : 0),
      0
    ),
  };
}
