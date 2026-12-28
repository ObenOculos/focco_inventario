/**
 * Exportação do comparativo em Excel, no mesmo desenho do `comparativo.py`.
 *
 * O layout é deliberadamente igual ao da ferramenta local: bandas coloridas por
 * origem do dado (contagem inicial, movimento, contagem final, divergência),
 * cabeçalho em duas linhas, filtro automático, painéis congelados e uma linha de
 * TOTAL com SUBTOTAL — que respeita o filtro do Excel em vez de somar tudo.
 *
 * POR QUE `exceljs` E NÃO O `xlsx` DO RESTO DO APP: o SheetJS na edição
 * comunitária não escreve estilo de célula — cor de fundo, fonte e borda são da
 * versão paga. Sem estilo não há o que replicar. O import é dinâmico para a
 * biblioteca não entrar no bundle de quem nunca exporta.
 */

/** Cores do `comparativo.py`. Mesmos hex, para os dois arquivos se parecerem. */
const COR = {
  cinza: 'FFD9D9D9',
  invA: 'FFC0552A',
  invAHdr: 'FFD36B3A',
  invAZebraClara: 'FFFDD9B5',
  invAZebraEscura: 'FFF5B97A',
  mov: 'FF2F6F4E',
  movZebraClara: 'FFE4F0EA',
  movZebraEscura: 'FFCFE6D8',
  invB: 'FF7B5EA7',
  invBHdr: 'FF9B7FC7',
  invBZebraClara: 'FFE2D4F5',
  invBZebraEscura: 'FFC4AEDE',
  dif: 'FF404040',
  difAlerta: 'FFFFD6D6',
  /** Sobra: amarelo claro, para não se confundir com a falta (que custa). */
  difSobra: 'FFFFF2CC',
  titulo: 'FF1F2937',
  subtitulo: 'FF6B7280',
  difZebraClara: 'FFEFEFEF',
  difZebraEscura: 'FFE4E4E4',
  branco: 'FFFFFFFF',
  preto: 'FF000000',
  vermelho: 'FFD00000',
} as const;

const FMT_BRL = '_-R$ * #,##0.00_-;-R$ * #,##0.00_-;_-R$ * "-"??_-;_-@_-';
const FMT_NUM = '#,##0';

export interface LinhaExportacao {
  codigo_auxiliar: string;
  nome_produto: string;
  /**
   * A hierarquia do Ciclone (Marca → Tipo → Subtipo → Grupo), um nível por campo.
   *
   * EM COLUNAS SEPARADAS, e não numa trilha `OCULOS RECEITUARIO · MASCULINO · METAL`
   * como a tela mostra: a planilha é lida em tabela dinâmica e com filtro automático,
   * e ali um texto concatenado obriga a quebrar de volta em fórmula antes de agrupar
   * por qualquer nível. A trilha serve ao olho numa linha de tabela; a coluna serve ao
   * Excel.
   *
   * Nunca vazio — quem chama escreve "Sem categoria" no lugar do nulo.
   */
  marca: string;
  tipo: string;
  subtipo: string;
  grupo: string;
  valor_unitario: number;
  quantidade_a: number;
  remessa: number;
  venda: number;
  esperado: number;
  quantidade_b: number;
  diferenca: number;
  /** Retorno de remessa — só quando `comRetorno`. */
  retorno?: number;
  /** Bonificação descontada da mala — só quando `comBonificacao`. */
  bonificacao?: number;
  /** Parte da venda feita por outro vendedor — só quando `vendaDeOutro`. Não está em `venda`. */
  venda_outro?: number;
  /** As notas da peça em texto ("NF 15424 +2 (remessa) · …") — só quando `comNotas`. */
  notas?: string;
}

/** Chaves que viram coluna. `situacao` e `difValor` são derivadas da linha. */
type ChaveColuna = keyof LinhaExportacao | 'situacao' | 'difValor';

/** Janela de busca de um movimento, em ISO (`2026-03-16`). */
export interface Janela {
  de: string;
  ate: string;
}

