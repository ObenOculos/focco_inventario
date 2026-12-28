import { supabase } from '@/integrations/supabase/client';

/**
 * Os três recortes de XML de uma contagem.
 *
 * O recorte é por UNIDADE, não por peça: deveria ter 5 e contou 3 são 3 que bateram
 * (vão em `contagem`) e 2 que faltaram (vão em `falta`). Por peça, essas 3 não sairiam em
 * arquivo nenhum. Por isso "o que bateu e as sobras" é exatamente o que foi contado.
 */
export type RecorteXml = 'contagem' | 'falta' | 'sobra';

export const RECORTES_XML: readonly RecorteXml[] = ['contagem', 'falta', 'sobra'];

export const ROTULO_RECORTE_XML: Record<RecorteXml, string> = {
  contagem: 'O que bateu e as sobras',
  falta: 'Só o que faltou',
  sobra: 'Só o que sobrou',
};

export const EXPLICACAO_RECORTE_XML: Record<RecorteXml, string> = {
  contagem: 'Tudo o que foi contado na mala. O que faltou não entra.',
  falta: 'O que deveria estar na mala e não foi contado: deveria ter − contou.',
  sobra: 'O que foi contado além do que deveria ter: contou − deveria ter.',
};

export const ehRecorteXml = (v: string | null): v is RecorteXml =>
  RECORTES_XML.includes(v as RecorteXml);

export interface ItemRecorte {
  codigo_auxiliar: string;
  nome_produto: string;
  quantidade: number;
}

/** Só as diferenças da conta. A contagem sai dos itens gravados (`buscarItensContados`). */
export function itensDaDiferenca(
  linhas: readonly { codigo_auxiliar: string; nome_produto: string; diferenca: number }[],
  recorte: 'falta' | 'sobra'
): ItemRecorte[] {
  const sinal = recorte === 'falta' ? -1 : 1;
  return linhas
    .filter((l) => l.diferenca * sinal > 0)
    .map((l) => ({
      codigo_auxiliar: l.codigo_auxiliar,
      nome_produto: l.nome_produto,
      quantidade: l.diferenca * sinal,
    }));
}

/**
 * A observação do pedido: é só por ela que quem importa no Ciclone sabe o que o arquivo é.
 * Maiúsculas e sem acento porque o XML sai sem declaração de codificação.
 *
 * @param periodo de onde até onde vai a conta (só falta e sobra dependem dele)
 * @param vendas de quem são as vendas descontadas (só falta e sobra dependem delas)
 * @param filtro marcas/categorias, quando o arquivo não é da mala inteira
 * @param complemento o que o gerente digitou; vai no fim, sem substituir o texto automático
 */
export function observacaoDoRecorte(
  recorte: RecorteXml,
  dataContagem: string,
  {
    periodo,
    vendas,
    filtro,
    complemento,
  }: { periodo?: string; vendas?: string; filtro?: string; complemento?: string } = {}
): string {
  const texto = {
    contagem: `RETORNO DE ESTOQUE - O QUE BATEU E AS SOBRAS: tudo o que foi contado na mala em ${dataContagem}. O que faltou nao esta neste pedido.`,
    falta: `SO O QUE FALTOU na contagem de ${dataContagem}: pecas que deveriam estar na mala e nao foram contadas. Quantidade = deveria ter menos contou.`,
    sobra: `SO O QUE SOBROU na contagem de ${dataContagem}: pecas contadas alem do que deveria ter na mala. Quantidade = contou menos deveria ter.`,
  }[recorte];
  return semAcento(
    [
      texto,
      recorte !== 'contagem' && periodo ? `Conta de ${periodo}.` : '',
      recorte !== 'contagem' && vendas ? `Vendas descontadas: ${vendas}.` : '',
      filtro ? `Somente: ${filtro}.` : '',
      complemento ? soAscii(complemento) : '',
    ]
      .filter(Boolean)
      .join(' ')
  );
}

/** Texto digitado ou colado traz "nº", travessão e aspas curvas, que `semAcento` não troca. */
const soAscii = (s: string) =>
  s
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .normalize('NFKD')
    .replace(/\s+/g, ' ')
    .replace(/[^\x20-\x7e]/g, '')
    .trim();

const semAcento = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

/** Os itens gravados da contagem, com quantidade. */
export async function buscarItensContados(inventarioId: string): Promise<ItemRecorte[]> {
  const itens: ItemRecorte[] = [];
  const BATCH = 1000;
  for (let from = 0; ; from += BATCH) {
    const { data, error } = await supabase
      .from('itens_inventario')
      .select('codigo_auxiliar, quantidade_fisica, nome_produto')
      .eq('inventario_id', inventarioId)
      // Ordem fixa: sem ela, páginas podem repetir ou pular itens no XML.
      .order('id', { ascending: true })
      .range(from, from + BATCH - 1);
    if (error) throw error;
    for (const d of data ?? [])
      itens.push({
        codigo_auxiliar: d.codigo_auxiliar,
        nome_produto: d.nome_produto ?? '',
        quantidade: Number(d.quantidade_fisica) || 0,
      });
    if (!data || data.length < BATCH) break;
  }
  return itens.filter((i) => i.quantidade > 0);
}

/** Nome e preço do cadastro, na tabela escolhida. */
export async function precificarItens(itens: ItemRecorte[], tabela: 'venda' | 'remessa') {
  const codigos = [...new Set(itens.map((i) => i.codigo_auxiliar))];
  const cadastro = new Map<string, { nome: string; valor: number }>();
  for (let i = 0; i < codigos.length; i += 200) {
    const { data, error } = await supabase
      .from('produtos')
      .select('codigo_auxiliar, nome_produto, valor_produto, valor_remessa')
      .in('codigo_auxiliar', codigos.slice(i, i + 200));
    // Sem isto, uma falha de rede geraria o pedido inteiro a R$ 0,00.
    if (error) throw error;
    for (const p of data ?? []) {
      const valor = Number(tabela === 'remessa' ? p.valor_remessa : p.valor_produto) || 0;
      // O mesmo código existe nas duas empresas: fica o maior valor, como na conferência.
      if (valor > (cadastro.get(p.codigo_auxiliar)?.valor ?? -1))
        cadastro.set(p.codigo_auxiliar, { nome: p.nome_produto, valor });
    }
  }
  return itens.map((i) => {
    const p = cadastro.get(i.codigo_auxiliar);
    return {
      ...i,
      nome_produto: p?.nome || i.nome_produto || i.codigo_auxiliar,
      valor_unitario: p?.valor ?? 0,
    };
  });
}
