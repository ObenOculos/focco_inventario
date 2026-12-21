/**
 * Central do estoque — a visão do gestor sobre as malas, numa página só.
 *
 * Esta camada é pura: recebe o que as consultas já trazem (saldo do ERP por terceiro,
 * contagem aprovada por vendedor, fila de aprovação, cadastro) e devolve uma linha por
 * mala com o PRÓXIMO PASSO já decidido. A tela só desenha. Separar assim é o que deixa
 * a regra ser validada contra os números reais sem abrir o navegador.
 */

import { parseISO } from 'date-fns';
import {
  pecas,
  pecasEUnidades,
  RECORTE_PADRAO,
  selecaoInicial,
  semRuido,
  temNaMala,
  type Reposicao,
} from '@/lib/reposicaoMala';
import { LOJAS } from '@/lib/gerarXmlCiclone';
import type { EstoqueExterno, EstoqueInterno } from '@/hooks/usePanoramaQuery';

/**
 * A loja que paga a reposição e serve de saldo para o acerto. A mesma que a aba
 * Reposição abre por padrão — se divergissem, o quadro diria um número e o clique em
 * "Repor" mostraria outro.
 */
export const LOJA_PADRAO: number = LOJAS[LOJAS.length - 1].codigo;

/** Dias desde a contagem a partir dos quais a mala pede atenção / está vencida. */
export const DIAS_ATENCAO = 30;
// 60, e não 90: pedido do Fábio (2026-12-04) — avisar já quem entra no segundo mês sem contar.
export const DIAS_VENCIDA = 60;

/**
 * O estoque do grupo é de ÓCULOS. Estojo e flanela somam ~66 mil peças no depósito —
 * mais que os próprios óculos — e misturá-los faria o cartão contar brinde como produto.
 */
export function ehOculos(tipo: string | null | undefined): boolean {
  return (tipo ?? '').toUpperCase().startsWith('OCULOS');
}

/**
 * Óculos da Focco por local: cada loja, as malas e o total a custo. Mora aqui porque o
 * cartão da Focco e o resumo da aba Geral mostram o mesmo número e não podem divergir.
 */
export function resumirEstoqueFocco(
  interno: Pick<EstoqueInterno, 'tipo' | 'empresa' | 'quantidade' | 'custo' | 'valor'>[],
  externo: Pick<EstoqueExterno, 'tipo' | 'quantidade' | 'custo' | 'valor' | 'terceiro_cod'>[]
) {
  // Só a loja 2: a 1 é o sistema antigo (só consulta) e o gateway já não manda o saldo dela.
  // Se um dia mandar, ela aparece como coluna própria (abaixo): a soma não esconde nada.
  const porLoja = new Map<number, { quantidade: number; custo: number }>([
    [LOJA_PADRAO, { quantidade: 0, custo: 0 }],
  ]);
  let custo = 0;
  // Preço de tabela do cadastro: a coluna "preço de venda" do resumo.
  let venda = 0;
  for (const l of interno) {
    if (!ehOculos(l.tipo)) continue;
    const loja = porLoja.get(l.empresa) ?? { quantidade: 0, custo: 0 };
    loja.quantidade += l.quantidade;
    loja.custo += l.custo;
    porLoja.set(l.empresa, loja);
    custo += l.custo;
    venda += l.valor;
  }
  let malas = 0;
  let custoMalas = 0;
  const quais = new Set<number>();
  for (const l of externo) {
    if (!ehOculos(l.tipo)) continue;
    malas += l.quantidade;
    custoMalas += l.custo;
    custo += l.custo;
    venda += l.valor;
    if (l.terceiro_cod !== null && l.quantidade > 0) quais.add(l.terceiro_cod);
  }
  const lojas = [...porLoja.entries()].map(([codigo, l]) => ({
    codigo,
    rotulo: LOJAS.find((x) => x.codigo === codigo)?.nome ?? `Loja ${codigo}`,
    quantidade: l.quantidade,
    custo: l.custo,
  }));
  const naLoja = lojas.reduce((s, l) => s + l.quantidade, 0);
  return {
    lojas,
    malas,
    custoMalas,
    quantasMalas: quais.size,
    total: naLoja + malas,
    custo,
    venda,
  };
}

export type PassoMala = 'aprovar' | 'contar' | 'em-dia';

