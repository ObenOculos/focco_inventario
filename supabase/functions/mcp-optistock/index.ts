import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@2.6.0';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'zod';
import {
  focoPorMarca,
  pendenciasDoGrupo,
  resumoFocco,
  resumoOticas,
  resumoPower,
  tabelaDoGrupo,
} from '@/lib/resumoGrupo';
import type { EstoqueExterno, EstoqueInterno } from '@/hooks/usePanoramaQuery';
import type { PecaFocco } from '@/hooks/useFoccoPecasQuery';
import type { EstoquePower } from '@/hooks/usePowerEstoqueQuery';
import type { EstoqueOticas } from '@/hooks/useOticasEstoqueQuery';
import type { somarContagens } from '@/lib/centralEstoque';
import type { PeriodoFocco } from '@/hooks/useFoccoMesQuery';
import {
  FORMAS,
  FORMAS_FORA,
  faturada,
  nomeCurto,
  pctCusto,
  porRepresentante,
  somar,
  somarRecebido,
} from '@/lib/faturamentoFocco';

/**
 * Edge Function: conector MCP do OPTISTOCK. O ChatGPT do Fábio consulta o app por aqui.
 *
 * Plano completo em `PLANO_CONECTOR_MCP.md`. Em resumo: a conversa acontece no ChatGPT
 * dele (sem custo por pergunta) e o ChatGPT chama as consultas daqui. Tudo é SOMENTE
 * LEITURA e devolve totais já calculados, para a IA repetir o número e não somar sozinha.
 *
 * Quem entra: só gerente. O token é o mesmo de um login no app (o servidor OAuth do
 * Supabase emite um JWT comum de usuário), então a checagem é a da `erp-consulta`:
 * `getUser` + `profiles.role = 'gerente'`. Foi escrito sem o `withSupabase` do
 * `@supabase/server` porque ele exige chave assimétrica e o projeto assinava em HS256. Em
 * 18/12/2026 a chave virou ES256 (o ChatGPT pede `openid`, e o ID token não sai com HS256);
 * a HS256 ficou como chave anterior e NÃO pode ser revogada: a anon key do app é JWT HS256.
 *
 * Dados do ERP: chama a própria `erp-consulta` repassando o token do usuário. Assim o
 * segredo do gateway, os padrões das consultas e a regra de gerente continuam num lugar só.
 *
 * Por que o `deno.json` desvia módulos: as contas vêm de `src/lib/resumoGrupo.ts`, as
 * MESMAS da aba Central › Geral. Esses arquivos importam TIPOS dos hooks do React, e o
 * Deno monta o grafo de módulos seguindo até os `import type`. O `deno.json` aponta os
 * hooks (e o cliente do Supabase do navegador) para `so-tipos.ts`, um arquivo vazio:
 * tipo some na execução, então nada se perde. O runtime também não aceita import sem
 * extensão, que o Vite aceita: por isso cada arquivo de `src/lib` usado tem a sua linha.
 * Arquivo novo de `src/lib` puxado por estes → uma linha nova no `deno.json`.
 */

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

/**
 * Endereço público do projeto, que o ChatGPT enxerga. Em produção é o próprio SUPABASE_URL.
 * No local, dentro do Docker, SUPABASE_URL é `http://kong:8000`, que o navegador não
 * alcança: por isso `MCP_BASE_URL` no `supabase/functions/.env` (http://127.0.0.1:54421).
 */
const BASE_PUBLICA = (Deno.env.get('MCP_BASE_URL') || SUPABASE_URL).replace(/\/$/, '');
const URL_MCP = `${BASE_PUBLICA}/functions/v1/mcp-optistock`;
const URL_METADADOS = `${URL_MCP}/oauth-protected-resource`;

/** PostgREST corta em 1000 linhas; ver `useEstoqueInventariadoQuery` (o corte já escondeu malas). */
const LOTE = 1000;

function json(corpo: unknown, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json', ...extra },
  });
}

/**
 * 401 com `WWW-Authenticate`: é o que faz o ChatGPT abrir o login. O `resource_metadata`
 * diz onde ler quem emite o token (RFC 9728). Vai no cabeçalho porque o endereço "padrão"
 * dos metadados fica na raiz do domínio (`/.well-known/...`), que é do Supabase, não nosso.
 */
