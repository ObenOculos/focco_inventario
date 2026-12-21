import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@2.6.0';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'zod';
import {
  focoPorLocal,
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

/**
 * O estoque da Focco por marca e local (depósito e a mala de cada um), pedido do Fábio em
 * 21/12/2026. Só a empresa 2: o gateway já corta a 1 (`focco.EMPRESAS_ESTOQUE`).
 */
async function estoqueFoccoPorLocal(token: string, marca: string | undefined) {
  const [interno, externo] = await Promise.allSettled([
    erp<{ dados: EstoqueInterno[] }>(token, 'estoque', { nivel: 'produto' }),
    erp<{ dados: EstoqueExterno[] }>(token, 'estoque-externo', { nivel: 'produto' }),
  ]);
  registrarFalhas({ interno, externo });
  const i = valor(interno);
  const e = valor(externo);
  if (!i || !e) throw new ErroFonte('estoque do Ciclone indisponível');
  const alvo = marca?.trim().toUpperCase();
  const linhas = focoPorLocal(i.dados, e.dados).filter((l) => !alvo || l.marca.toUpperCase().includes(alvo));
  if (alvo && !linhas.length) {
    return { titulo: 'Estoque da Focco por local', aviso: `Nenhuma marca encontrada para "${marca}".` };
  }
  const total = (f: (l: (typeof linhas)[number]) => boolean) => {
    const sel = linhas.filter(f);
    return {
      unidades: sel.reduce((t, l) => t + l.unidades, 0),
      custo: dinheiro(sel.reduce((t, l) => t + l.custo, 0)),
    };
  };
  return {
    titulo: 'Estoque da Focco por marca e local',
    fonte: 'Ciclone (ERP da Focco), ao vivo, só a empresa 2',
    data_da_posicao: agoraSP(),
    colunas: ['local', 'código do responsável', 'marca', 'peças', 'unidades', 'custo'],
    linhas: linhas.map((l) => [l.local, l.terceiro, l.marca, l.pecas, l.unidades, dinheiro(l.custo)]),
    total_deposito: total((l) => l.terceiro === null),
    total_malas: total((l) => l.terceiro !== null),
    total_geral: total(() => true),
    observacoes: [
      'Só óculos (receituário e solar), como o cartão Focco: estojo, flanela e expositor ficam fora.',
      'Empresa 1 do Ciclone (sistema antigo) fora: tudo foi transferido para a empresa 2.',
      'Local = o depósito, ou o nome de quem está com a mercadoria. Além dos representantes, pode haver cliente com peça em demonstração ou consignação: o Ciclone guarda os dois no mesmo saldo.',
      'Peça transferida do depósito para uma mala sai do depósito no mesmo lançamento: conta uma vez só no total geral.',
      'Peças = referência + cor com saldo; unidades = quantidade. Peças não somam entre locais (a mesma peça pode estar em vários); por isso os totais trazem só unidades e custo.',
      'Saldo negativo aparece como veio do ERP (saiu mais do que foi registrado como enviado).',
    ],
  };
}

/** "2026-12-21T07:45:10" (horário daqui, sem fuso) → "21/12/2026 07:45". */
const dataHora = (iso: string) => iso.replace(/^(\d{4})-(\d\d)-(\d\d)T?(\d\d:\d\d)?.*$/, (_, a, m, d, h) => `${d}/${m}/${a}${h ? ` ${h}` : ''}`);

/**
 * O estoque atual de cada ótica por categoria (armações, óculos de sol, acessórios), pedido
 * do Fábio em 21/12/2026. A categoria vem do grupo do cadastro, como na aba Óticas.
 */
async function estoqueOticasPorLoja(token: string, loja: string | undefined) {
  const o = await erp<EstoqueOticas>(token, 'oticas-estoque');
  const alvo = loja?.trim().toLowerCase();
  const lojas = o.lojas.filter((l) => !alvo || l.nome.toLowerCase().includes(alvo) || l.codigo === alvo);
  if (!lojas.length) {
    return {
      titulo: 'Estoque das óticas por loja',
      aviso: `Nenhuma loja encontrada para "${loja}". Lojas: ${o.lojas.map((l) => l.nome).join(', ')}.`,
    };
  }
  const grupos = [...new Set(o.grupos.map((g) => g.grupo))];
  const porLoja = lojas.map((l) => {
    const cat = grupos.map((g) => {
      // Como o total da loja: só o saldo positivo; o negativo vai à parte, em `unidades_negativas`.
      let unidades = 0;
      let custo = 0;
      for (const p of o.produtos) {
        const s = p.lojas[l.codigo];
        if (p.grupo !== g || !s) continue;
        unidades += s.saldo - (s.negativo ?? 0);
        custo += s.custo ?? 0;
      }
      return { categoria: g, unidades, custo: dinheiro(custo) };
    });
    return {
      loja: l.nome,
      data_da_posicao: dataHora(l.foto),
      categorias: cat,
      total: { unidades: l.unidades, custo: dinheiro(l.custo) },
      ...(l.sem_custo ? { unidades_sem_custo_no_cadastro: l.sem_custo } : {}),
      ...(l.negativas ? { unidades_negativas: -l.negativas } : {}),
    };
  });
  return {
    titulo: 'Estoque atual das óticas por loja e categoria',
    fonte: 'SSótica (planilha "Posição atual" de cada loja, baixada todo dia às 7h45)',
    consultado_em: agoraSP(),
    lojas: porLoja,
    observacoes: [
      'Unidades = quantidade em estoque. Custo = saldo × custo do cadastro da loja.',
      'Só produto ATIVO no SSótica: saldo em cadastro inativo não vem na planilha.',
      'Unidades sem custo no cadastro (ou com custo absurdo, erro de digitação) contam nas unidades e ficam fora do custo.',
      'Categoria vem do grupo do cadastro; lente é sob encomenda e não entra.',
      'Unidades somam só saldo positivo; cadastro com saldo negativo (erro a corrigir no SSótica) vem à parte em unidades_negativas.',
      'Entradas e saídas por mês: consulta movimentacao_oticas.',
    ],
  };
}

// ── Movimento mensal das Óticas (21/12/2026) ──────────────────────────────────────────────
//
// Entrou = compra, saiu = venda, em unidades, de cada loja em cada mês. Vem da exportação
// mensal da "Posição atual" do SSótica (erp-gateway/oticas_movimento.py). Não há saldo de
// abertura/fechamento nem transferência entre lojas: as observações dizem isso, para o modelo
// não montar "saldo inicial + entrou − saiu".

type Fluxo = { entrou: number; saiu: number; custo_entrou: number; custo_saiu: number };
type MovimentoOticas = {
  meses: {
    mes: string;
    parcial: boolean;
    ate: string | null;
    lojas: (Fluxo & {
      loja: string;
      ate: string | null;
      grupos: (Fluxo & { grupo: string })[];
      marcas: (Fluxo & { marca: string })[];
      sem_custo: number;
      fora_da_soma?: { produto: string; entrou: number; saiu: number }[];
    })[];
  }[];
  lojas: string[];
};

const RE_MES = /^\d{4}-(0[1-9]|1[0-2])$/;

function fluxo(f: Fluxo) {
  return {
    entrou: f.entrou,
    saiu: f.saiu,
    saldo_do_mes: f.entrou - f.saiu,
    custo_entrou: dinheiro(f.custo_entrou),
    custo_saiu: dinheiro(f.custo_saiu),
  };
}

async function movimentacaoOticas(
  token: string,
  f: { loja?: string; de?: string; ate?: string; detalhe?: 'categoria' | 'marca' }
) {
  for (const [nome, v] of [['de', f.de], ['ate', f.ate]] as const) {
    if (v && !RE_MES.test(v)) throw new ErroPedido(`'${nome}' deve ser um mês no formato AAAA-MM.`);
  }
  if (f.de && f.ate && f.de > f.ate) throw new ErroPedido("'de' é depois de 'ate'.");
  const m = await erp<MovimentoOticas>(token, 'oticas-movimento');

  const alvo = semAcento(f.loja ?? '');
  const exata = m.lojas.filter((l) => semAcento(l) === alvo);
  const lojas = !alvo ? m.lojas : exata.length ? exata : m.lojas.filter((l) => semAcento(l).includes(alvo));
  if (!lojas.length) throw new ErroPedido(`Nenhuma loja encontrada para "${f.loja}". Lojas: ${m.lojas.join(', ')}.`);

  // Sem período: os últimos 6 meses, o corrente incluído.
  const todos = m.meses.map((x) => x.mes);
  const de = f.de ?? todos[Math.max(0, todos.length - 6)];
  const ate = f.ate ?? todos[todos.length - 1];
  const meses = m.meses.filter((x) => x.mes >= de && x.mes <= ate);
  if (!meses.length) {
    throw new ErroPedido(`Não há movimento entre ${de} e ${ate}. Meses disponíveis: ${todos[0]} a ${todos[todos.length - 1]}.`);
  }

  const soma = (lista: Fluxo[]): Fluxo =>
    lista.reduce(
      (t, x) => ({
        entrou: t.entrou + x.entrou,
        saiu: t.saiu + x.saiu,
        custo_entrou: t.custo_entrou + x.custo_entrou,
        custo_saiu: t.custo_saiu + x.custo_saiu,
      }),
      { entrou: 0, saiu: 0, custo_entrou: 0, custo_saiu: 0 }
    );

  const porMes = meses.map((x) => {
    const daqui = x.lojas.filter((l) => lojas.includes(l.loja));
    return {
      mes: x.mes,
      ...(x.parcial ? { parcial_ate: x.ate } : {}),
      total: fluxo(soma(daqui)),
      lojas: daqui.map((l) => ({
        loja: l.loja,
        ...fluxo(l),
        ...(l.fora_da_soma?.length ? { fora_da_soma_por_erro_de_cadastro: l.fora_da_soma } : {}),
        ...(f.detalhe === 'marca'
          ? { marcas: l.marcas.map((g) => ({ marca: g.marca, ...fluxo(g) })) }
          : { categorias: l.grupos.map((g) => ({ categoria: g.grupo, ...fluxo(g) })) }),
      })),
    };
  });

  return {
    titulo: 'Entradas e saídas mensais das óticas',
    fonte: 'SSótica (tela "Posição atual" exportada mês a mês, atualizada todo dia às 7h45)',
    consultado_em: agoraSP(),
    periodo: { de, ate },
    lojas,
    total_do_periodo: fluxo(soma(porMes.flatMap((x) => x.lojas.map((l) => ({
      entrou: l.entrou, saiu: l.saiu, custo_entrou: l.custo_entrou, custo_saiu: l.custo_saiu,
    }))))),
    meses: porMes,
    meses_disponiveis: { de: todos[0], ate: todos[todos.length - 1] },
    observacoes: [
      'Entrou = unidades COMPRADAS no mês; saiu = unidades VENDIDAS no mês. saldo_do_mes = entrou − saiu.',
      'NÃO há saldo inicial nem final por mês: o saldo disponível é só o de hoje (estoque_oticas_por_loja). Não calcule saldo de meses passados.',
      'Transferência entre lojas e acerto de inventário não aparecem como compra nem venda.',
      'Só produto ATIVO no SSótica: venda de cadastro depois inativado não aparece.',
      'Custo = unidades × custo de HOJE no cadastro; produto sem custo (ou com custo absurdo) conta nas unidades e fica fora do R$.',
      'Mês com parcial_ate ainda não terminou.',
      'fora_da_soma_por_erro_de_cadastro: lançamento de 200+ unidades de um produto num mês, erro de digitação no SSótica; não entra nos totais. Mencione se aparecer.',
      'Faturamento em R$ das óticas (preço de venda, formas de pagamento) não é esta consulta.',
    ],
  };
}

// ── Estoque por produto (pedido do Fábio pelo ChatGPT, 21/12/2026) ──────────────────────
//
// "Quais modelos OBEN estão no depósito da empresa 2 e quanto tenho de cada um?" e "Quais
// modelos de solar tenho na loja de Crateús?". As outras consultas param na marca (Focco) e na
// categoria (Óticas); esta desce ao modelo, com os filtros que ele listou.

type TipoProduto = 'armacao' | 'solar' | 'acessorio';
const ROTULO_TIPO: Record<TipoProduto, string> = {
  armacao: 'armação',
  solar: 'solar',
  acessorio: 'acessório',
};

const semAcento = (t: string) =>
  t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Ciclone: o tipo do produto ('OCULOS ...' receituário ou solar; o resto é acessório). */
function tipoFocco(tipo: string | null | undefined): TipoProduto {
  const t = semAcento(tipo ?? '');
  if (!t.startsWith('oculos')) return 'acessorio';
  return t.includes('solar') ? 'solar' : 'armacao';
}

/** SSótica: o grupo que o gateway já normalizou (Armações, Óculos de sol, Acessórios). */
function tipoOtica(grupo: string): TipoProduto {
  const g = semAcento(grupo);
  if (g.startsWith('arma')) return 'armacao';
  return g.includes('sol') ? 'solar' : 'acessorio';
}

interface LinhaModelo {
  modelo: string;
  descricao: string;
  marca: string;
  tipo: TipoProduto;
  cores: Set<string>;
  unidades: number;
  custo: number;
  deposito: number;
  malas: number;
}

interface FiltrosProduto {
  operacao: 'focco' | 'oticas';
  local?: string;
  tipo?: TipoProduto;
  marca?: string;
  modelo?: string;
  limite: number;
}

function fecharLista(linhas: LinhaModelo[], limite: number) {
  linhas.sort((a, b) => b.unidades - a.unidades || a.modelo.localeCompare(b.modelo));
  return {
    total: {
      modelos: linhas.length,
      unidades: linhas.reduce((t, l) => t + l.unidades, 0),
      custo: dinheiro(linhas.reduce((t, l) => t + l.custo, 0)),
    },
    mostrando: Math.min(limite, linhas.length),
    corte: linhas.slice(0, limite),
  };
}

async function estoquePorProduto(token: string, f: FiltrosProduto) {
  return f.operacao === 'focco' ? estoqueProdutoFocco(token, f) : estoqueProdutoOticas(token, f);
}

async function estoqueProdutoFocco(token: string, f: FiltrosProduto) {
  const [interno, externo] = await Promise.allSettled([
    erp<{ dados: EstoqueInterno[] }>(token, 'estoque', { nivel: 'produto' }),
    erp<{ dados: EstoqueExterno[] }>(token, 'estoque-externo', { nivel: 'produto' }),
  ]);
  registrarFalhas({ interno, externo });
  const i = valor(interno);
  const e = valor(externo);
  if (!i || !e) throw new ErroFonte('estoque do Ciclone indisponível');

  // Local: depósito, todas as malas, ou a mala de alguém (nome ou parte dele).
  const local = semAcento(f.local ?? '');
  const soDeposito = /^(deposito|empresa 2|loja 2|loja 02|focco 02)/.test(local);
  const soMalas = local === 'malas' || local === 'mala' || local === 'todas as malas';
  const terceiros = [...new Set(e.dados.map((x) => x.terceiro))];
  const quem = local && !soDeposito && !soMalas
    ? terceiros.filter((t) => semAcento(t).includes(local))
    : [];
  if (local && !soDeposito && !soMalas && !quem.length) {
    throw new ErroPedido(
      `Nenhum local encontrado para "${f.local}". Use "depósito", "malas" ou o nome de um ` +
        `representante: ${terceiros.filter(Boolean).sort().join(', ')}.`
    );
  }

  const marca = semAcento(f.marca ?? '');
  const modelo = semAcento(f.modelo ?? '');
  const por = new Map<string, LinhaModelo>();
  const somar = (
    l: {
      marca: string;
      tipo: string;
      codigo_produto?: string | number | null;
      nome_produto?: string | null;
      codigo_auxiliar?: string;
      cor?: string | number | null;
      quantidade: number;
      custo: number;
    },
    ondeDeposito: boolean
  ) => {
    const tipo = tipoFocco(l.tipo);
    // Sem tipo pedido = óculos (armação + solar), o mesmo recorte do estoque de 32 mil da tela;
    // sem isso, "modelos OBEN" abria com 6 mil flanelas. Acessório só quando pedido.
    if (f.tipo ? tipo !== f.tipo : tipo === 'acessorio') return;
    if (marca && !semAcento(l.marca).includes(marca)) return;
    const ref = String(l.codigo_produto ?? l.codigo_auxiliar ?? '?');
    const desc = l.nome_produto ?? '';
    if (modelo && !semAcento(`${ref} ${desc} ${l.codigo_auxiliar ?? ''}`).includes(modelo)) return;
    const m = por.get(ref) ?? {
      modelo: ref,
      descricao: desc,
      marca: l.marca,
      tipo,
      cores: new Set<string>(),
      unidades: 0,
      custo: 0,
      deposito: 0,
      malas: 0,
    };
    m.unidades += l.quantidade;
    m.custo += l.custo;
    if (ondeDeposito) m.deposito += l.quantidade;
    else m.malas += l.quantidade;
    if (l.quantidade > 0) m.cores.add(String(l.cor ?? l.codigo_auxiliar ?? ''));
    por.set(ref, m);
  };
  if (!soMalas && !quem.length) for (const l of i.dados) somar(l, true);
  if (!soDeposito) {
    for (const l of e.dados) if (!quem.length || quem.includes(l.terceiro)) somar(l, false);
  }

  // Modelo com saldo zero no recorte não é resposta a "o que tenho".
  const linhas = [...por.values()].filter((m) => m.unidades !== 0);
  const { total, mostrando, corte } = fecharLista(linhas, f.limite);
  const doLocal = soDeposito
    ? 'depósito da empresa 2'
    : soMalas
      ? 'todas as malas'
      : quem.length
        ? `mala de ${quem.join(', ')}`
        : 'depósito da empresa 2 + malas';
  const separaLocal = !soDeposito && !soMalas && !quem.length;
  return {
    titulo: 'Estoque da Focco por modelo',
    fonte: 'Ciclone (ERP da Focco), ao vivo, só a empresa 2',
    data_da_posicao: agoraSP(),
    filtros: {
      local: doLocal,
      tipo: f.tipo ? ROTULO_TIPO[f.tipo] : 'óculos (armação + solar)',
      marca: f.marca ?? 'todas',
      modelo: f.modelo ?? 'todos',
    },
    total,
    mostrando: `${mostrando} de ${total.modelos} modelos, os de mais unidades primeiro`,
    colunas: [
      'referência',
      'descrição',
      'marca',
      'tipo',
      'cores com saldo',
      ...(separaLocal ? ['unidades no depósito', 'unidades nas malas'] : []),
      'unidades',
      'custo',
    ],
    linhas: corte.map((m) => [
      m.modelo,
      m.descricao,
      m.marca,
      ROTULO_TIPO[m.tipo],
      m.cores.size,
      ...(separaLocal ? [m.deposito, m.malas] : []),
      m.unidades,
      dinheiro(m.custo),
    ]),
    observacoes: [
      'Modelo = referência do Ciclone; as cores dela estão somadas na linha.',
      'Empresa 1 do Ciclone (sistema antigo) fora: tudo foi transferido para a empresa 2.',
      'Unidades = saldo líquido (positivo menos negativo), o mesmo critério do estoque de 32 mil unidades da tela.',
      'O total vale para o filtro inteiro, mesmo quando a lista foi cortada.',
      'Tipo: armação = óculos de receituário; solar = óculos de sol; acessório = estojo, flanela e afins. Sem tipo pedido, vêm só óculos (armação + solar).',
    ],
  };
}

async function estoqueProdutoOticas(token: string, f: FiltrosProduto) {
  const o = await erp<EstoqueOticas>(token, 'oticas-estoque');
  // Nome exato antes de "contém": "Crateús" não pode trazer junto "Crateús Ext".
  const alvo = semAcento(f.local ?? '');
  const exata = o.lojas.filter((l) => semAcento(l.nome) === alvo || l.codigo === alvo);
  const lojas = !alvo ? o.lojas : exata.length ? exata : o.lojas.filter((l) => semAcento(l.nome).includes(alvo));
  if (!lojas.length) {
    throw new ErroPedido(
      `Nenhuma loja encontrada para "${f.local}". Lojas: ${o.lojas.map((l) => l.nome).join(', ')}.`
    );
  }
  const marca = semAcento(f.marca ?? '');
  const modelo = semAcento(f.modelo ?? '');
  const linhas: LinhaModelo[] = [];
  for (const p of o.produtos) {
    const tipo = tipoOtica(p.grupo);
    if (f.tipo ? tipo !== f.tipo : tipo === 'acessorio') continue;
    if (marca && !semAcento(p.marca).includes(marca)) continue;
    if (modelo && !semAcento(`${p.codigo} ${p.nome}`).includes(modelo)) continue;
    let unidades = 0;
    let custo = 0;
    for (const l of lojas) {
      const s = p.lojas[l.codigo];
      if (!s) continue;
      // Como o total da loja: só o positivo (o negativo é erro de cadastro, vai à parte).
      unidades += s.saldo - (s.negativo ?? 0);
      custo += s.custo ?? 0;
    }
    if (unidades <= 0) continue;
    linhas.push({
      modelo: p.codigo,
      descricao: p.nome,
      marca: p.marca,
      tipo,
      cores: new Set(),
      unidades,
      custo,
      deposito: 0,
      malas: 0,
    });
  }
  const { total, mostrando, corte } = fecharLista(linhas, f.limite);
  return {
    titulo: 'Estoque das óticas por produto',
    fonte: 'SSótica (planilha "Posição atual" de cada loja, baixada todo dia às 7h45)',
    data_da_posicao: lojas.map((l) => `${l.nome}: ${dataHora(l.foto)}`).join('; '),
    filtros: {
      loja: alvo ? lojas.map((l) => l.nome).join(', ') : 'todas as lojas',
      tipo: f.tipo ? ROTULO_TIPO[f.tipo] : 'óculos (armação + solar)',
      marca: f.marca ?? 'todas',
      modelo: f.modelo ?? 'todos',
    },
    total,
    mostrando: `${mostrando} de ${total.modelos} produtos, os de mais unidades primeiro`,
    colunas: ['código', 'produto', 'marca', 'tipo', 'unidades', 'custo'],
    linhas: corte.map((m) => [
      m.modelo,
      m.descricao,
      m.marca,
      ROTULO_TIPO[m.tipo],
      m.unidades,
      dinheiro(m.custo),
    ]),
    observacoes: [
      'Produto = cadastro do SSótica; o nome descreve o modelo (tipo, marca, material, público).',
      'Só produto ATIVO no SSótica e só saldo positivo, como o total da loja.',
      'Unidades sem custo no cadastro contam nas unidades e ficam fora do custo.',
      'O total vale para o filtro inteiro, mesmo quando a lista foi cortada.',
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
  const server = new McpServer({ name: 'optistock', version: '0.5.0' });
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
    'estoque_focco_por_local',
    {
      title: 'Estoque da Focco por marca e local',
      description:
        'Estoque de hoje da Focco (óculos) por marca e por LOCAL: o depósito e a mala de cada ' +
        'representante (com o nome de quem está com a mercadoria). Para cada marca e local: ' +
        'peças, unidades e valor a custo; no fim, total do depósito, total das malas e total ' +
        'geral, com a data da posição. Use para "onde está o estoque", "quanto tem na mala de X", ' +
        '"quanto de OBEN está no depósito". Filtro opcional de marca (OBEN, POWER, CORE EYES). ' +
        'Os totais já vêm calculados: repita e cite a fonte; não some nem estime. ' +
        'Peça = produto distinto (referência + cor); unidade = quantidade.',
      inputSchema: z.object({
        marca: z.string().max(40).optional().describe('Marca (ou parte do nome), ex.: OBEN, POWER, CORE.'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ marca }) => responderTool(() => estoqueFoccoPorLocal(token, marca))
  );

  server.registerTool(
    'estoque_oticas_por_loja',
    {
      title: 'Estoque das óticas por loja e categoria',
      description:
        'Estoque atual de cada ótica (Óticas Luana e Excellence, dados do SSótica): para cada ' +
        'loja, armações, óculos de sol e acessórios em linhas separadas, com unidades e valor a ' +
        'custo, o total da loja e a data da posição. Filtro opcional pelo nome da loja. Use para ' +
        '"quanto tem de armação na loja X", "estoque das óticas". Para o que entrou e saiu em ' +
        'cada mês use movimentacao_oticas. Repita os números; não estime.',
      inputSchema: z.object({
        loja: z.string().max(60).optional().describe('Nome (ou parte) da loja.'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ loja }) => responderTool(() => estoqueOticasPorLoja(token, loja))
  );

  server.registerTool(
    'movimentacao_oticas',
    {
      title: 'Entradas e saídas mensais das óticas',
      description:
        'Quanto ENTROU (compra) e SAIU (venda) do estoque de cada ótica em cada mês, em unidades ' +
        'e valor a custo, por categoria (armação, solar, acessório) ou por marca. Filtros: loja ' +
        '(nome ou parte), de/ate no formato AAAA-MM (padrão: últimos 6 meses) e detalhe ' +
        '("categoria" ou "marca"). Use para "quanto a loja X vendeu/comprou de armação em ' +
        'novembro", "movimentação mensal das óticas", "qual loja mais girou". Não existe saldo ' +
        'inicial/final por mês nem transferência entre lojas: não calcule. Repita os números e ' +
        'cite fonte e data; não estime.',
      inputSchema: z.object({
        loja: z.string().max(60).optional().describe('Nome (ou parte) da loja; vazio = todas.'),
        de: z.string().max(7).optional().describe('Primeiro mês, AAAA-MM.'),
        ate: z.string().max(7).optional().describe('Último mês, AAAA-MM.'),
        detalhe: z.enum(['categoria', 'marca']).optional().describe('Quebra de cada loja (padrão: categoria).'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (a) => responderTool(() => movimentacaoOticas(token, a))
  );

  server.registerTool(
    'estoque_por_produto',
    {
      title: 'Estoque por modelo, com filtros',
      description:
        'Saldo de hoje MODELO A MODELO, com quantidade e valor a custo de cada um. Escolha a ' +
        'operação (focco = óculos da Focco no Ciclone; oticas = lojas das Óticas no SSótica) e, ' +
        'se quiser, o local (Focco: "depósito", "malas" ou o nome de um representante; Óticas: ' +
        'o nome da loja), o tipo (armacao, solar, acessorio; sem tipo = só óculos, armação + solar), ' +
        'a marca e o modelo/referência. ' +
        'Use para "quais modelos OBEN estão no depósito e quanto de cada", "quais solares tem na ' +
        'loja X", "quanto tenho do modelo Y". Para totais por marca ou por local sem descer ao ' +
        'modelo, prefira estoque_focco_por_local ou estoque_oticas_por_loja. O total já vem ' +
        'calculado para o filtro inteiro: repita e cite a fonte e a data; não some nem estime. ' +
        'Se a lista vier cortada (campo "mostrando"), diga isso e ofereça filtrar mais.',
      inputSchema: z.object({
        operacao: z.enum(['focco', 'oticas']).describe('focco (óculos, Ciclone) ou oticas (lojas, SSótica).'),
        local: z
          .string()
          .max(60)
          .optional()
          .describe('Focco: "depósito", "malas" ou nome do representante. Óticas: nome da loja.'),
        tipo: z.enum(['armacao', 'solar', 'acessorio']).optional().describe('Tipo de produto.'),
        marca: z.string().max(40).optional().describe('Marca (ou parte), ex.: OBEN, POWER, CORE.'),
        modelo: z.string().max(60).optional().describe('Referência ou parte do nome, ex.: OB1108.'),
        limite: z.number().int().min(1).max(500).optional().describe('Quantos modelos listar (padrão 150).'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (a) => responderTool(() => estoquePorProduto(token, { ...a, limite: a.limite ?? 150 }))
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