export const ROTULO_PASSO: Record<PassoMala, string> = {
  aprovar: 'Aprovar contagem',
  contar: 'Pedir contagem',
  'em-dia': 'Em dia',
};

export type IdadeContagem = 'recente' | 'atencao' | 'vencida' | 'nunca';

export interface VendedorDaCentral {
  codigo_vendedor: string | null;
  nome: string;
  ativo: boolean;
  telefone: string | null;
}

/** Última contagem APROVADA de um vendedor, já somada. */
export interface ContagemAprovada {
  codigo_vendedor: string;
  inventario_id: string;
  data_inventario: string;
  quantidade: number;
  /** Referências diferentes: a variedade da mala, sem contar cor. */
  referencias: number;
}

export interface ContagemAguardando {
  id: string;
  codigo_vendedor: string;
  data_inventario: string;
  status: 'pendente' | 'revisao';
  itens_contados: number;
}

export interface LinhaMala {
  codigo_vendedor: string;
  nome: string;
  telefone: string | null;
  contado: number | null;
  /** Referências diferentes na última contagem aprovada. */
  referencias: number | null;
  dataContagem: string | null;
  diasDesdeContagem: number | null;
  idade: IdadeContagem;
  /** Inventário da última contagem aprovada — é o que a Reposição usa como "tem na mala". */
  inventarioAprovado: string | null;
  /** A contagem mais antiga ainda à espera do gerente. */
  aguardando: ContagemAguardando | null;
  passo: PassoMala;
}

export interface ResumoCentral {
  malas: LinhaMala[];
}

const UM_DIA = 24 * 60 * 60 * 1000;

function diasDesde(iso: string, hoje: Date): number {
  return Math.max(0, Math.floor((hoje.getTime() - parseISO(iso).getTime()) / UM_DIA));
}

function idadeDe(dias: number | null): IdadeContagem {
  if (dias === null) return 'nunca';
  if (dias <= DIAS_ATENCAO) return 'recente';
  if (dias <= DIAS_VENCIDA) return 'atencao';
  return 'vencida';
}

/**
 * A ordem das regras é a ordem do que o gestor precisa fazer primeiro:
 *
 *   1. Contagem esperando aprovação — sem aprovar, a contagem nova nem entra na conta.
 *   2. Contagem vencida ou inexistente — qualquer conta seria contra um número que já
 *      não descreve a mala.
 *   3. Em dia.
 *
 * O saldo do ERP NÃO decide nada aqui (decisão do Erick, 2026-12-03): a conferência é
 * contagem, remessa e venda. O retorno de remessa não é controlado pelo app, então o
 * saldo do ERP por terceiro não fecha com a mala e só gerava alarme falso.
 */
function decidirPasso(aguardando: ContagemAguardando | null, idade: IdadeContagem): PassoMala {
  if (aguardando) return 'aprovar';
  if (idade === 'vencida' || idade === 'nunca') return 'contar';
  return 'em-dia';
}

const PRIORIDADE: Record<PassoMala, number> = { aprovar: 0, contar: 1, 'em-dia': 2 };

export function montarCentral(
  vendedores: VendedorDaCentral[],
  contagens: ContagemAprovada[],
  aguardando: ContagemAguardando[],
  hoje: Date = new Date()
): ResumoCentral {
  const contagemPor = new Map(contagens.map((c) => [c.codigo_vendedor, c]));
  // A fila já vem do mais antigo para o mais novo; o primeiro de cada vendedor é o que
  // espera há mais tempo.
  const aguardandoPor = new Map<string, ContagemAguardando>();
  for (const a of aguardando) {
    if (!aguardandoPor.has(a.codigo_vendedor)) aguardandoPor.set(a.codigo_vendedor, a);
  }

  const malas: LinhaMala[] = [];

  for (const v of vendedores) {
    // Sem código não há como casar a contagem nem buscar a venda — o cadastro de
    // Vendedores é onde isso se corrige, não aqui.
    if (!v.ativo || !v.codigo_vendedor) continue;
    const c = contagemPor.get(v.codigo_vendedor) ?? null;
    const dias = c ? diasDesde(c.data_inventario, hoje) : null;
    const idade = idadeDe(dias);
    const contado = c ? c.quantidade : null;
    const ag = aguardandoPor.get(v.codigo_vendedor) ?? null;

    malas.push({
      codigo_vendedor: v.codigo_vendedor,
      nome: v.nome,
      telefone: v.telefone,
      contado,
      referencias: c?.referencias ?? null,
      dataContagem: c?.data_inventario ?? null,
      diasDesdeContagem: dias,
      idade,
      inventarioAprovado: c?.inventario_id ?? null,
      aguardando: ag,
      passo: decidirPasso(ag, idade),
    });
  }

  malas.sort(
    (a, b) =>
      PRIORIDADE[a.passo] - PRIORIDADE[b.passo] ||
      (b.contado ?? 0) - (a.contado ?? 0) ||
      a.nome.localeCompare(b.nome, 'pt-BR')
  );

  return { malas };
}

