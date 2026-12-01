import * as XLSX from 'xlsx';
import { format } from 'date-fns';
import type { LinhaReposicao, Reposicao } from '@/lib/reposicaoMala';

/**
 * Acerto da mala — o que fazer com a diferença entre o ERP e a contagem.
 *
 * ## O problema que isto resolve
 *
 * Remessa tira a peça do depósito e põe no "estoque em terceiro" do representante. Ela
 * só sai de lá com nota de VENDA ou nota de RETORNO. Quando a peça volta sem nota de
 * retorno, o ERP continua achando que ela está na mala — e o estoque em terceiro incha
 * (Mister Cláudio: 5.295 no ERP, 1.002 contados).
 *
 * ## A conta
 *
 * O ERP é de HOJE; a contagem é de outra data. Comparar os dois direto mandaria devolver
 * a remessa que saiu ontem. Por isso a contagem é trazida para hoje antes:
 *
 *     esperado hoje = contado + remessa depois da contagem − venda depois da contagem
 *     diferença     = ERP hoje − esperado hoje
 *
 *   - diferença > 0: o ERP acha que a peça está com ele, e não está. Voltou sem nota
 *     (retorno), foi vendida sem nota (venda) ou sumiu (perda). **Só a empresa e o
 *     representante sabem qual** — o app sugere retorno e deixa trocar, nunca decide.
 *   - diferença < 0: ele tem peça que o ERP não sabe. Remessa que saiu sem nota, ou
 *     erro de contagem. Aqui não há o que devolver; é aviso.
 *
 * ⚠️ O `/movimentos` não traz RETORNO. Um retorno feito depois da contagem baixa o ERP e
 * aparece aqui como "o ERP não sabe" — falso. A tela avisa; o conserto é no gateway.
 */

export type DestinoPeca = 'retorno' | 'venda' | 'perda';

export const ROTULO_DESTINO: Record<DestinoPeca, string> = {
  retorno: 'Voltou',
  venda: 'Vendeu',
  perda: 'Sumiu',
};

/** O que cada destino vira no Ciclone — vai para a planilha, para quem emite a nota. */
export const NOTA_DO_DESTINO: Record<DestinoPeca, string> = {
  retorno: 'Nota de retorno da remessa',
  venda: 'Nota de venda',
  perda: 'Baixa / cobrança',
};

export interface LinhaAcerto {
  codigo_auxiliar: string;
  nome_produto: string;
  cor: string;
  contado: number;
  remessaDepois: number;
  vendaDepois: number;
  esperado: number;
  erp: number;
  /** ERP − esperado. Positivo: sobra no ERP. Negativo: falta no ERP. */
  diferenca: number;
  /**
   * Preço de venda. É o que mede o tamanho do problema para o gestor — o valor de
   * remessa do cadastro é simbólico (~5% do preço) e faria 4 mil peças parecerem
   * R$ 19 mil.
   */
  valor: number;
  /** Valor de remessa do cadastro: é o que a nota de retorno usa. */
  valorRemessa: number;
}

export interface Acerto {
  /** Sobra no ERP, maior primeiro. */
  sobra: LinhaAcerto[];
  /** Falta no ERP, maior primeiro. */
  falta: LinhaAcerto[];
  totais: { erp: number; contado: number; esperado: number; sobra: number; falta: number };
}

/**
 * Monta o acerto a partir de DUAS reposições da mesma mala: uma com a venda depois da
 * contagem e outra com a remessa no lugar da venda.
 *
 * Parece um desvio, mas é o que garante que as quatro fontes (contagem, ERP, venda,
 * remessa) casem pelo MESMO código: `montarReposicao` é o único lugar que sabe que
 * `C01` e `C1` são a mesma cor — exceto quando não são. Reescrever esse casamento aqui
 * seria a segunda cópia de uma regra que já quebrou uma vez.
 */
