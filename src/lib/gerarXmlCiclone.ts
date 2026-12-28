/**
 * As lojas que emitem o pedido — `pgemp_codigo` no Ciclone.
 *
 * Mora aqui, junto do gerador, porque as TRÊS abas de Exportar XML escolhem uma
 * loja e a lista precisa ser a mesma nas três: uma cópia que ganhasse a Loja 03
 * sozinha geraria pedido para uma empresa que as outras duas não conhecem.
 */
export const LOJAS = [
  { codigo: 1, nome: 'Loja 01' },
  { codigo: 2, nome: 'Loja 02' },
] as const;

export type Loja = (typeof LOJAS)[number];

interface ItemXmlCiclone {
  codigo_auxiliar: string;
  nome_produto: string;
  quantidade: number;
  valor_unitario: number;
}

interface GerarXmlParams {
  codigoVendedor: string;
  nomeVendedor: string;
  codigoLoja: number;
  itens: ItemXmlCiclone[];
  /** Sequência opcional para diferenciar pedidos quando o XML é segmentado em vários arquivos. */
  sequencia?: number;
  /**
   * Vai para a observação do pedido. É o que diz a quem fatura no Ciclone QUAL nota
   * emitir — o pedido em si é o mesmo para remessa, retorno e venda. Omitida, mantém o
   * texto de sempre.
   */
  observacao?: string;
}

function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getDateParts(date: Date) {
  return {
    yyyy: date.getFullYear(),
    mm: String(date.getMonth() + 1).padStart(2, '0'),
    dd: String(date.getDate()).padStart(2, '0'),
    hh: String(date.getHours()).padStart(2, '0'),
    min: String(date.getMinutes()).padStart(2, '0'),
    ss: String(date.getSeconds()).padStart(2, '0'),
  };
}

function generatePedidoNumero(codigoVendedor: string, date: Date, sequencia?: number): string {
  const digits = codigoVendedor.replace(/\D/g, '');
  const { yyyy, mm, dd, hh, min, ss } = getDateParts(date);
  const seq = sequencia && sequencia > 0 ? String(sequencia).padStart(2, '0') : '';
  return `${digits}${yyyy}${mm}${dd}${hh}${min}${ss}${seq}`;
}

