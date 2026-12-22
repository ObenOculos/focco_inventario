import type { EstoqueExterno, EstoqueInterno } from '@/hooks/usePanoramaQuery';
import { ehOculos } from '@/lib/centralEstoque';
import {
  ID_DEPOSITO,
  ID_MALAS,
  type EmpresaGrupo,
  type LinhaEstoque,
  type LocalEstoque,
} from '@/lib/estoqueUnificado';
import { nomeCurto } from '@/lib/faturamentoFocco';

/**
 * "Localizar produto" (Fábio, 22/12/2026, ponto 2): digitar uma referência ou um tipo e ver,
 * numa consulta só, TODOS os locais onde há saldo — depósito, cada mala, cada ótica, a Power.
 *
 * A Focco vem por referência + COR (o grão em que se repõe e se conta), lida das consultas por
 * produto do depósito e das malas. Óticas e Power vêm da lista unificada da Visão geral: o
 * SSótica não tem cor separada e a Power só tem custo por grupo de lente.
 *
 * Sem React: a tela só filtra e agrupa o que sai daqui.
 */

export interface LinhaLocalizada {
  empresa: EmpresaGrupo;
  /** Id do local na lista unificada; nas malas, `focco-malas:<código do dono>`. */
  localId: string;
  /** "Depósito", "Mala · Sidcley", "Crateús", "Lentes". */
  local: string;
  /** Referência (modelo). Na Power, o grupo de lente. */
  ref: string;
  /** Cor da grade; '' quando a fonte não separa cor. */
  cor: string;
  nome: string;
  marca: string;
  tipo: string;
  unidades: number;
  custo: number;
}

const maiusculo = (t: string | null | undefined) => (t ?? '').trim().toUpperCase();

/** Cor como o Ciclone escreve, sem a sentinela `COR` dos itens sem grade. */
function corDe(cor: string | number | null | undefined, auxiliar: string | undefined, ref: string) {
  const c = String(cor ?? '').trim();
  if (c && c.toUpperCase() !== 'COR') return c;
  // Sem cor no campo: o código auxiliar é "REF COR" — o que sobra depois da referência.
  const aux = (auxiliar ?? '').trim();
  return aux.toUpperCase().startsWith(ref.toUpperCase()) ? aux.slice(ref.length).trim() : '';
}

export function montarLocalizacao(dados: {
  depositoPorProduto?: EstoqueInterno[];
  malasPorProduto?: EstoqueExterno[];
  linhas: LinhaEstoque[];
  locais: LocalEstoque[];
}): LinhaLocalizada[] {
  const { depositoPorProduto, malasPorProduto, linhas, locais } = dados;
  const nomeLocal = new Map(locais.map((l) => [l.id, l.nome]));
  const empresaLocal = new Map(locais.map((l) => [l.id, l.empresa]));
  const saida: LinhaLocalizada[] = [];

  // Focco por cor quando as consultas por produto chegaram; senão, cai na lista unificada
  // (por referência) — a busca funciona desde o primeiro segundo, a cor aparece depois.
  const focoPorCor = !!depositoPorProduto && !!malasPorProduto;

  if (focoPorCor) {
    for (const l of depositoPorProduto) {
      if (!ehOculos(l.tipo) || !l.quantidade) continue;
      const ref = String(l.codigo_produto ?? '').trim();
      saida.push({
        empresa: 'focco',
        localId: ID_DEPOSITO,
        local: 'Depósito',
        ref,
        cor: corDe(l.cor, l.codigo_auxiliar, ref),
        nome: l.nome_produto ?? '',
        marca: maiusculo(l.marca) || 'SEM MARCA',
        tipo: maiusculo(l.tipo),
        unidades: l.quantidade,
        custo: l.custo,
      });
    }
    for (const l of malasPorProduto) {
      if (!ehOculos(l.tipo) || !l.quantidade) continue;
      const ref = String(l.codigo_produto ?? '').trim();
      saida.push({
        empresa: 'focco',
        localId: `${ID_MALAS}:${l.terceiro_cod ?? '?'}`,
        local: `Mala · ${nomeCurto(l.terceiro || `Terceiro ${l.terceiro_cod ?? '?'}`)}`,
        ref,
        cor: corDe(l.cor, l.codigo_auxiliar, ref),
        nome: l.nome_produto ?? '',
        marca: maiusculo(l.marca) || 'SEM MARCA',
        tipo: maiusculo(l.tipo),
        unidades: l.quantidade,
        custo: l.custo,
      });
    }
  }

  for (const l of linhas) {
    const empresa = empresaLocal.get(l.local);
    if (!empresa || !l.ref) continue;
    if (empresa === 'focco' && focoPorCor) continue;
    const ehMala = l.local === ID_MALAS;
    saida.push({
      empresa,
      localId: ehMala ? `${ID_MALAS}:${l.subCodigo ?? '?'}` : l.local,
      local: ehMala ? `Mala · ${nomeCurto(l.sub ?? '')}` : (nomeLocal.get(l.local) ?? l.local),
      ref: l.ref,
      cor: '',
      nome: l.nome,
      marca: l.marca,
      tipo: l.tipo,
      unidades: l.unidades,
      custo: l.custo,
    });
  }
  return saida;
}