export function montarAcerto(comVenda: Reposicao, comRemessa: Reposicao): Acerto {
  const remessaPor = new Map(comRemessa.linhas.map((l) => [l.codigo_auxiliar, l.vendeu]));
  const sobra: LinhaAcerto[] = [];
  const falta: LinhaAcerto[] = [];
  const totais = { erp: 0, contado: 0, esperado: 0, sobra: 0, falta: 0 };

  for (const l of comVenda.linhas) {
    // Só óculos: estojo e flanela vão e voltam sem controle peça a peça, e encheriam a
    // lista de "diferenças" que ninguém vai acertar.
    if (!l.eOculos) continue;
    const remessaDepois = remessaPor.get(l.codigo_auxiliar) ?? 0;
    const esperado = l.naMala + remessaDepois - l.vendeu;
    const diferenca = l.naMalaErp - esperado;
    totais.erp += l.naMalaErp;
    totais.contado += l.naMala;
    totais.esperado += esperado;
    if (diferenca === 0) continue;
    const linha = paraLinha(l, remessaDepois, esperado, diferenca);
    if (diferenca > 0) {
      sobra.push(linha);
      totais.sobra += diferenca;
    } else {
      falta.push(linha);
      totais.falta += -diferenca;
    }
  }

  sobra.sort(
    (a, b) => b.diferenca - a.diferenca || a.codigo_auxiliar.localeCompare(b.codigo_auxiliar)
  );
  falta.sort(
    (a, b) => a.diferenca - b.diferenca || a.codigo_auxiliar.localeCompare(b.codigo_auxiliar)
  );
  return { sobra, falta, totais };
}

function paraLinha(
  l: LinhaReposicao,
  remessaDepois: number,
  esperado: number,
  diferenca: number
): LinhaAcerto {
  return {
    codigo_auxiliar: l.codigo_auxiliar,
    nome_produto: l.nome_produto,
    cor: l.cor_nome || l.cor,
    contado: l.naMala,
    remessaDepois,
    vendaDepois: l.vendeu,
    esperado,
    erp: l.naMalaErp,
    diferenca,
    valor: l.valor_produto,
    valorRemessa: l.valor_remessa,
  };
}

export interface ResumoDestinos {
  pecas: Record<DestinoPeca, number>;
  valor: Record<DestinoPeca, number>;
}

export function resumirDestinos(
  sobra: readonly LinhaAcerto[],
  destinos: ReadonlyMap<string, DestinoPeca>
): ResumoDestinos {
  const pecas = { retorno: 0, venda: 0, perda: 0 };
  const valor = { retorno: 0, venda: 0, perda: 0 };
  for (const l of sobra) {
    const d = destinos.get(l.codigo_auxiliar) ?? 'retorno';
    pecas[d] += l.diferenca;
    valor[d] += l.diferenca * l.valor;
  }
  return { pecas, valor };
}

interface ContextoAcerto {
  nomeVendedor: string;
  codigoVendedor: string;
  dataContagem: string;
}

/**
 * A planilha do acerto: o que levar para quem emite as notas no Ciclone.
 *
 * Uma aba por AÇÃO, ao contrário da Reposição: aqui cada aba vira um documento
 * diferente (retorno, venda, baixa), e quem emite trabalha um de cada vez. A última aba
 * é a falta de remessa, que é aviso e não documento.
 */
export function exportarAcertoExcel(
  acerto: Acerto,
  destinos: ReadonlyMap<string, DestinoPeca>,
  ctx: ContextoAcerto,
  agora = new Date()
): string {
  const wb = XLSX.utils.book_new();
  const linhaComum = (l: LinhaAcerto) => ({
    Código: l.codigo_auxiliar,
    Produto: l.nome_produto,
    Cor: l.cor,
    'ERP hoje': l.erp,
    'Contado + remessa − venda': l.esperado,
  });

  for (const destino of ['retorno', 'venda', 'perda'] as DestinoPeca[]) {
    const linhas = acerto.sobra.filter(
      (l) => (destinos.get(l.codigo_auxiliar) ?? 'retorno') === destino
    );
    if (linhas.length === 0) continue;
    const dados = linhas.map((l) => ({
      ...linhaComum(l),
      Quantidade: l.diferenca,
      'Valor de remessa': l.valorRemessa,
      'Preço de venda': l.valor,
      'Total a preço de venda': Math.round(l.diferenca * l.valor * 100) / 100,
      Documento: NOTA_DO_DESTINO[destino],
    }));
    const ws = XLSX.utils.json_to_sheet(dados);
    ws['!cols'] = [14, 32, 14, 10, 14, 11, 13, 13, 16, 26].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, ROTULO_DESTINO[destino]);
  }

  if (acerto.falta.length > 0) {
    const ws = XLSX.utils.json_to_sheet(
      acerto.falta.map((l) => ({
        ...linhaComum(l),
        'Falta no ERP': -l.diferenca,
        Documento: 'Conferir: remessa sem nota ou erro de contagem',
      }))
    );
    ws['!cols'] = [14, 32, 14, 10, 14, 12, 40].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, 'ERP não sabe');
  }

  wb.Props = {
    Title: `Acerto da mala — ${ctx.nomeVendedor}`,
    Subject: `Contagem de ${ctx.dataContagem} trazida para ${format(agora, 'dd/MM/yyyy')}`,
  };
  const nome = `acerto-mala-${ctx.codigoVendedor}-${format(agora, 'yyyy-MM-dd')}.xlsx`;
  XLSX.writeFile(wb, nome);
  return nome;
}