/**
 * Última contagem aprovada por vendedor, a partir das linhas da RPC
 * `estoque_inventariado` (uma por vendedor × produto).
 *
 * A RPC já escolhe a contagem certa de cada vendedor; aqui só se soma. O inventário
 * guardado é o da data mais recente, porque a Reposição trabalha sobre UM inventário.
 *
 * Só óculos, como o lado do ERP — senão um estojo contado viraria "diferença". Produto
 * sem cadastro (`tipo` nulo) entra: foi contado, e sumir com ele esconderia a peça.
 */
export function somarContagens(
  linhas: {
    codigo_vendedor: string;
    inventario_id: string;
    data_inventario: string;
    quantidade: number;
    tipo?: string | null;
    codigo_produto?: string | number | null;
    codigo_auxiliar?: string;
  }[]
): ContagemAprovada[] {
  const por = new Map<string, ContagemAprovada>();
  const referencias = new Map<string, Set<string>>();
  for (const l of linhas) {
    const quantidade = l.tipo && !ehOculos(l.tipo) ? 0 : l.quantidade;
    if (quantidade > 0) {
      const vistas = referencias.get(l.codigo_vendedor) ?? new Set<string>();
      // Peça fora do catálogo vem sem código do produto; o auxiliar é "REFERENCIA COR".
      vistas.add(String(l.codigo_produto ?? l.codigo_auxiliar?.split(' ')[0] ?? ''));
      referencias.set(l.codigo_vendedor, vistas);
    }
    const atual = por.get(l.codigo_vendedor);
    if (!atual) {
      por.set(l.codigo_vendedor, {
        codigo_vendedor: l.codigo_vendedor,
        inventario_id: l.inventario_id,
        data_inventario: l.data_inventario,
        quantidade,
        referencias: 0,
      });
      continue;
    }
    atual.quantidade += quantidade;
    if (l.data_inventario > atual.data_inventario) {
      atual.inventario_id = l.inventario_id;
      atual.data_inventario = l.data_inventario;
    }
  }
  for (const c of por.values()) c.referencias = referencias.get(c.codigo_vendedor)?.size ?? 0;
  return [...por.values()];
}

/**
 * Link de WhatsApp com a mensagem escrita. O app não tem canal próprio com o vendedor, e o
 * WhatsApp é onde essa conversa já acontece. `null` sem telefone utilizável.
 */
