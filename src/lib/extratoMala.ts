import type { LinhaExibida } from '@/hooks/useCompararInventariosQuery';
import type { NotaDoMovimento } from '@/hooks/useConsultaErpQuery';
import { chavePedido } from '@/hooks/usePedidosConsiderados';
import type { PedidoAberto } from '@/lib/pedidosAbertos';
import type { SecaoRelatorio } from '@/lib/imprimir';

/**
 * Extrato da mala para o VENDEDOR conferir sozinho (Fábio, 22/12/2026, ponto 4): com quanto
 * começou, o que recebeu e de onde, o que saiu e para onde, com quanto deveria terminar, o que
 * contou, e as pendências que explicam uma diferença.
 *
 * É a mesma conta da página da mala (as mesmas linhas e notas, já com as correções do
 * gerente), escrita para quem não vê o sistema: em unidades, sem custo, documento por
 * documento. Sai em PDF pelo `imprimirRelatorio`.
 */

const fmt = (n: number) => n.toLocaleString('pt-BR');
const dia = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const documento = (n: string) => (n.startsWith('Ped.') ? n.replace('Ped.', 'Pedido') : `Nota ${n}`);

interface Documento {
  tipo: NotaDoMovimento['tipo'];
  data: string;
  nota: string;
  cliente: string;
  unidades: number;
  pecas: Set<string>;
}

function porDocumento(notas: readonly NotaDoMovimento[], tipo: NotaDoMovimento['tipo']) {
  const por = new Map<string, Documento>();
  for (const n of notas) {
    if (n.tipo !== tipo) continue;
    const k = `${n.loja}|${n.nota}|${n.data}`;
    const d = por.get(k) ?? {
      tipo,
      data: n.data,
      nota: n.nota,
      cliente: n.cliente ?? '',
      unidades: 0,
      pecas: new Set<string>(),
    };
    d.unidades += n.quantidade;
    d.pecas.add(n.key);
    por.set(k, d);
  }
  return [...por.values()].sort((a, b) => a.data.localeCompare(b.data));
}