function formatDateTime(date: Date): string {
  const { dd, mm, yyyy, hh, min, ss } = getDateParts(date);
  return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss}`;
}

function formatNumber(value: number, decimals = 2): string {
  return value.toFixed(decimals);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function gerarXmlRetornoCiclone({
  codigoVendedor,
  nomeVendedor,
  codigoLoja,
  itens,
  sequencia,
  observacao = 'RETORNO DE ESTOQUE - GERADO AUTOMATICAMENTE',
}: GerarXmlParams): string {
  const pedidoUuid = generateUUID();
  const clienteUuid = generateUUID();
  const now = new Date();
  const dataHora = formatDateTime(now);
  const dataEmissao = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()} 00:00:00`;

  const valorTotal = itens.reduce((acc, item) => acc + item.quantidade * item.valor_unitario, 0);

  // Build item sub-registros
  const itensXml = itens
    .map((item, index) => {
      const subtotal = item.quantidade * item.valor_unitario;
      return `<subregistro><id>ws_api_pedidoitem</id><ws_api_pedido_uuid>${pedidoUuid}</ws_api_pedido_uuid><wsapi_sequecia>${index + 1}</wsapi_sequecia><wsapi_datahoraregistro>${dataHora}</wsapi_datahoraregistro><wsapi_produtocodigo>${escapeXml(item.codigo_auxiliar)}</wsapi_produtocodigo><wsapi_produtonome>${escapeXml(item.nome_produto)}</wsapi_produtonome><wsapi_quantidade>${formatNumber(item.quantidade)}</wsapi_quantidade><wsapi_valorunitario>${formatNumber(item.valor_unitario)}</wsapi_valorunitario><wsapi_tabelapreco>0</wsapi_tabelapreco><wsapi_valortotal>${formatNumber(subtotal)}</wsapi_valortotal><wsapi_observacao></wsapi_observacao><wsapi_extras></wsapi_extras></subregistro>`;
    })
    .join('');

  // Build cliente sub-registro (vendedor as "cliente" for internal adjustment)
  const clienteXml = `<subregistro><id>ws_api_cliente</id><ws_api_cliente_uuid>${clienteUuid}</ws_api_cliente_uuid><ws_api_pedido_uuid>${pedidoUuid}</ws_api_pedido_uuid><pgemp_codigo>${codigoLoja}</pgemp_codigo><pgfll_codigo>1</pgfll_codigo><pgwsm_codigo>1</pgwsm_codigo><wsacl_datahoraregistro>${dataHora}</wsacl_datahoraregistro><wsacl_cliente>${escapeXml(codigoVendedor)}</wsacl_cliente><wsacl_razaosocial>${escapeXml(nomeVendedor)}</wsacl_razaosocial><wsacl_nomefantasia>${escapeXml(nomeVendedor)}</wsacl_nomefantasia><wsacl_cpfcnpj></wsacl_cpfcnpj><wsacl_rgie></wsacl_rgie><wsacl_iesuframa></wsacl_iesuframa><wsacl_cep></wsacl_cep><wsacl_rua></wsacl_rua><wsacl_numero></wsacl_numero><wsacl_complemento></wsacl_complemento><wsacl_bairro></wsacl_bairro><wsacl_cidade></wsacl_cidade><wsacl_estado></wsacl_estado><wsacl_entregacep></wsacl_entregacep><wsacl_entregarua></wsacl_entregarua><wsacl_entreganumero></wsacl_entreganumero><wsacl_entregacomplemento></wsacl_entregacomplemento><wsacl_entregabairro></wsacl_entregabairro><wsacl_entregacidade></wsacl_entregacidade><wsacl_entregaestado></wsacl_entregaestado><wsacl_atividade></wsacl_atividade><wsacl_contatonome></wsacl_contatonome><wsacl_telefone></wsacl_telefone><wsacl_celular></wsacl_celular><wsacl_extras></wsacl_extras></subregistro>`;

  const xml = `<ciclone><id>pedidovenda</id><registro><id>ws_api_pedido</id><ws_api_pedido_uuid>${pedidoUuid}</ws_api_pedido_uuid><pgemp_codigo>${codigoLoja}</pgemp_codigo><pgfll_codigo>1</pgfll_codigo><pgwsm_codigo>1</pgwsm_codigo><wsapd_empresa>${codigoLoja}.:.1</wsapd_empresa><wsapd_origem>FOCCO_BRASIL</wsapd_origem><wsapd_datahoraregistro>${dataHora}</wsapd_datahoraregistro><wsapd_situacao>D</wsapd_situacao><wsapd_pedidouuid></wsapd_pedidouuid><wsapd_pedidonumero>${generatePedidoNumero(codigoVendedor, now, sequencia)}</wsapd_pedidonumero><wsapd_datahoraaberturaemissao>${dataEmissao}</wsapd_datahoraaberturaemissao><wsapd_datahorafechamento>${dataHora}</wsapd_datahorafechamento><wsapd_valorfrete></wsapd_valorfrete><wsapd_valortotal>${formatNumber(valorTotal)}</wsapd_valortotal><wsapd_valortotalliquido>${formatNumber(valorTotal)}</wsapd_valortotalliquido><wsapd_tipopedido>0</wsapd_tipopedido><wsapd_vendedor>${escapeXml(codigoVendedor)}</wsapd_vendedor><wsapd_condicaopagamento>0</wsapd_condicaopagamento><wsapd_condicaopagamentodesc>A VISTA.</wsapd_condicaopagamentodesc><wsapd_formapagamento>0</wsapd_formapagamento><wsapd_transportadora>0</wsapd_transportadora><wsapd_transportadoradesc></wsapd_transportadoradesc><wsapd_observacao>${escapeXml(observacao)}</wsapd_observacao><wsapd_versaodados></wsapd_versaodados><wsapd_extras></wsapd_extras>${clienteXml}${itensXml}</registro></ciclone>`;

  return xml;
}

/**
 * O nome do arquivo, na ordem em que se procura na pasta de downloads: o que é, de quem,
 * de quando, loja e preço. Ex.: `So-o-que-faltou_Diego-Silva-65_contagem-21-12-2026_loja-2_preco-venda`.
 *
 * Sem acento, espaço nem símbolo: o arquivo passa pelo Windows e pelo importador do Ciclone.
 */
export function nomeArquivoXml(...partes: (string | false | null | undefined)[]): string {
  return partes
    .filter((p): p is string => !!p)
    .map((p) =>
      p
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
    )
    .filter(Boolean)
    .join('_');
}

export function downloadXml(xmlContent: string, fileName: string) {
  const blob = new Blob([xmlContent], { type: 'application/xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function downloadXmlsAsZip(
  arquivos: { nome: string; conteudo: string }[],
  zipFileName: string
) {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  arquivos.forEach(({ nome, conteudo }) => {
    zip.file(nome, conteudo);
  });
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = zipFileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