/** O que vai para a observação do pedido: diz a quem fatura no Ciclone qual nota emitir. */
export const OBSERVACAO_DO_DESTINO: Record<'retorno' | 'venda', string> = {
  retorno: 'RETORNO DE REMESSA - ACERTO DA MALA (OPTISTOCK)',
  venda: 'VENDA SEM NOTA - ACERTO DA MALA (OPTISTOCK)',
};

export interface PedidoDoAcerto {
  destino: 'retorno' | 'venda';
  empresa: number;
  pecas: number;
  itens: {
    codigo_auxiliar: string;
    nome_produto: string;
    quantidade: number;
    valor_unitario: number;
  }[];
}

/**
 * Os pedidos que viram nota no Ciclone: um por destino (retorno, venda) e por EMPRESA.
 *
 * Por empresa porque a mala não é de uma loja só — a do Mister Cláudio está metade na
 * Loja 01 e metade na Loja 02 no ERP. Um retorno emitido pela loja errada tiraria a peça
 * de um estoque em terceiro que não a tem e deixaria a outra inchada. Cada peça volta
 * para a empresa onde o ERP a enxerga, a de maior saldo primeiro.
 *
 * "Sumiu" não gera pedido: baixa e cobrança não são nota de mercadoria, ficam na planilha.
 */
export function pedidosDoAcerto(
  sobra: readonly LinhaAcerto[],
  destinos: ReadonlyMap<string, DestinoPeca>,
  malaErp: readonly { empresa: number; codigo_auxiliar?: string; quantidade: number }[],
  empresaPadrao: number
): PedidoDoAcerto[] {
  const saldoPor = new Map<string, Map<number, number>>();
  for (const r of malaErp) {
    if (!r.codigo_auxiliar || r.quantidade <= 0) continue;
    const porEmpresa = saldoPor.get(r.codigo_auxiliar) ?? new Map<number, number>();
    porEmpresa.set(r.empresa, (porEmpresa.get(r.empresa) ?? 0) + r.quantidade);
    saldoPor.set(r.codigo_auxiliar, porEmpresa);
  }

  const pedidos = new Map<string, PedidoDoAcerto>();
  const adicionar = (destino: 'retorno' | 'venda', empresa: number, l: LinhaAcerto, q: number) => {
    const chave = `${destino}:${empresa}`;
    const p = pedidos.get(chave) ?? { destino, empresa, pecas: 0, itens: [] };
    p.pecas += q;
    pedidos.set(chave, p);
    // O resto que não coube no saldo cai na mesma empresa da primeira parcela: soma na
    // linha que já existe, em vez de repetir o código no pedido.
    const existente = p.itens.find((i) => i.codigo_auxiliar === l.codigo_auxiliar);
    if (existente) {
      existente.quantidade += q;
      return;
    }
    p.itens.push({
      codigo_auxiliar: l.codigo_auxiliar,
      nome_produto: l.nome_produto || l.codigo_auxiliar,
      quantidade: q,
      // Retorno volta pelo valor da remessa que levou a peça; venda é a preço de venda.
      valor_unitario: destino === 'retorno' ? l.valorRemessa : l.valor,
    });
  };

  for (const l of sobra) {
    const destino = destinos.get(l.codigo_auxiliar) ?? 'retorno';
    if (destino === 'perda') continue;
    const empresas = [...(saldoPor.get(l.codigo_auxiliar) ?? new Map<number, number>())].sort(
      (a, b) => b[1] - a[1]
    );
    let resta = l.diferenca;
    for (const [empresa, saldo] of empresas) {
      if (resta <= 0) break;
      const q = Math.min(saldo, resta);
      adicionar(destino, empresa, l, q);
      resta -= q;
    }
    // Sobra maior que o saldo positivo do ERP: acontece quando a venda depois da contagem
    // passa do que havia (esperado negativo). O resto vai para a empresa de maior saldo,
    // ou a padrão — e a quantidade continua igual à da tela e da planilha.
    if (resta > 0) adicionar(destino, empresas[0]?.[0] ?? empresaPadrao, l, resta);
  }

  return [...pedidos.values()].sort(
    (a, b) => a.destino.localeCompare(b.destino) || a.empresa - b.empresa
  );
}
