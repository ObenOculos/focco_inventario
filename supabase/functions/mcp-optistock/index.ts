import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@2.6.0';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import {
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

/**
 * Edge Function: conector MCP do OPTISTOCK. O ChatGPT do Fábio consulta o app por aqui.
 *
 * Plano completo em `PLANO_CONECTOR_MCP.md`. Em resumo: a conversa acontece no ChatGPT
 * dele (sem custo por pergunta) e o ChatGPT chama as consultas daqui. Tudo é SOMENTE
 * LEITURA e devolve totais já calculados, para a IA repetir o número e não somar sozinha.
 *
 * Quem entra: só gerente. O token é o mesmo de um login no app (o servidor OAuth do
 * Supabase emite um JWT comum de usuário), então a checagem é a da `erp-consulta`:
 * `getUser` + `profiles.role = 'gerente'`. NÃO usa o `withSupabase` do `@supabase/server`
 * porque ele exige chave de assinatura assimétrica, e o projeto ainda assina em HS256
 * (o JWKS de produção vem vazio, conferido em 18/12/2026).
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

function montarServidor(token: string, db: SupabaseClient) {
  const server = new McpServer({ name: 'optistock', version: '0.2.0' });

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
    async () => {
      const tabela = await estoqueGrupo(token, db);
      return { content: [{ type: 'text', text: JSON.stringify(tabela) }] };
    }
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
