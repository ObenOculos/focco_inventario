import { ehAcessorio, normalizarCodigoErp } from '@/lib/codigoErp';
import { calcularEsperado } from '@/lib/reconciliacao';
import type { MovimentoErp } from '@/hooks/useConsultaErpQuery';
import {
  NIVEIS,
  categoriaDa,
  type ComCategorias,
  type NivelCategoria,
} from '@/lib/categoriasProduto';

/**
 * Os três estoques de uma mala, peça por peça (pedido do Erick, 21/12/2026):
 *
 *  - **Sistema**: o saldo da mala no Ciclone agora.
 *  - **Teórico**: só as notas — remessa − venda − retorno, desde a mala vazia na 1ª venda
 *    (o "Desde a 1ª venda" da Ficha da mala) até hoje. Usa `calcularEsperado`, a fórmula
 *    única da conferência, com âncora zero.
 *  - **Inventário**: a última contagem APROVADA, mais o que as notas mexeram DEPOIS dela.
 *    Sem esse acerto, uma remessa feita depois da contagem viraria falta que não existe;
 *    com ele, Inventário − Teórico é exatamente o saldo da ficha na data da contagem.
 */

export interface TresNumeros {
  sistema: number;
  teorico: number;
  /** `null` quando o representante não tem contagem aprovada. */
  inventario: number | null;
}

export interface PecaTres extends TresNumeros, ComCategorias {
  chave: string;
  codigo: string;
  nome: string;
}

/**
 * Um nó da abertura, nas categorias do sistema (Erick, 21/12/2026: "usar as categorias que
 * existem no sistema"): Marca › Tipo › Subtipo › Grupo, e as peças embaixo do grupo.
 */
export interface NoTres extends TresNumeros {
  /** Caminho até aqui, único na árvore: "OBEN›ACETATO". */
  chave: string;
  nivel: NivelCategoria;
  valor: string;
  filhos: NoTres[];
  /** Só no último nível (Grupo). */
  pecas: PecaTres[];
}

/** O que entra de cada fonte, já recortado para UM representante. */
export interface FontesDaMala {
  /** Saldo do Ciclone (nível produto), só óculos. */
  sistema: (ComCategorias & {
    codigo_auxiliar?: string;
    quantidade: number;
    nome_produto?: string | null;
  })[];
  /** Linhas da contagem aprovada (`quantidade_b`), ou `null` sem contagem aprovada. */
  contagem:
    | (ComCategorias & {
        codigo_auxiliar: string;
        quantidade_b: number;
        nome_produto: string;
      })[]
    | null;
  /** Notas da 1ª venda até a contagem (ou até hoje, sem contagem). */
  antes: MovimentoErp[];
  /** Notas do dia seguinte à contagem até hoje. Vazio sem contagem. */
  depois: MovimentoErp[];
  /** Categorias de códigos que só aparecem nas notas (catálogo). */
  categoriasDoCatalogo: (chave: string) => ComCategorias | undefined;
}

const liquido = (m: MovimentoErp | undefined) =>
  m ? calcularEsperado(0, m.remessa, m.venda, m.retorno ?? 0) : 0;

// Caixa alta: o Ciclone tem "OBEN" e "Oben" para a mesma coisa (ver `marcaDe` do estoque).
const limpo = (m: string | null | undefined) => (m ? m.trim().toUpperCase() : '');

/** Preenche só as categorias que a peça ainda não tem: a primeira fonte que sabe, vence. */
function completar(p: PecaTres, de: ComCategorias | undefined) {
  if (!de) return;
  for (const { chave } of NIVEIS) if (!p[chave]) p[chave] = limpo(de[chave]) || null;
}