export interface OpcoesExportacao {
  linhas: LinhaExportacao[];
  /** dd/MM/yyyy — rótulos das bandas de contagem. */
  rotuloA: string;
  rotuloB: string;
  /**
   * Substitui o título da banda A. Existe para o modo primeiro inventário, em que
   * A não é uma contagem e sim a data em que a mala estava vazia — chamar aquilo de
   * "Inventário 10/07/2026" faria a planilha afirmar que houve uma contagem nesse dia.
   */
  tituloBandaA?: string;
  /** Sem reconciliação a banda de movimento não existe. */
  comMovimentos: boolean;
  comRemessas: boolean;
  comVendas: boolean;
  /**
   * Janelas REALMENTE usadas na busca, que não são necessariamente as datas dos
   * inventários — o usuário pode ajustá-las, e remessa e venda podem ter períodos
   * diferentes. Rotular a banda com as datas dos inventários faria a planilha
   * afirmar algo que não foi consultado.
   */
  janelaRemessa?: Janela | null;
  janelaVenda?: Janela | null;
  /** Coluna de retorno na banda de movimento (a conta da mala desconta o retorno). */
  comRetorno?: boolean;
  /** Coluna de bonificação, à parte da venda. */
  comBonificacao?: boolean;
  /** Coluna à parte para a venda de outro vendedor somada à mala. */
  comVendaDeOutro?: boolean;
  /** Partida na mala vazia: a coluna inicial seria toda zero, então a banda A não sai. */
  semInicio?: boolean;
  /** Coluna com as notas de cada peça, no fim da banda de movimento. */
  comNotas?: boolean;
  /** Substitui o título da banda B ("Contagem 11/12/2026 (com correções não salvas)"). */
  tituloBandaB?: string;
  /** Troca o cabeçalho de colunas — a mala usa os nomes do Ciclone (`ROTULO_FLUXO`). */
  titulos?: Partial<Record<ChaveColuna, string>>;
  /**
   * Faixa de título acima da tabela: o que é o arquivo e de quem. A planilha é lida
   * longe da tela; sem isto o nome do arquivo seria a única pista. Não quebra o filtro:
   * o filtro automático fica preso à linha de cabeçalho, não à linha 1.
   */
  titulo?: string;
  subtitulo?: string;
  /** A resposta em uma frase ("Deveria ter 929, contou 913…"), entre o título e o subtítulo. */
  resumo?: string;
  nomeAba?: string;
  nomeArquivo: string;
}

const dataBr = (iso: string) => {
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
};

/**
 * Rótulo da banda de movimento.
 *
 * Junta as duas janelas quando coincidem ("Remessa e Venda 16/03 a 07/06") e as
 * separa quando divergem — é a informação que evita alguém ler a planilha
 * supondo um período único.
 */
function rotuloMovimento(
  remessa?: Janela | null,
  venda?: Janela | null,
  comRetorno = false
): string {
  const iguais =
    remessa && venda && remessa.de === venda.de && remessa.ate === venda.ate;
  if (iguais) {
    const oQue = comRetorno ? 'Remessa, Venda e Retorno' : 'Remessa e Venda';
    return `Movimento — ${oQue} ${dataBr(remessa.de)} a ${dataBr(remessa.ate)}`;
  }
  const partes: string[] = [];
  if (remessa) partes.push(`Remessa ${dataBr(remessa.de)} a ${dataBr(remessa.ate)}`);
  if (venda) partes.push(`Venda ${dataBr(venda.de)} a ${dataBr(venda.ate)}`);
  return `Movimento — ${partes.join('   |   ')}`;
}

