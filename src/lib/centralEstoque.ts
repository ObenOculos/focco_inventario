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
  pecasEUnidades,
  RECORTE_PADRAO,
  selecaoInicial,
  semRuido,
  temNaMala,
  type Reposicao,
} from '@/lib/reposicaoMala';
import { LOJAS } from '@/lib/gerarXmlCiclone';

/**
 * A loja que paga a reposição e serve de saldo para o acerto. A mesma que a aba
 * Reposição abre por padrão — se divergissem, o quadro diria um número e o clique em
 * "Repor" mostraria outro.
 */
export const LOJA_PADRAO: number = LOJAS[LOJAS.length - 1].codigo;

/** Dias desde a contagem a partir dos quais a mala pede atenção / está vencida. */
export const DIAS_ATENCAO = 30;
export const DIAS_VENCIDA = 90;

/**
 * Diferença ERP × contagem a partir da qual a mala vai para "Conferir".
 *
 * 30% e não 0%: a contagem é uma foto de outra data, e o ERP é de hoje — remessas e
 * vendas depois da contagem já abrem uma diferença honesta. Abaixo disso o alerta
 * apareceria em quase toda mala e deixaria de dizer alguma coisa.
 */
export const DIFERENCA_RELEVANTE = 0.3;

/**
 * O estoque do grupo é de ÓCULOS. Estojo e flanela somam ~66 mil peças no depósito —
 * mais que os próprios óculos — e misturá-los faria o cartão contar brinde como produto.
 */
export function ehOculos(tipo: string | null | undefined): boolean {
  return (tipo ?? '').toUpperCase().startsWith('OCULOS');
}

export type PassoMala = 'aprovar' | 'contar' | 'conferir' | 'em-dia';

export const ROTULO_PASSO: Record<PassoMala, string> = {
  aprovar: 'Aprovar contagem',
  contar: 'Pedir contagem',
  conferir: 'ERP × contagem',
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
  /** Óculos na mala segundo o ERP, hoje. `null` = o ERP não tem este terceiro. */
  erp: number | null;
  contado: number | null;
  dataContagem: string | null;
  diasDesdeContagem: number | null;
  idade: IdadeContagem;
  /** Inventário da última contagem aprovada — é o que a Reposição usa como "tem na mala". */
  inventarioAprovado: string | null;
  /** A contagem mais antiga ainda à espera do gerente. */
  aguardando: ContagemAguardando | null;
  /** (ERP − contado) / maior dos dois. `null` quando falta um dos lados. */
  diferenca: number | null;
  passo: PassoMala;
}

export interface ResumoCentral {
  malas: LinhaMala[];
  /** Terceiros com saldo no ERP que não são vendedor ativo no app (inclui a própria empresa). */
  foraDoApp: { quantidade: number; terceiros: number };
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
 *   1. Contagem esperando aprovação — sem aprovar, a contagem nova nem entra na conta;
 *      decidir "conferir" ou "contar" antes disso seria julgar a mala pela foto velha.
 *   2. Contagem vencida ou inexistente — qualquer comparação seria contra um número
 *      que já não descreve a mala.
 *   3. ERP e contagem longe demais — alguma nota (remessa, retorno, venda) não bate.
 *   4. Em dia.
 */
function decidirPasso(
  aguardando: ContagemAguardando | null,
  idade: IdadeContagem,
  diferenca: number | null,
  erp: number | null,
  contado: number | null
): PassoMala {
  if (aguardando) return 'aprovar';
  if (idade === 'vencida' || idade === 'nunca') return 'contar';
  // ERP zerado com peças contadas também é divergência, e não cabe na razão (divide
  // por zero do lado do ERP só quando os dois são zero).
  if (diferenca !== null && Math.abs(diferenca) >= DIFERENCA_RELEVANTE) return 'conferir';
  if ((erp ?? 0) === 0 && (contado ?? 0) > 0) return 'conferir';
  return 'em-dia';
}

const PRIORIDADE: Record<PassoMala, number> = { aprovar: 0, contar: 1, conferir: 2, 'em-dia': 3 };

export function montarCentral(
  vendedores: VendedorDaCentral[],
  erpPorTerceiro: Map<number, number>,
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

  const terceirosNaLista = new Set<number>();
  const malas: LinhaMala[] = [];

  for (const v of vendedores) {
    // Sem código não há como achar a mala no ERP nem casar a contagem — o cadastro
    // de Vendedores é onde isso se corrige, não aqui.
    if (!v.ativo || !v.codigo_vendedor) continue;
    const codigoErp = Number(v.codigo_vendedor);
    const temCodigoErp = Number.isFinite(codigoErp);
    if (temCodigoErp) terceirosNaLista.add(codigoErp);

    const erp = temCodigoErp ? (erpPorTerceiro.get(codigoErp) ?? 0) : null;
    const c = contagemPor.get(v.codigo_vendedor) ?? null;
    const dias = c ? diasDesde(c.data_inventario, hoje) : null;
    const idade = idadeDe(dias);
    const contado = c ? c.quantidade : null;
    const maior = Math.max(erp ?? 0, contado ?? 0);
    const diferenca =
      erp !== null && contado !== null && maior > 0 ? (erp - contado) / maior : null;
    const ag = aguardandoPor.get(v.codigo_vendedor) ?? null;

    malas.push({
      codigo_vendedor: v.codigo_vendedor,
      nome: v.nome,
      telefone: v.telefone,
      erp,
      contado,
      dataContagem: c?.data_inventario ?? null,
      diasDesdeContagem: dias,
      idade,
      inventarioAprovado: c?.inventario_id ?? null,
      aguardando: ag,
      diferenca,
      passo: decidirPasso(ag, idade, diferenca, erp, contado),
    });
  }

  malas.sort(
    (a, b) =>
      PRIORIDADE[a.passo] - PRIORIDADE[b.passo] ||
      (b.erp ?? 0) - (a.erp ?? 0) ||
      a.nome.localeCompare(b.nome, 'pt-BR')
  );

  let quantidade = 0;
  let terceiros = 0;
  for (const [cod, q] of erpPorTerceiro) {
    // Saldo negativo é furo de nota no ERP, não mercadoria — somá-lo esconderia peças reais.
    if (terceirosNaLista.has(cod) || q <= 0) continue;
    quantidade += q;
    terceiros += 1;
  }

  return { malas, foraDoApp: { quantidade, terceiros } };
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
  }[]
): ContagemAprovada[] {
  const por = new Map<string, ContagemAprovada>();
  for (const l of linhas) {
    const quantidade = l.tipo && !ehOculos(l.tipo) ? 0 : l.quantidade;
    const atual = por.get(l.codigo_vendedor);
    if (!atual) {
      por.set(l.codigo_vendedor, {
        codigo_vendedor: l.codigo_vendedor,
        inventario_id: l.inventario_id,
        data_inventario: l.data_inventario,
        quantidade,
      });
      continue;
    }
    atual.quantidade += quantidade;
    if (l.data_inventario > atual.data_inventario) {
      atual.inventario_id = l.inventario_id;
      atual.data_inventario = l.data_inventario;
    }
  }
  return [...por.values()];
}