export function tresEstoquesDaMala(f: FontesDaMala): PecaTres[] {
  const pecas = new Map<string, PecaTres>();
  const temContagem = f.contagem !== null;
  const peca = (codigo: string) => {
    const chave = normalizarCodigoErp(codigo);
    let p = pecas.get(chave);
    if (!p) {
      p = {
        chave,
        codigo,
        nome: '',
        marca: null,
        tipo: null,
        subtipo: null,
        grupo: null,
        sistema: 0,
        teorico: 0,
        inventario: temContagem ? 0 : null,
      };
      pecas.set(chave, p);
    }
    return p;
  };

  for (const s of f.sistema) {
    if (!s.codigo_auxiliar || ehAcessorio(s.codigo_auxiliar)) continue;
    const p = peca(s.codigo_auxiliar);
    p.sistema += s.quantidade;
    completar(p, s);
    p.nome ||= s.nome_produto ?? '';
  }
  for (const c of f.contagem ?? []) {
    if (ehAcessorio(c.codigo_auxiliar) || c.quantidade_b === 0) continue;
    const p = peca(c.codigo_auxiliar);
    p.inventario = (p.inventario ?? 0) + c.quantidade_b;
    completar(p, c);
    p.nome ||= c.nome_produto;
  }
  const antes = new Map(f.antes.map((m) => [m.key, m] as const));
  const depois = new Map(f.depois.map((m) => [m.key, m] as const));
  for (const m of [...f.antes, ...f.depois]) {
    if (ehAcessorio(m.codigo_auxiliar)) continue;
    const p = peca(m.codigo_auxiliar);
    p.nome ||= m.nome;
  }
  for (const p of pecas.values()) {
    const a = antes.get(p.chave);
    const d = depois.get(p.chave);
    p.teorico = liquido(a) + liquido(d);
    if (p.inventario !== null) p.inventario += liquido(d);
    completar(p, f.categoriasDoCatalogo(p.chave));
  }
  // A peça que circulou e zerou nas três colunas não diz nada nesta tabela.
  return [...pecas.values()].filter(
    (p) => p.sistema !== 0 || p.teorico !== 0 || (p.inventario ?? 0) !== 0
  );
}

export function somarTres(pecas: readonly TresNumeros[], temContagem: boolean): TresNumeros {
  return pecas.reduce<TresNumeros>(
    (t, p) => ({
      sistema: t.sistema + p.sistema,
      teorico: t.teorico + p.teorico,
      inventario: t.inventario === null ? null : t.inventario + (p.inventario ?? 0),
    }),
    { sistema: 0, teorico: 0, inventario: temContagem ? 0 : null }
  );
}

const maiorDiferenca = (p: TresNumeros) =>
  Math.max(Math.abs(p.sistema - p.teorico), Math.abs((p.inventario ?? p.teorico) - p.teorico));

/**
 * A árvore Marca › Tipo › Subtipo › Grupo. Em cada nível, o que tem mais unidades
 * teóricas primeiro; as peças do grupo, da maior diferença para a menor — é o que se
 * procura ao abrir.
 */
export function arvoreTres(
  pecas: readonly PecaTres[],
  temContagem: boolean,
  nivel = 0,
  prefixo = ''
): NoTres[] {
  const chaveNivel = NIVEIS[nivel].chave;
  const grupos = new Map<string, PecaTres[]>();
  for (const p of pecas) {
    const v = categoriaDa(p, chaveNivel);
    grupos.set(v, [...(grupos.get(v) ?? []), p]);
  }
  const ultimo = nivel === NIVEIS.length - 1;
  return [...grupos.entries()]
    .map(([valor, ps]) => {
      const chave = prefixo ? `${prefixo}›${valor}` : valor;
      return {
        chave,
        nivel: chaveNivel,
        valor,
        ...somarTres(ps, temContagem),
        filhos: ultimo ? [] : arvoreTres(ps, temContagem, nivel + 1, chave),
        pecas: ultimo
          ? [...ps].sort((a, b) => maiorDiferenca(b) - maiorDiferenca(a) || b.teorico - a.teorico)
          : [],
      };
    })
    .sort((a, b) => b.teorico - a.teorico || b.sistema - a.sistema);
}