/** Sem acento e minúsculo: "Óculos" acha "oculos" e vice-versa. */
export const dobrar = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const compacto = (s: string) => dobrar(s).replace(/[^a-z0-9]/g, '');

/**
 * A busca do Fábio: cada palavra tem de aparecer em algum campo ("oben solar crateus"), e a
 * referência casa também sem espaço nem traço ("ob1108c2" acha "OB1108 C2"). "solar",
 * "armação" e "receituário" acham o TIPO, que o Ciclone escreve "OCULOS SOLAR".
 */
export function casaBusca(l: LinhaLocalizada, termo: string): boolean {
  const palavras = dobrar(termo).split(/\s+/).filter(Boolean);
  if (palavras.length === 0) return true;
  const tipo = dobrar(l.tipo);
  const apelidos = tipo.includes('solar')
    ? 'solar sol oculos de sol solares'
    : tipo.includes('receitu') || tipo.includes('armac')
      ? 'armacao armacoes receituario grau'
      : tipo.includes('acess')
        ? 'acessorio acessorios'
        : '';
  const palheiro = dobrar([l.ref, l.cor, l.nome, l.marca, l.tipo, l.local, apelidos].join(' '));
  if (palavras.every((p) => palheiro.includes(p))) return true;
  const c = compacto(termo);
  return c.length >= 3 && compacto(`${l.ref}${l.cor}`).includes(c);
}

export interface ReferenciaLocalizada {
  chave: string;
  empresa: EmpresaGrupo;
  ref: string;
  nome: string;
  marca: string;
  tipo: string;
  unidades: number;
  custo: number;
  /** Locais com saldo POSITIVO — o "onde tem" que o Fábio quer ver. */
  locaisComSaldo: number;
  linhas: LinhaLocalizada[];
}

/** Agrupa por referência dentro da empresa; dentro, local com mais unidades primeiro. */
export function agruparPorReferencia(linhas: LinhaLocalizada[]): ReferenciaLocalizada[] {
  const por = new Map<string, ReferenciaLocalizada>();
  for (const l of linhas) {
    const chave = `${l.empresa}|${l.ref}`;
    let r = por.get(chave);
    if (!r) {
      r = {
        chave,
        empresa: l.empresa,
        ref: l.ref,
        nome: l.nome,
        marca: l.marca,
        tipo: l.tipo,
        unidades: 0,
        custo: 0,
        locaisComSaldo: 0,
        linhas: [],
      };
      por.set(chave, r);
    }
    r.unidades += l.unidades;
    r.custo += l.custo;
    r.linhas.push(l);
  }
  for (const r of por.values()) {
    r.linhas.sort(
      (a, b) =>
        b.unidades - a.unidades ||
        a.local.localeCompare(b.local, 'pt-BR') ||
        a.cor.localeCompare(b.cor, 'pt-BR')
    );
    r.locaisComSaldo = new Set(r.linhas.filter((l) => l.unidades > 0).map((l) => l.localId)).size;
  }
  return [...por.values()].sort(
    (a, b) => b.locaisComSaldo - a.locaisComSaldo || b.unidades - a.unidades
  );
}