/** Soma o saldo do ERP por terceiro, só óculos. */
export function somarErpPorTerceiro(
  linhas: { terceiro_cod: number | null; tipo: string; quantidade: number }[]
): Map<number, number> {
  const por = new Map<number, number>();
  for (const l of linhas) {
    if (l.terceiro_cod === null || !ehOculos(l.tipo)) continue;
    por.set(l.terceiro_cod, (por.get(l.terceiro_cod) ?? 0) + l.quantidade);
  }
  return por;
}

/**
 * Link de WhatsApp para pedir a contagem. O app não tem canal próprio com o vendedor,
 * e o WhatsApp é onde essa conversa já acontece. `null` sem telefone utilizável.
 */
export function linkPedirContagem(telefone: string | null, nome: string): string | null {
  const digitos = (telefone ?? '').replace(/\D/g, '');
  if (digitos.length < 10) return null;
  const numero = digitos.length <= 11 ? `55${digitos}` : digitos;
  const primeiroNome = nome.split(' ')[0];
  const texto = `Olá, ${primeiroNome}! Pode fazer a contagem da sua mala no OPTISTOCK quando puder? Obrigado.`;
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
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
 * O ciclo mensal da mala — o "acerto de mala" — em quatro etapas, na ordem em que
 * precisam acontecer:
 *
 *   1. Contar   — o representante conta a mala no app.
 *   2. Aprovar  — o gerente confere e aprova a contagem.
 *   3. Acertar  — o que o ERP diz e não está com ele vira retorno/venda (XML).
 *   4. Repor    — nova remessa pela venda do mês (XML).
 *
 * A ordem não é sugestão: repor antes de acertar manda peça para uma mala cujo saldo no
 * ERP está errado, e acertar antes de aprovar usa a contagem velha. Por isso só uma
 * etapa fica "agora" — a primeira que não está feita. As outras continuam clicáveis,
 * porque a vida real pula etapa, mas sem destaque.
 */
export type EtapaCiclo = 'contar' | 'aprovar' | 'acertar' | 'repor';
export type EstadoEtapa = 'feita' | 'agora' | 'depois';

export interface PassoDoCiclo {
  etapa: EtapaCiclo;
  estado: EstadoEtapa;
  /** Uma linha, em português de gente: o que está acontecendo nesta etapa. */
  texto: string;
  /** A etapa está feita, mas pede atenção (contagem envelhecendo). */
  atencao?: boolean;
}

export function cicloDaMala(
  m: LinhaMala,
  giro: GiroMala | undefined,
  erpCarregado: boolean
): PassoDoCiclo[] {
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
      ? `${m.aguardando.itens_contados} produtos esperando você`
      : m.inventarioAprovado
        ? 'Nada esperando aprovação'
        : 'Nenhuma contagem aprovada ainda',
  };

  const longe = m.diferenca !== null && Math.abs(m.diferenca) >= DIFERENCA_RELEVANTE;
  const diferencaPecas = m.erp !== null && m.contado !== null ? m.erp - m.contado : null;
  const acertar = {
    feito: erpCarregado && !!m.inventarioAprovado && !longe,
    texto: !erpCarregado
      ? 'Consultando o ERP…'
      : diferencaPecas === null
        ? 'Precisa de uma contagem aprovada'
        : longe
          ? `ERP com ${Math.abs(diferencaPecas).toLocaleString('pt-BR')} ${diferencaPecas > 0 ? 'a mais' : 'a menos'} que a contagem`
          : 'ERP perto da contagem',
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
    ['acertar', acertar],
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