export function linkWhatsapp(telefone: string | null, texto: string): string | null {
  const digitos = (telefone ?? '').replace(/\D/g, '');
  if (digitos.length < 10) return null;
  const numero = digitos.length <= 11 ? `55${digitos}` : digitos;
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

export function linkPedirContagem(telefone: string | null, nome: string): string | null {
  const primeiroNome = nome.split(' ')[0];
  return linkWhatsapp(
    telefone,
    `Olá, ${primeiroNome}! Pode fazer a contagem da sua mala no OPTISTOCK quando puder? Obrigado.`
  );
}

/**
 * Falta e sobra da mala, a partir da MESMA conta da Reposição — venda de 30 dias, base
 * na contagem, loja 2. Usar `montarReposicao` aqui, e não uma soma própria, é o que faz
 * o número do quadro bater com o que aparece ao clicar em "Repor a mala".
 */
export interface GiroMala {
  /** Óculos vendidos pela mala em 30 dias (tipos de venda padrão). */
  vendeu: number;
  /** O que a mala tem pela contagem, já sem acessório nem cor inativa. */
  tem: number;
  /** UNIDADES do pedido pronto: as que a loja tem para mandar. */
  repor: number;
  /** PEÇAS (produtos distintos) do pedido pronto — "Repor 1 peça (2 unidades)". */
  reporPecas: number;
  /** Peças que a venda pede mas a loja não tem — viram pergunta de compra, não remessa. */
  semSaldo: number;
  /** Quantos meses de venda o que está na mala cobre. `null` sem venda. */
  meses: number | null;
  /** Tem peça na mala e não vendeu nada em 30 dias. */
  semVenda: boolean;
}

export function giroDaMala(reposicao: Reposicao): GiroMala {
  const base = semRuido(reposicao.linhas, RECORTE_PADRAO);
  let vendeu = 0;
  let tem = 0;
  let semSaldo = 0;
  for (const l of base) {
    vendeu += l.vendeu;
    tem += temNaMala(l, 'inventario');
    if (l.situacao === 'sem-saldo') semSaldo += l.sugestao;
  }
  let repor = 0;
  // `linhas`, não `base`: é exatamente a seleção com que a Reposição abre.
  const selecao = selecaoInicial(reposicao.linhas);
  for (const q of selecao.values()) repor += q;
  return {
    vendeu,
    tem,
    repor,
    reporPecas: selecao.size,
    semSaldo,
    meses: vendeu > 0 ? tem / vendeu : null,
    semVenda: vendeu === 0 && tem > 0,
  };
}

/**
 * O ciclo mensal da mala em três etapas, na ordem em que precisam acontecer:
 *
 *   1. Contar   — o representante conta a mala no app.
 *   2. Conferir — o gerente confere peça a peça e aprova a contagem.
 *   3. Repor    — nova remessa pela venda do mês (XML).
 *
 * Repor antes de aprovar usaria a contagem velha como "tem na mala". Por isso só uma
 * etapa fica "agora" — a primeira que não está feita.
 */
export type EtapaCiclo = 'contar' | 'aprovar' | 'repor';
export type EstadoEtapa = 'feita' | 'agora' | 'depois';

export interface PassoDoCiclo {
  etapa: EtapaCiclo;
  estado: EstadoEtapa;
  /** Uma linha, em português de gente: o que está acontecendo nesta etapa. */
  texto: string;
  /** A etapa está feita, mas pede atenção (contagem envelhecendo). */
  atencao?: boolean;
}

export function cicloDaMala(m: LinhaMala, giro: GiroMala | undefined): PassoDoCiclo[] {
  const dias = m.diasDesdeContagem;
  const contarFeito = !!m.aguardando || (dias !== null && dias <= DIAS_VENCIDA);
  const contar = {
    feito: contarFeito,
    texto: m.aguardando
      ? `Contagem nova em ${formatarDia(m.aguardando.data_inventario)}`
      : dias === null
        ? 'Nunca contou a mala no app'
        : `Contou há ${dias} ${dias === 1 ? 'dia' : 'dias'}`,
    atencao: !m.aguardando && dias !== null && dias > DIAS_ATENCAO,
  };

  const aprovar = {
    feito: !m.aguardando && !!m.inventarioAprovado,
    texto: m.aguardando
      ? `${pecas(m.aguardando.itens_contados)} esperando você`
      : m.inventarioAprovado
        ? 'Nada esperando aprovação'
        : 'Nenhuma contagem aprovada ainda',
  };

  const repor = {
    feito: !!giro && giro.repor === 0,
    texto: !m.inventarioAprovado
      ? 'Precisa de uma contagem aprovada'
      : !giro
        ? 'Calculando pela venda…'
        : giro.repor > 0
          ? `${pecasEUnidades(giro.reporPecas, giro.repor)} pela venda de 30 dias`
          : 'Nada a repor pela venda do mês',
  };

  const ordem: [EtapaCiclo, { feito: boolean; texto: string; atencao?: boolean }][] = [
    ['contar', contar],
    ['aprovar', aprovar],
    ['repor', repor],
  ];
  const atual = ordem.findIndex(([, e]) => !e.feito);
  return ordem.map(([etapa, e], i) => ({
    etapa,
    estado: e.feito ? 'feita' : i === atual ? 'agora' : 'depois',
    texto: e.texto,
    atencao: e.atencao,
  }));
}

function formatarDia(iso: string): string {
  const d = parseISO(iso);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}