export function montarExtratoMala(dados: {
  nome: string;
  /** Período das notas (AAAA-MM-DD). */
  de: string;
  ate: string;
  /** "Contagem de 31/08" ou "Mala vazia em 01/01". */
  partida: string;
  /** "Contagem de 21/10". */
  chegada: string;
  /** As linhas da conta, já com as correções digitadas. */
  linhas: readonly LinhaExibida[];
  notas: readonly NotaDoMovimento[];
  pedidos: readonly PedidoAberto[];
  considerados: ReadonlySet<string>;
}): { titulo: string; subtitulo: string; secoes: SecaoRelatorio[]; rodape: string[] } {
  const { linhas, notas } = dados;
  const soma = (f: (l: LinhaExibida) => number) => linhas.reduce((s, l) => s + f(l), 0);
  const comecou = soma((l) => l.quantidade_a);
  const recebeu = soma((l) => l.remessa);
  const vendeu = soma((l) => l.venda);
  const devolveu = soma((l) => l.retorno);
  const bonificou = soma((l) => l.bonificacao);
  const deveria = soma((l) => l.esperado);
  const contou = soma((l) => l.quantidade_b);
  const dif = contou - deveria;

  const secoes: SecaoRelatorio[] = [
    {
      titulo: 'A conta da mala',
      colunas: ['', 'Unidades'],
      numericas: [1],
      linhas: [
        [`Começou com (${dados.partida})`, comecou],
        ['+ Recebeu do depósito', recebeu],
        ['− Vendeu', vendeu],
        ['− Devolveu ao depósito', devolveu],
        ...(bonificou ? [['− Deu em bonificação', bonificou]] : []),
        ['= Deveria terminar com', deveria],
        [`Contou (${dados.chegada})`, contou],
      ],
      total: [
        dif < 0 ? 'Faltam' : dif > 0 ? 'Sobram' : 'Diferença',
        dif === 0 ? 'Bateu' : fmt(Math.abs(dif)),
      ],
    },
  ];

  const remessas = porDocumento(notas, 'remessa');
  secoes.push({
    titulo: 'O que recebeu',
    nota: remessas.length
      ? 'Cada nota de remessa do depósito para a mala.'
      : 'Nenhuma remessa no período.',
    colunas: ['Data', 'Documento', 'De onde', 'Peças', 'Unidades'],
    numericas: [3, 4],
    linhas: remessas.map((d) => [
      dia(d.data),
      documento(d.nota),
      'Depósito Focco',
      d.pecas.size,
      d.unidades,
    ]),
    total: remessas.length
      ? ['Total', '', '', '', remessas.reduce((s, d) => s + d.unidades, 0)]
      : undefined,
  });

  const vendas = porDocumento(notas, 'venda');
  const retornos = porDocumento(notas, 'retorno');
  const bonificacoes = porDocumento(notas, 'bonificacao');
  const saidas = [
    ...vendas.map(
      (d) => [dia(d.data), documento(d.nota), 'Venda', d.cliente || 'Cliente', d.unidades] as const
    ),
    ...retornos.map(
      (d) => [dia(d.data), documento(d.nota), 'Devolução', 'Depósito Focco', d.unidades] as const
    ),
    ...bonificacoes.map(
      (d) =>
        [dia(d.data), documento(d.nota), 'Bonificação', d.cliente || 'Cliente', d.unidades] as const
    ),
  ].sort((a, b) =>
    a[0].split('/').reverse().join('').localeCompare(b[0].split('/').reverse().join(''))
  );
  secoes.push({
    titulo: 'O que saiu',
    nota: saidas.length
      ? bonificacoes.length
        ? 'Vendas e bonificações (para o cliente) e devoluções (para o depósito).'
        : 'Vendas (para o cliente) e devoluções (para o depósito).'
      : 'Nenhuma saída no período.',
    colunas: ['Data', 'Documento', 'Motivo', 'Para onde', 'Unidades'],
    numericas: [4],
    linhas: saidas.map((s) => [...s]),
    total: saidas.length ? ['Total', '', '', '', saidas.reduce((s, x) => s + x[4], 0)] : undefined,
  });

  // Pendências: o que pode explicar a diferença antes de ela virar ajuste.
  const pendencias: (string | number)[][] = [];
  for (const p of dados.pedidos) {
    if (dados.considerados.has(chavePedido(p.empresa, p.pedido))) {
      if (p.faturadoDepois > 0)
        pendencias.push([
          `Pedido ${p.pedido}: parte já saiu na NF ${p.notasDepois.join(', ')} (contada uma vez só); cancelar o pedido antigo`,
          p.faturadoDepois,
        ]);
      continue;
    }
    pendencias.push([
      `Pedido ${p.pedido} de ${dia(p.emissao.slice(0, 10))} (${p.tipo === 'remessa' ? 'remessa' : 'venda'}) ainda sem nota`,
      p.unidades,
    ]);
  }
  const remessaNaoConfirmada = linhas.reduce(
    (s, l) =>
      s +
      (l.remessa > 0 && l.quantidade_b < l.esperado
        ? Math.min(l.remessa, l.esperado - l.quantidade_b)
        : 0),
    0
  );
  if (remessaNaoConfirmada > 0)
    pendencias.push([
      'Peças recebidas que a contagem não encontrou (conferir o recebimento)',
      remessaNaoConfirmada,
    ]);
  const devolvidaNaMala = linhas.reduce(
    (s, l) =>
      s +
      (l.retorno > 0 && l.quantidade_b > l.esperado
        ? Math.min(l.retorno, l.quantidade_b - l.esperado)
        : 0),
    0
  );
  if (devolvidaNaMala > 0)
    pendencias.push(['Peças com nota de devolução que ainda estão na mala', devolvidaNaMala]);
  secoes.push({
    titulo: 'Pendências que explicam diferença',
    nota: pendencias.length
      ? 'Enquanto estiverem em aberto, a diferença não vira ajuste.'
      : 'Nenhuma pendência no período.',
    colunas: ['Pendência', 'Unidades'],
    numericas: [1],
    linhas: pendencias,
  });

  const divergentes = linhas
    .filter((l) => l.quantidade_b !== l.esperado)
    .sort((a, b) => a.quantidade_b - a.esperado - (b.quantidade_b - b.esperado));
  secoes.push({
    titulo: 'Peça a peça com diferença',
    nota: divergentes.length
      ? `${fmt(linhas.length - divergentes.length)} peças bateram e não aparecem aqui.`
      : 'Todas as peças bateram.',
    colunas: ['Referência e cor', 'Começou', 'Recebeu', 'Saiu', 'Deveria', 'Contou', 'Diferença'],
    numericas: [1, 2, 3, 4, 5, 6],
    linhas: divergentes.map((l) => {
      const d = l.quantidade_b - l.esperado;
      return [
        l.codigo_auxiliar,
        l.quantidade_a,
        l.remessa,
        l.venda + l.retorno + l.bonificacao,
        l.esperado,
        l.quantidade_b,
        d > 0 ? `+${fmt(d)}` : fmt(d),
      ];
    }),
  });

  return {
    titulo: `Extrato da mala · ${dados.nome}`,
    subtitulo: `Movimento de ${dia(dados.de)} a ${dia(dados.ate)} · em unidades`,
    secoes,
    rodape: [
      `Gerado em ${new Date().toLocaleString('pt-BR')}. Notas do Ciclone; contagens do OptiStock.`,
      'Diferença = contou − deveria. Negativo é falta, positivo é sobra.',
    ],
  };
}