function naoAutenticado(motivo: string): Response {
  return json({ error: motivo }, 401, {
    'WWW-Authenticate': `Bearer resource_metadata="${URL_METADADOS}"`,
  });
}

/** Metadados do recurso protegido: o ChatGPT lê aqui que o login é o do Supabase Auth. */
function metadadosOAuth(): Response {
  return json(
    {
      resource: URL_MCP,
      authorization_servers: [`${BASE_PUBLICA}/auth/v1`],
      bearer_methods_supported: ['header'],
      resource_name: 'OPTISTOCK',
    },
    200,
    { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=3600' }
  );
}

// ── Fontes ──────────────────────────────────────────────────────────────────

class ErroFonte extends Error {}

/**
 * Uma operação da `erp-consulta`, com o token de quem perguntou. Repete uma vez quando o
 * gateway pisca (502/503), como a tela faz com `repetirSeTransitorio`: o Funnel do
 * Tailscale às vezes derruba a primeira conexão.
 *
 * 504 NÃO repete: é a `erp-consulta` desistindo depois de 60 s com o gateway travado
 * (visto em 18/12/2026). Repetir dobraria a espera, o ChatGPT desistiria antes e a fila
 * do gateway travado só cresceria.
 */
async function erp<T>(token: string, operacao: string, params: Record<string, unknown> = {}) {
  for (let tentativa = 1; ; tentativa++) {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/erp-consulta`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ operacao, params }),
    });
    if (r.ok) return (await r.json()) as T;
    if (tentativa < 2 && [502, 503].includes(r.status)) continue;
    let msg = `HTTP ${r.status}`;
    try {
      msg = ((await r.json()) as { error?: string }).error ?? msg;
    } catch {
      /* corpo não-JSON */
    }
    throw new ErroFonte(`${operacao}: ${msg}`);
  }
}

async function estoqueInventariado(db: SupabaseClient) {
  const todos: Record<string, unknown>[] = [];
  for (let inicio = 0; ; inicio += LOTE) {
    const { data, error } = await db
      .rpc('estoque_inventariado')
      .order('codigo_vendedor', { ascending: true })
      .order('codigo_auxiliar', { ascending: true })
      .order('codigo_produto', { ascending: true })
      .range(inicio, inicio + LOTE - 1);
    if (error) throw new ErroFonte(error.message);
    if (!data || data.length === 0) break;
    todos.push(...(data as Record<string, unknown>[]));
    if (data.length < LOTE) break;
  }
  // As linhas da RPC já têm a forma que a Central soma (`somarContagens`).
  return todos as unknown as Parameters<typeof somarContagens>[0];
}

/** O que `useVendedoresQuery` traz e a Central usa: vendedor, código, telefone e se está ativo. */
async function vendedores(db: SupabaseClient) {
  const { data, error } = await db
    .from('profiles')
    .select('codigo_vendedor, nome, telefone, ativo')
    .eq('role', 'vendedor')
    .order('nome');
  if (error) throw new ErroFonte(error.message);
  return data ?? [];
}

/** A fila de `useInventariosAguardandoQuery`, do mais antigo para o mais novo. */
async function aguardando(db: SupabaseClient) {
  const { data, error } = await db
    .from('inventarios')
    .select('id, codigo_vendedor, data_inventario, status, itens_inventario (id)')
    .in('status', ['pendente', 'revisao'])
    .order('data_inventario', { ascending: true });
  if (error) throw new ErroFonte(error.message);
  return (data ?? []).map((i) => ({
    id: i.id as string,
    codigo_vendedor: i.codigo_vendedor as string,
    data_inventario: i.data_inventario as string,
    status: i.status as 'pendente' | 'revisao',
    itens_contados: (i.itens_inventario as unknown[] | null)?.length ?? 0,
  }));
}

const valor = <T,>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : undefined);

function registrarFalhas(rs: Record<string, PromiseSettledResult<unknown>>) {
  for (const [nome, r] of Object.entries(rs)) {
    if (r.status === 'rejected') console.error(`mcp-optistock: ${nome} falhou:`, String(r.reason));
  }
}

// ── Consultas (tools) ───────────────────────────────────────────────────────

async function estoqueGrupo(token: string, db: SupabaseClient) {
  const consultadoEm = new Date();
  const [interno, externo, pecas, power, oticas, vend, contados, fila] = await Promise.allSettled([
    erp<{ dados: EstoqueInterno[] }>(token, 'estoque', { nivel: 'modelo' }),
    erp<{ dados: EstoqueExterno[] }>(token, 'estoque-externo', { nivel: 'categoria' }),
    erp<{ pecas: PecaFocco[]; dias_de_venda?: number }>(token, 'focco-pecas'),
    erp<EstoquePower>(token, 'power-estoque'),
    erp<EstoqueOticas>(token, 'oticas-estoque'),
    vendedores(db),
    estoqueInventariado(db),
    aguardando(db),
  ]);
  registrarFalhas({ interno, externo, pecas, power, oticas, vend, contados, fila });

  const i = valor(interno);
  const e = valor(externo);
  const p = valor(power);
  const o = valor(oticas);
  const focco = i && e ? resumoFocco(i.dados, e.dados, valor(pecas), consultadoEm) : null;
  const lentes = p ? resumoPower(p) : null;
  const lojas = o ? resumoOticas(o) : null;
  const pendencias = pendenciasDoGrupo({
    vendedores: valor(vend),
    contados: valor(contados),
    fila: valor(fila),
    power: lentes,
    oticas: o,
  });
  return tabelaDoGrupo({ focco, power: lentes, oticas: lojas }, pendencias, {
    focco: !focco,
    power: !lentes,
    oticas: !lojas,
  });
}

/** Hoje no fuso da empresa, AAAA-MM-DD. O Deno roda em UTC: às 22h daqui já seria amanhã. */
const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const agoraSP = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const dinheiro = (n: number) => Math.round(n * 100) / 100;

/** O mesmo teto da tela de Faturamento: o gateway recusa mais que isso. */
const MAX_DIAS = 400;

class ErroPedido extends Error {}

function conferirPeriodo(de: string, ate: string) {
  const dias = (Date.parse(ate) - Date.parse(de)) / 86_400_000;
  if (Number.isNaN(dias)) throw new ErroPedido('Datas inválidas: use AAAA-MM-DD.');
  if (dias < 0) throw new ErroPedido("'de' é depois de 'ate'.");
  if (dias > MAX_DIAS) throw new ErroPedido(`Período longo demais: no máximo ${MAX_DIAS} dias.`);
}

/**
 * Faturamento da Focco, com as contas da tela Central › Focco › Faturamento
 * (`src/lib/faturamentoFocco.ts`): entra a nota de venda não cancelada que gera
 * financeiro; custo e unidades são dessas mesmas notas. Sem lista de clientes.
 */
async function faturamentoFocco(token: string, de: string, ate: string) {
  conferirPeriodo(de, ate);
  const d = await erp<PeriodoFocco>(token, 'focco-periodo', { de, ate });
  const faturadas = d.notas.filter(faturada);
  const soma = somar(faturadas);
  const ativas = d.notas.filter((n) => !n[7]);
  const linha = (rotulo: string, notas: typeof d.notas, motivo?: string) => {
    const s = somar(notas);
    return {
      forma: rotulo,
      ...(motivo ? { por_que_fica_fora: motivo } : {}),
      venda: dinheiro(s.valor),
      custo: dinheiro(s.custo),
      unidades: s.pecas,
      documentos: s.notas,
    };
  };
  const dentro = FORMAS.map(({ forma, rotulo }) =>
    linha(rotulo, ativas.filter((n) => n[6] === forma && n[8]))
  ).filter((l) => l.documentos > 0);
  const fora = [
    ...FORMAS_FORA.map(({ forma, rotulo, motivo }) =>
      linha(rotulo, ativas.filter((n) => n[6] === forma), motivo)
    ),
    linha('Canceladas', d.notas.filter((n) => n[7]), 'não aconteceram'),
  ].filter((l) => l.documentos > 0);
  const representantes = porRepresentante(d.notas, d.recebidos)
    .sort((a, b) => b.valor - a.valor)
    .map((r) => ({
      codigo: r.codigo,
      representante: nomeCurto(r.nome),
      venda: dinheiro(r.valor),
      custo: dinheiro(r.custo),
      unidades: r.pecas,
      documentos: r.notas,
      // Só o dinheiro (a soma bate com `recebido.em_dinheiro`): com o nome genérico o
      // ChatGPT comparava com o total que inclui as baixas sem dinheiro.
      recebido_em_dinheiro: dinheiro(r.recebido),
    }));
  return {
    titulo: 'Faturamento da Focco',
    periodo: { de, ate },
    fonte: 'Ciclone (ERP da Focco)',
    consultado_em: agoraSP(),
    venda: {
      valor: dinheiro(soma.valor),
      custo: dinheiro(soma.custo),
      custo_pct_da_venda: pctCusto(soma),
      unidades: soma.pecas,
      documentos: soma.notas,
      core_eyes: dinheiro(soma.core),
      unidades_core_eyes: soma.pecasCore,
    },
    recebido: {
      em_dinheiro: dinheiro(somarRecebido(d.recebidos.filter((r) => r[6]))),
      baixado_sem_dinheiro: dinheiro(somarRecebido(d.recebidos.filter((r) => !r[6]))),
    },
    como_foi_faturado: dentro,
    fora_da_venda: fora,
    por_representante: representantes,
    observacoes: [
      'Venda = notas de venda que geram financeiro, sem canceladas (a conta da planilha Resumo Gerencial).',
      'Core Eyes é parte da venda, não soma por fora.',
      'Custo é o que a nota guardou no dia da venda.',
      'Recebido é pelo representante do título: pode haver recebido sem venda no período. Por representante, só o recebido em dinheiro.',
    ],
  };
}

/** O estoque da Focco por marca, com as fontes do cartão da Geral (`focoPorMarca`). */
async function estoqueFoccoPorMarca(token: string) {
  const [interno, externo, pecas] = await Promise.allSettled([
    erp<{ dados: EstoqueInterno[] }>(token, 'estoque', { nivel: 'modelo' }),
    erp<{ dados: EstoqueExterno[] }>(token, 'estoque-externo', { nivel: 'categoria' }),
    erp<{ pecas: PecaFocco[] }>(token, 'focco-pecas'),
  ]);
  registrarFalhas({ interno, externo, pecas });
  const i = valor(interno);
  const e = valor(externo);
  if (!i || !e) throw new ErroFonte('estoque do Ciclone indisponível');
  const marcas = focoPorMarca(i.dados, e.dados, valor(pecas)?.pecas);
  const lojas = marcas[0]?.lojas.map((l) => l.rotulo) ?? [];
  const soma = (f: (m: (typeof marcas)[number]) => number) => marcas.reduce((t, m) => t + f(m), 0);
  return {
    titulo: 'Estoque de hoje da Focco por marca',
    fonte: 'Ciclone (ERP da Focco), ao vivo',
    consultado_em: agoraSP(),
    colunas: ['marca', 'peças', ...lojas.map((l) => `unidades ${l}`), 'unidades nas malas', 'unidades total', 'custo', 'preço de venda'],
    linhas: marcas.map((m) => [
      m.marca,
      m.pecas,
      ...m.lojas.map((l) => l.quantidade),
      m.malas,
      m.total,
      dinheiro(m.custo),
      dinheiro(m.venda),
    ]),
    total: {
      pecas: valor(pecas) ? soma((m) => m.pecas ?? 0) : null,
      unidades: soma((m) => m.total),
      malas: soma((m) => m.malas),
      custo: dinheiro(soma((m) => m.custo)),
      venda: dinheiro(soma((m) => m.venda)),
    },
    observacoes: [
      'Marca = coleção no Ciclone. Só óculos, como o cartão Focco do Estoque do grupo: o total bate com ele.',
      'Peças = referência + cor com saldo; unidades = quantidade. Peças null = lista de peças fora do ar.',
      'Custo e preço de venda pelo cadastro de hoje.',
    ],
  };
}

const STATUS: Record<string, string> = {
  pendente: 'aguardando aprovação',
  revisao: 'em revisão',
  aprovado: 'aprovado',
  baixado: 'baixado',
};

/** Últimos inventários (contagens de mala) do banco do app, com peças e unidades contadas. */
async function inventariosRecentes(db: SupabaseClient, vendedor: string | undefined, limite: number) {
  const { data: perfis, error: e1 } = await db
    .from('profiles')
    .select('codigo_vendedor, nome')
    .eq('role', 'vendedor');
  if (e1) throw new ErroFonte(e1.message);
  const nomes = new Map((perfis ?? []).map((p) => [String(p.codigo_vendedor), String(p.nome)]));

  let codigos: string[] | null = null;
  if (vendedor?.trim()) {
    const alvo = vendedor.trim().toLowerCase();
    codigos = [...nomes.entries()]
      .filter(([cod, nome]) => cod === alvo || nome.toLowerCase().includes(alvo))
      .map(([cod]) => cod);
    if (!codigos.length) {
      return { titulo: 'Inventários', aviso: `Nenhum vendedor encontrado para "${vendedor}".` };
    }
  }

  let q = db
    .from('inventarios')
    .select('id, codigo_vendedor, data_inventario, status')
    .order('data_inventario', { ascending: false })
    .limit(limite);
  if (codigos) q = q.in('codigo_vendedor', codigos);
  const { data: invs, error: e2 } = await q;
  if (e2) throw new ErroFonte(e2.message);
  const lista = invs ?? [];

  // Somar as quantidades aqui: agregar no PostgREST exige uma opção que o projeto não liga.
  const somas = new Map<string, { pecas: number; unidades: number }>();
  const ids = lista.map((i) => i.id as string);
  for (let inicio = 0; ids.length; inicio += LOTE) {
    const { data, error } = await db
      .from('itens_inventario')
      .select('inventario_id, quantidade_fisica')
      .in('inventario_id', ids)
      .order('id')
      .range(inicio, inicio + LOTE - 1);
    if (error) throw new ErroFonte(error.message);
    for (const it of data ?? []) {
      const s = somas.get(it.inventario_id as string) ?? { pecas: 0, unidades: 0 };
      s.pecas += 1;
      s.unidades += Number(it.quantidade_fisica) || 0;
      somas.set(it.inventario_id as string, s);
    }
    if (!data || data.length < LOTE) break;
  }

  return {
    titulo: 'Inventários (contagens de mala) mais recentes',
    fonte: 'banco do OPTISTOCK',
    consultado_em: agoraSP(),
    colunas: ['data', 'vendedor', 'código', 'situação', 'peças contadas', 'unidades contadas'],
    linhas: lista.map((i) => {
      const s = somas.get(i.id as string) ?? { pecas: 0, unidades: 0 };
      return [
        new Date(i.data_inventario as string).toLocaleDateString('pt-BR', {
          timeZone: 'America/Sao_Paulo',
        }),
        nomes.get(String(i.codigo_vendedor)) ?? null,
        i.codigo_vendedor,
        STATUS[i.status as string] ?? i.status,
        s.pecas,
        s.unidades,
      ];
    }),
    observacoes: [
      'Peças = códigos distintos contados; unidades = quantidade.',
      'Não traz a divergência contra o ERP: essa conta está na tela Conferência do app.',
    ],
  };
}

/** Erro de entrada ou de fonte vira resposta legível para a IA, não uma exceção crua. */
async function responderTool(fazer: () => Promise<unknown>) {
  try {
    return { content: [{ type: 'text' as const, text: JSON.stringify(await fazer()) }] };
  } catch (e) {
    const fora = e instanceof ErroFonte;
    console.error('mcp-optistock:', String(e));
    return {
      isError: true,
      content: [
        {
          type: 'text' as const,
          text: fora
            ? `Fonte fora do ar ou com erro agora (${(e as Error).message}). Diga ao usuário que não conseguiu o dado; não estime.`
            : e instanceof ErroPedido
              ? (e as Error).message
              : `Erro inesperado: ${String(e)}. Diga que não conseguiu o dado.`,
        },
      ],
    };
  }
}

function montarServidor(token: string, db: SupabaseClient) {
  const server = new McpServer({ name: 'optistock', version: '0.3.0' });
  const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'AAAA-MM-DD');

  // A descrição é o que a IA lê para decidir quando chamar: vocabulário do negócio, e o
  // aviso de que o número já vem pronto.
  server.registerTool(
    'estoque_grupo',
    {
      title: 'Estoque do grupo agora',
      description:
        'Estoque de hoje das três operações do grupo: Focco (óculos, nas lojas e nas malas dos ' +
        'representantes), Power (lentes) e Óticas (lojas). Para cada uma: unidades, peças com ' +
        'saldo, valor a custo, valor a preço de venda (só Focco), unidades vendidas no período, ' +
        'itens em falta, de onde veio o dado e quando foi tirado. Traz também as pendências: ' +
        'contagens de mala a aprovar, malas sem contar, graus zerados e falta entre lojas. ' +
        'Os totais já vêm calculados: repita os números e cite a fonte e a data; não some nem ' +
        'estime. Célula null = a fonte não informa ou está fora do ar: diga que não tem o dado. ' +
        'Peça = produto distinto; unidade = quantidade.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => responderTool(() => estoqueGrupo(token, db))
  );

  server.registerTool(
    'faturamento_focco',
    {
      title: 'Faturamento da Focco num período',
      description:
        'Faturamento da Focco (óculos) entre duas datas: venda, custo e % do custo, unidades ' +
        'vendidas, documentos, quanto foi Core Eyes, quanto foi recebido, como foi faturado ' +
        '(nota fiscal, bloco junto da nota, só bloco), o que fica fora da venda e o total por ' +
        'representante. Use para "quanto vendeu/faturou", "margem", "quem mais vendeu". Para um ' +
        'mês inteiro, de = dia 1 e ate = último dia (ou hoje, se for o mês corrente). Só Focco: ' +
        'Power e Óticas não estão nesta consulta. Os totais já vêm calculados: repita, cite a ' +
        'fonte e o período; não some nem estime. Período máximo de 400 dias.',
      inputSchema: z.object({
        de: data.describe('Primeiro dia, AAAA-MM-DD.'),
        ate: data.describe('Último dia, AAAA-MM-DD (até hoje).'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ de, ate }) => responderTool(() => faturamentoFocco(token, de, ate > hojeSP() ? hojeSP() : ate))
  );

  server.registerTool(
    'estoque_focco_por_marca',
    {
      title: 'Estoque da Focco por marca',
      description:
        'Estoque de hoje da Focco (óculos) por marca (coleção): peças, unidades em cada loja, ' +
        'nas malas e no total, valor a custo e a preço de venda, com o total geral (que bate ' +
        'com o cartão Focco de estoque_grupo). Use para "quanto tenho da marca X", "qual marca tem mais estoque". ' +
        'Os totais já vêm calculados: repita e cite a fonte; não some nem estime. ' +
        'Peça = produto distinto (referência + cor); unidade = quantidade.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => responderTool(() => estoqueFoccoPorMarca(token))
  );

  server.registerTool(
    'inventarios_recentes',
    {
      title: 'Últimos inventários das malas',
      description:
        'Os inventários (contagens da mala dos representantes) mais recentes registrados no ' +
        'OPTISTOCK: data, vendedor, situação (aguardando aprovação, em revisão, aprovado, ' +
        'baixado), peças e unidades contadas. Filtre por vendedor (nome ou parte dele, ou o ' +
        'código). Não traz a divergência contra o ERP. Repita os números; não estime.',
      inputSchema: z.object({
        vendedor: z.string().max(60).optional().describe('Nome (ou parte) ou código do vendedor.'),
        limite: z.number().int().min(1).max(50).optional().describe('Quantos trazer (padrão 15).'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ vendedor, limite }) => responderTool(() => inventariosRecentes(db, vendedor, limite ?? 15))
  );

  return server;
}

// ── Entrada ─────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  // Público: é o que o ChatGPT lê ANTES de ter token.
  const caminho = new URL(req.url).pathname;
  if (caminho.endsWith('/oauth-protected-resource')) {
    if (req.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
      });
    }
    return metadadosOAuth();
  }

  const auth = req.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) return naoAutenticado('Token não fornecido.');
  const token = auth.slice('Bearer '.length);

  const admin = createClient(SUPABASE_URL, SERVICE_KEY);
  const {
    data: { user },
    error,
  } = await admin.auth.getUser(token);
  if (error || !user) return naoAutenticado('Token inválido ou vencido.');

  // Mesma regra da `erp-consulta`: os números são do grupo inteiro, então só gerente.
  const { data: perfil } = await admin.from('profiles').select('role').eq('id', user.id).single();
  if (perfil?.role !== 'gerente') {
    return json({ error: 'Acesso negado. Apenas gerentes usam o conector.' }, 403);
  }

  // Cliente com o token do usuário: as leituras do banco passam pela RLS, como na tela.
  const db = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Servidor novo por requisição: a Edge Function não guarda estado entre chamadas.
  const handler = createMcpHandler(() => montarServidor(token, db));
  return handler.fetch(req);
});