export async function exportarComparativoExcel(op: OpcoesExportacao): Promise<void> {
  const ExcelJS = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(op.nomeAba ?? 'Comparativo', {
    // Impressão pronta: deitada e numa página de largura — quem imprime para conferir
    // à mão não precisa configurar nada.
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  /** Linhas de título acima das bandas (0 sem título). Tudo abaixo desloca junto. */
  const T = op.titulo ? 2 + (op.resumo ? 1 : 0) + (op.subtitulo ? 1 : 0) : 0;
  const rBanda = T + 1;
  const rCab = T + 2;

  // Colunas montadas conforme o que está ligado — a banda de movimento só existe
  // quando há movimento, e cada uma das duas colunas segue o seu toggle.
  const colunas: {
    chave: ChaveColuna;
    titulo: string;
    banda: string;
    /** Largura da coluna; as numéricas usam a padrão. */
    largura?: number;
    /** Fica visível ao rolar para a direita. Só nas primeiras colunas — ver `ws.views`. */
    congela?: boolean;
  }[] = [
    { chave: 'codigo_auxiliar', titulo: 'Código Auxiliar', banda: 'id', largura: 16, congela: true },
    { chave: 'nome_produto', titulo: 'Nome Produto', banda: 'id', largura: 32, congela: true },
    // A hierarquia inteira entra na banda de identificação, junto do código e do nome:
    // são atributos do produto, não medidas do período. É o que torna a planilha útil
    // em tabela dinâmica — agrupar por Tipo é escolher a coluna, não escrever fórmula.
    { chave: 'marca', titulo: 'Marca', banda: 'id', largura: 18, congela: true },
    { chave: 'tipo', titulo: 'Tipo', banda: 'id', largura: 22 },
    { chave: 'subtipo', titulo: 'Subtipo', banda: 'id', largura: 16 },
    { chave: 'grupo', titulo: 'Grupo', banda: 'id', largura: 16 },
  ];
  if (!op.semInicio) colunas.push({ chave: 'quantidade_a', titulo: 'Qtd Inicial', banda: 'a' });
  if (op.comMovimentos) {
    if (op.comRemessas) colunas.push({ chave: 'remessa', titulo: 'Remessa', banda: 'mov' });
    if (op.comVendas) colunas.push({ chave: 'venda', titulo: 'Venda', banda: 'mov' });
    if (op.comVendaDeOutro)
      colunas.push({ chave: 'venda_outro', titulo: 'Venda de outro', banda: 'mov' });
    if (op.comRetorno) colunas.push({ chave: 'retorno', titulo: 'Retorno', banda: 'mov' });
    if (op.comBonificacao)
      colunas.push({ chave: 'bonificacao', titulo: 'Bonificação', banda: 'mov' });
    colunas.push({ chave: 'esperado', titulo: 'Qtd Esperada', banda: 'mov' });
    if (op.comNotas) colunas.push({ chave: 'notas', titulo: 'Notas', banda: 'mov', largura: 80 });
  }
  colunas.push({ chave: 'quantidade_b', titulo: 'Qtd Final', banda: 'b' });
  // Situação em texto: o filtro do Excel separa Falta/Sobra/Bateu num clique, coisa que
  // um número com sinal não deixa fazer sem filtro personalizado.
  colunas.push({ chave: 'situacao', titulo: 'Situação', banda: 'dif', largura: 11 });
  colunas.push({ chave: 'diferenca', titulo: 'Dif. Qtd', banda: 'dif' });
  colunas.push({ chave: 'valor_unitario', titulo: 'Valor Unit.', banda: 'dif' });
  colunas.push({ chave: 'difValor', titulo: 'Dif. Valor', banda: 'dif' });
  for (const c of colunas) c.titulo = op.titulos?.[c.chave] ?? c.titulo;

  const idx = (banda: string) => {
    const primeiro = colunas.findIndex((c) => c.banda === banda) + 1;
    const ultimo = colunas.length - [...colunas].reverse().findIndex((c) => c.banda === banda);
    return { primeiro, ultimo };
  };

  /**
   * Largura padrão das colunas de número. As de texto declaram a sua na lista.
   *
   * Antes as larguras vinham por POSIÇÃO (`getColumn(1) = 16`, `getColumn(2) = 32`, o
   * resto 14). Acrescentar uma coluna de texto no meio da banda de identificação dava
   * a ela a largura de um número e empurrava a régua inteira — o tipo de defeito que
   * só aparece depois de aberto o arquivo.
   */
  const LARGURA_NUM = 14;
  colunas.forEach((c, i) => {
    ws.getColumn(i + 1).width = c.largura ?? LARGURA_NUM;
  });

  /**
   * Colunas de TEXTO: alinham à esquerda e não entram no SUBTOTAL do rodapé.
   *
   * Pela BANDA, não por lista nominal de chaves: a banda de identificação é inteira
   * textual, e uma lista de chaves esquecida ao acrescentar coluna dá uma categoria
   * centralizada tentando somar no rodapé — erro que só aparece com o arquivo aberto.
   */
  const ehTexto = (c: (typeof colunas)[number]) =>
    c.banda === 'id' || c.chave === 'situacao' || c.chave === 'notas';

  const borda = {
    top: { style: 'thin' as const, color: { argb: 'FFBBBBBB' } },
    left: { style: 'thin' as const, color: { argb: 'FFBBBBBB' } },
    bottom: { style: 'thin' as const, color: { argb: 'FFBBBBBB' } },
    right: { style: 'thin' as const, color: { argb: 'FFBBBBBB' } },
  };

  const pintar = (
    linha: number,
    col: number,
    valor: string | number | { formula: string } | null,
    fundo: string,
    opts: { negrito?: boolean; cor?: string; alinha?: 'left' | 'center' | 'right'; fmt?: string } = {}
  ) => {
    const cell = ws.getCell(linha, col);
    if (valor !== null) cell.value = valor as never;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fundo } };
    cell.font = {
      name: 'Arial',
      size: 10,
      bold: opts.negrito ?? false,
      color: { argb: opts.cor ?? COR.preto },
    };
    cell.alignment = { horizontal: opts.alinha ?? 'center', vertical: 'middle' };
    cell.border = borda;
    if (opts.fmt) cell.numFmt = opts.fmt;
    return cell;
  };

  // ── Título (opcional) ────────────────────────────────────────────────────
  if (op.titulo) {
    const t = ws.getCell(1, 1);
    t.value = op.titulo;
    t.font = { name: 'Arial', size: 14, bold: true, color: { argb: COR.titulo } };
    ws.getRow(1).height = 22;
    if (op.resumo) {
      const r = ws.getCell(2, 1);
      r.value = op.resumo;
      r.font = { name: 'Arial', size: 11, bold: true, color: { argb: COR.titulo } };
    }
    if (op.subtitulo) {
      const s = ws.getCell(op.resumo ? 3 : 2, 1);
      s.value = op.subtitulo;
      s.font = { name: 'Arial', size: 10, color: { argb: COR.subtitulo } };
    }
  }

  // ── Bandas por origem do dado ────────────────────────────────────────────
  const bandas: { banda: string; titulo: string; cor: string }[] = [
    { banda: 'id', titulo: '', cor: COR.cinza },
  ];
  if (!op.semInicio)
    bandas.push({
      banda: 'a',
      titulo: op.tituloBandaA ?? `Inventário ${op.rotuloA}`,
      cor: COR.invA,
    });
  if (op.comMovimentos) {
    bandas.push({
      banda: 'mov',
      titulo: rotuloMovimento(
        op.comRemessas ? op.janelaRemessa : null,
        op.comVendas ? op.janelaVenda : null,
        op.comRetorno
      ),
      cor: COR.mov,
    });
  }
  bandas.push({ banda: 'b', titulo: op.tituloBandaB ?? `Inventário ${op.rotuloB}`, cor: COR.invB });
  bandas.push({ banda: 'dif', titulo: 'Divergência e valores', cor: COR.dif });

  for (const b of bandas) {
    const { primeiro, ultimo } = idx(b.banda);
    if (ultimo > primeiro) ws.mergeCells(rBanda, primeiro, rBanda, ultimo);
    const cell = pintar(rBanda, primeiro, b.titulo, b.cor, { negrito: true, cor: COR.branco });
    // Quebra de linha: com duas janelas distintas o rótulo passa de 70 caracteres
    // e a banda mesclada tem cerca de 42 de largura — sem isso o Excel corta.
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    for (let c = primeiro; c <= ultimo; c++) {
      const outra = ws.getCell(rBanda, c);
      outra.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: b.cor } };
      outra.border = borda;
    }
  }

  // Altura da linha 1 conforme o rótulo mais longo caber em uma ou duas linhas.
  const larguraBanda = (banda: string) => {
    const { primeiro, ultimo } = idx(banda);
    let soma = 0;
    for (let c = primeiro; c <= ultimo; c++) soma += Number(ws.getColumn(c).width) || LARGURA_NUM;
    return soma;
  };
  const precisaDuasLinhas = bandas.some(
    (b) => b.titulo.length > larguraBanda(b.banda) * 0.95
  );
  ws.getRow(rBanda).height = precisaDuasLinhas ? 32 : 18;

  // ── Linha 2: cabeçalhos ──────────────────────────────────────────────────
  const fundoCabecalho: Record<string, string> = {
    id: COR.cinza,
    a: COR.invAHdr,
    mov: COR.mov,
    b: COR.invBHdr,
    dif: COR.dif,
  };
  colunas.forEach((c, i) => {
    const claro = c.banda === 'id';
    const cell = pintar(rCab, i + 1, c.titulo, fundoCabecalho[c.banda], {
      negrito: true,
      cor: claro ? COR.preto : COR.branco,
    });
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  // Três linhas: "− Venda mala Fabrizio" não cabe em duas na largura das numéricas.
  ws.getRow(rCab).height = op.comVendaDeOutro ? 42 : 30;

  const R0 = rCab + 1;
  ws.autoFilter = { from: { row: rCab, column: 1 }, to: { row: rCab, column: colunas.length } };
  // Congela até a Marca — não a banda de identificação inteira. Código, nome e marca
  // são o que identifica a linha enquanto se rola para os números; congelar também
  // Tipo, Subtipo e Grupo somaria mais de 100 caracteres de largura fixa e deixaria
  // as bandas de contagem espremidas na sobra da tela.
  const congeladas = colunas.filter((c) => c.congela).length;
  ws.views = [{ state: 'frozen', xSplit: congeladas, ySplit: rCab }];

  // ── Dados ────────────────────────────────────────────────────────────────
  const zebra: Record<string, [string, string]> = {
    id: [COR.invAZebraClara, COR.invAZebraEscura],
    a: [COR.invAZebraClara, COR.invAZebraEscura],
    mov: [COR.movZebraClara, COR.movZebraEscura],
    b: [COR.invBZebraClara, COR.invBZebraEscura],
    dif: [COR.difZebraClara, COR.difZebraEscura],
  };

  op.linhas.forEach((l, i) => {
    const r = R0 + i;
    const par = i % 2 === 0;
    const alerta = l.diferenca !== 0;
    const difValor = l.diferenca * l.valor_unitario;
    const situacao = l.diferenca < 0 ? 'Falta' : l.diferenca > 0 ? 'Sobra' : 'Bateu';

    colunas.forEach((c, j) => {
      const col = j + 1;
      const [claro, escuro] = zebra[c.banda];
      let fundo = par ? claro : escuro;
      // A banda de divergência ganha tinta de alerta quando há diferença — é o
      // sinal que o olho procura ao abrir a planilha.
      if (c.banda === 'dif' && alerta) fundo = l.diferenca < 0 ? COR.difAlerta : COR.difSobra;

      if (c.chave === 'situacao') {
        pintar(r, col, situacao, fundo, {
          negrito: alerta,
          cor: l.diferenca < 0 ? COR.vermelho : COR.preto,
        });
      } else if (ehTexto(c)) {
        pintar(r, col, l[c.chave as 'codigo_auxiliar'] ?? '', fundo, { alinha: 'left' });
      } else if (c.chave === 'valor_unitario') {
        pintar(r, col, l.valor_unitario, fundo, { alinha: 'right', fmt: FMT_BRL });
      } else if (c.chave === 'difValor') {
        pintar(r, col, difValor, fundo, {
          negrito: alerta,
          cor: difValor < 0 ? COR.vermelho : COR.preto,
          alinha: 'right',
          fmt: FMT_BRL,
        });
      } else if (c.chave === 'diferenca') {
        pintar(r, col, l.diferenca, fundo, {
          negrito: alerta,
          cor: l.diferenca < 0 ? COR.vermelho : COR.preto,
          fmt: FMT_NUM,
        });
      } else {
        pintar(r, col, (l[c.chave as keyof LinhaExportacao] as number | undefined) ?? 0, fundo, {
          fmt: FMT_NUM,
        });
      }
    });
  });

  // ── TOTAL ────────────────────────────────────────────────────────────────
  // SUBTOTAL(9) e não SUM: respeita o filtro automático, então filtrar por
  // "só divergências" mostra o total daquele recorte, não o geral.
  const rt = R0 + op.linhas.length;
  colunas.forEach((c, j) => {
    const col = j + 1;
    const letra = ws.getColumn(col).letter;
    const somavel = !ehTexto(c);
    if (j === 0) {
      pintar(rt, col, 'TOTAL', COR.dif, { negrito: true, cor: COR.branco, alinha: 'left' });
    } else if (somavel && c.chave !== 'valor_unitario') {
      const moeda = c.chave === 'difValor';
      pintar(rt, col, { formula: `SUBTOTAL(9,${letra}${R0}:${letra}${rt - 1})` }, COR.dif, {
        negrito: true,
        cor: COR.branco,
        alinha: moeda ? 'right' : 'center',
        fmt: moeda ? FMT_BRL : FMT_NUM,
      });
    } else {
      pintar(rt, col, null, COR.dif, { negrito: true, cor: COR.branco });
    }
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = op.nomeArquivo;
  a.click();
  URL.revokeObjectURL(url);
}
