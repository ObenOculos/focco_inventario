# Plano: conector MCP do OPTISTOCK (o ChatGPT do Fábio consulta o app)

**Estado (16/12/2026):** só estudo, nada construído. É a "Opção 5" do `PLANO_CHAT_GESTOR.md`.
A decisão é do Fábio, e depende de um teste que ele mesmo faz no ChatGPT (ver "Etapa 0").

---

## 1. O que é MCP, em linguagem simples

MCP (*Model Context Protocol*) é um padrão aberto para uma IA conversar com sistemas de fora.
Pense numa tomada: o ChatGPT de um lado, o OPTISTOCK do outro, e o MCP é o formato do plugue.

- O **cliente MCP** é o ChatGPT (ou o Claude). Ele sabe "ligar na tomada".
- O **servidor MCP** é o que nós construímos: um endereço na internet que responde a três
  perguntas do ChatGPT:
  1. *"Quem é você?"* (`initialize`): nome e versão do conector.
  2. *"O que você sabe fazer?"* (`tools/list`): a lista de consultas, cada uma com nome,
     descrição em português e os parâmetros que aceita.
  3. *"Faça esta consulta"* (`tools/call`): roda uma delas e devolve o resultado.

A IA lê as descrições e **decide sozinha** qual consulta chamar para responder ao Fábio. Nós não
programamos a conversa, só as consultas.

### Por que "ao contrário"

| | Chat no app (já pronto) | Conector MCP |
|---|---|---|
| Quem chama quem | o app chama a OpenAI | o ChatGPT chama o app |
| Quem paga a IA | a empresa, por pergunta (API) | a assinatura do Fábio |
| Onde se conversa | painel "Perguntar" no OPTISTOCK | ChatGPT (site ou celular) |
| De onde vêm os números | o que a tela está mostrando | consultas prontas que a IA escolhe |

---

## 2. Como funciona uma pergunta, passo a passo

Exemplo: o Fábio pergunta *"Quanto a Focco vendeu de 1 a 15 de dezembro?"*

```
┌─────────────────────┐
│ ChatGPT do Fábio    │ 1. lê a lista de consultas do conector "OPTISTOCK"
│ (conta Plus/Pro)    │ 2. escolhe faturamento_periodo(operacao="Focco", de, ate)
└─────────┬───────────┘
          │ 3. HTTPS + token de login do Fábio
          ▼
┌─────────────────────────────────────────────┐
│ Edge Function `mcp-optistock` (Supabase)    │ 4. valida o token (Supabase Auth)
│                                             │ 5. confere profiles.role = 'gerente'
│                                             │ 6. roda a consulta (somente leitura)
└───────┬──────────────────────────┬──────────┘
        │                          │
        ▼                          ▼
  banco do Supabase       gateway do ERP (Tailscale Funnel, o mesmo da `erp-consulta`)
  (inventário, mala,                │
   atividades da TI)                ▼
                            Ciclone / planilhas da Power / SSótica
        │                          │
        └────────────┬─────────────┘
                     ▼ 7. tabela pequena de totais (sem dado de cliente)
           ChatGPT escreve a resposta para o Fábio
```

O que o ChatGPT de fato envia no passo 3 é uma mensagem JSON-RPC, mais ou menos assim:

```json
{ "jsonrpc": "2.0", "id": 7, "method": "tools/call",
  "params": { "name": "faturamento_periodo",
              "arguments": { "operacao": "Focco", "de": "2026-12-01", "ate": "2026-12-15" } } }
```

E o conector responde com o resultado em texto ou JSON, que a IA lê e resume.

---

## 3. Login: como só o Fábio entra

O endereço do conector é público, porque os servidores da OpenAI precisam alcançá-lo. A proteção
é o login, pelo padrão **OAuth 2.1**, que o MCP exige e o ChatGPT já sabe usar.

O Supabase Auth tem um **servidor OAuth 2.1** (em beta, grátis durante o beta) com um guia
específico para MCP. Ou seja, o login do conector é o mesmo usuário e senha do OPTISTOCK.

Como fica para o Fábio, só na primeira vez:
1. No ChatGPT, ele adiciona o conector com o endereço `https://<projeto>.supabase.co/functions/v1/mcp-optistock`.
2. O ChatGPT descobre sozinho onde fazer login, pelos endereços `.well-known` que o conector publica.
3. Abre uma tela do OPTISTOCK: *"O ChatGPT quer ler seus dados do OPTISTOCK. Autorizar?"*
4. Ele entra com o usuário dele e clica em Autorizar. O ChatGPT guarda o token e o renova
   sozinho daí em diante.

Regras:
- Chamada sem token válido recebe 401, e o ChatGPT pede o login de novo.
- Token de quem não é gerente recebe recusa em toda consulta.
- Nunca usar senha ou chave embutida no endereço.
- O Fábio pode revogar o acesso a qualquer momento, no ChatGPT ou no Supabase.

---

## 4. Rede

**Não é preciso abrir porta nem rota na empresa.**
- O conector roda no Supabase, que já é público e com HTTPS.
- Os dados do ERP chegam pelo gateway e pelo Funnel que já existem para a `erp-consulta`.
- **Não recomendado:** rodar o conector no servidor local. Seria preciso expor mais uma porta, e o
  conector cairia junto com o servidor ou o Tailscale.

---

## 5. As consultas (primeira leva)

Todas somente leitura e só com totais. Os nomes e as descrições em português são o que a IA lê
para escolher, então o vocabulário do `PROMPT_SISTEMA` do `chat-gestor` vai para cá.

| Consulta | Parâmetros | O que devolve | De onde vem |
|---|---|---|---|
| `estoque_grupo` | — | Focco, Power e Óticas: peças, unidades, custo, venda, data da fonte | mesma fonte da Central › Geral |
| `faturamento_periodo` | operação, de, até | vendido, custo, margem | gateway (Ciclone) / planilha da Power |
| `estoque_por_marca` | operação, marca? | peças, unidades e custo por marca | gateway |
| `mala_do_vendedor` | vendedor, de, até | Remessa p/ fora · Venda mala · Retorno de remessa, saldo | gateway `mala.py` |
| `ultimos_inventarios` | vendedor? | data, status, peças contadas, divergência | banco do Supabase |
| `pendencias` | — | fontes fora do ar, inventários pendentes | banco + `/saude` do gateway |

Regras de cada consulta:
- Intervalo de datas sempre De:/Até:, com limite (por exemplo, até 1 ano), para não pesar no ERP.
- Resposta curta: no máximo ~200 linhas, sem listagem de cliente final, CPF ou telefone.
- Sempre devolver **de onde veio o número e a data da fonte**, para a IA citar.
- Fase 2, só se o plano dele permitir escrever: `sugerir_pedido_ti`, que cria um rascunho em Atividades da TI.

---

## 6. Como construir: etapas

### Etapa 0: teste de viabilidade (o Fábio faz, sem código)
No ChatGPT dele: **Configurações → Aplicativos e Conectores → Avançado → Modo desenvolvedor**.
Se aparecer a opção de **criar conector** com endereço próprio, segue. Se não aparecer, a opção
cai, ou depende de mudar de plano.

**Atualização 18/12/2026 (decidido: vamos de MCP).** O caminho acima ficou velho. As
Configurações do ChatGPT do Fábio agora mostram **Integrações → Plugins** (não há mais
"Aplicativos e Conectores"). Pela ajuda da OpenAI de hoje ("Connecting custom MCP servers in
ChatGPT"):
- Não precisa mais ligar o Modo desenvolvedor. O teste é: abrir **chatgpt.com/plugins**, clicar
  no **+** e ver se aparece **"Add custom MCP server"** (em português, algo como "Adicionar
  servidor MCP personalizado").
- **Só no site, não no celular.**
- A ajuda diz que servidor MCP próprio é para **Business e Enterprise/Edu**, e não cita o Plus.
  Se o "+" não oferecer servidor próprio, o Plus não serve, e a opção depende de mudar de plano.
- O lado técnico não muda: Streamable HTTP, OAuth com registro dinâmico (DCR) ou CIMD, endereço
  HTTPS público. Pedir o escopo `offline_access` para o ChatGPT receber refresh token.

**ETAPA 0 APROVADA em 18/12/2026.** Na conta do Fábio, pelo chat normal no navegador, Plugins → +
abre o formulário **"Adicionar servidor MCP personalizado"**: Nome, Descrição, Conexão (URL do
servidor ou Túnel), Autenticação (OAuth / Sem autenticação / OAuth ou sem autenticação),
"Configurações avançadas de OAuth" (escopos e método de cadastro do cliente) e o botão
**"Criar como plugin"**. Nada foi criado ainda; a prova final é a Etapa 4. Cuidado: o
Playground (platform.openai.com) é a API paga, não é ali.

### Etapa 1: servidor MCP mínimo, local (cerca de 1 dia)
- Nova Edge Function `supabase/functions/mcp-optistock/` com transporte **Streamable HTTP** (um
  único endereço que recebe POST com JSON-RPC).
- Usar o SDK oficial `@modelcontextprotocol/sdk` (via `npm:` no Deno) ou a base de servidor MCP
  que o Supabase oferece para Edge Functions. Conferir as versões na documentação na hora.
- Só uma consulta: `estoque_grupo`.
- Testar localmente com `npm run db:start` + `supabase functions serve` e o **MCP Inspector**
  (`npx @modelcontextprotocol/inspector`), que simula o ChatGPT.

**ETAPA 1 FEITA em 18/12/2026 (local, sem commit, sem deploy).**
- `supabase/functions/mcp-optistock/` com o SDK `npm:@modelcontextprotocol/server@2.6.0`
  (`createMcpHandler`, servidor novo por requisição). Consulta `estoque_grupo`.
- As contas saíram de `ResumoGeral.tsx` para `src/lib/resumoGrupo.ts`, que a tela e o conector
  usam: o número do ChatGPT é o mesmo do cartão. O `deno.json` do conector aponta os hooks
  do React para um arquivo vazio (`so-tipos.ts`) e lista cada arquivo de `src/lib` usado
  (o runtime não aceita import sem extensão). Explicado no topo do `index.ts`.
- Login: `getUser` + `role = 'gerente'`, como na `erp-consulta`. O `withSupabase` do
  `@supabase/server` ficou de fora porque exige chave assimétrica e o projeto assina em HS256
  (JWKS de produção vazio). ERP: chama a `erp-consulta` repassando o token.
- Teste local (gateway real, banco local): 401 com `WWW-Authenticate` sem token; `initialize`,
  `tools/list` e `tools/call` OK em ~22 s; os totais das três operações bateram com a tela.
  As pendências de mala vieram do banco LOCAL (cópia velha), não valem como conferência.
- Para testar de novo: `npm run db:start`, `supabase/functions/.env` com `ERP_GATEWAY_URL`
  (`http://host.docker.internal:8000`) e `ERP_GATEWAY_SECRET`, `npx supabase functions serve
  --env-file supabase/functions/.env`, usuário local `gerente.mcp@local.test`.

**ETAPA 2 FEITA NO LOCAL em 18/12/2026 (Erick autorizou CLI nova e OAuth).**
- CLI `supabase` 2.111 → **2.122.1** (última 2.x; a 3.x é major e não foi necessária).
- `supabase/config.toml`: `[auth] site_url` local e `[auth.oauth_server]` (enabled, caminho
  `/oauth/autorizar`, registro dinâmico). ⚠️ Nunca `supabase config push` com este arquivo.
- Tela `src/pages/OAuthAutorizar.tsx` (rota `/oauth/autorizar`, fora do AppLayout, como o
  login): só gerente aprova; sem sessão manda ao login e o login devolve para a tela
  (`state.voltarPara` em `Auth.tsx`).
- Conector: `GET .../mcp-optistock/oauth-protected-resource` e 401 com
  `WWW-Authenticate: Bearer resource_metadata="..."`. `MCP_BASE_URL` só no local.
- Teste do fluxo inteiro, simulando o ChatGPT (script, sem navegador): metadados → registro
  dinâmico (201) → authorize (302 para a tela) → consentimento (200) → troca do código com
  PKCE (token com `client_id`) → MCP aceita o token OAuth (200) → refresh (200).
- TELA testada no navegador em 18/12: sem sessão → login → volta para a tela → "ChatGPT quer
  consultar o OPTISTOCK" → Permitir → volta ao cliente com `code` e `state`; o código virou
  token e o conector aceitou. (App local com o cliente do Supabase trocado por alias em
  `node_modules/.optistock-teste/vite.local.config.ts`, porque o `client.ts` tem a URL fixa.)
- `scopes_supported` do Supabase não lista `offline_access`; o refresh funcionou sem ele.
  Se o ChatGPT pedir esse escopo e o Supabase recusar, tirar o escopo no conector do ChatGPT.

**Para ir a produção (Etapa 4):** no painel, Authentication → OAuth Server: ligar, Authorization
Path `/oauth/autorizar`, registro dinâmico ligado; conferir Site URL = endereço da Vercel. Depois
deploy da Vercel (tela) e `supabase functions deploy mcp-optistock` (só com pedido do Erick).

### Etapa 2: login OAuth (cerca de 1 a 2 dias)
- Ativar no painel do Supabase: Authentication → OAuth Server, com registro dinâmico de
  clientes, que o ChatGPT usa para se cadastrar sozinho.
- Criar no app uma **tela de autorização**, rota `/oauth/autorizar`: o usuário faz login, vê
  "ChatGPT quer ler seus dados" e aprova ou recusa. É a peça que o Supabase exige que a gente
  construa. Segue o `DESIGN_SYSTEM.md`.
- No conector: publicar `/.well-known/oauth-protected-resource`, responder 401 com o cabeçalho
  `WWW-Authenticate` quando não houver token, validar o token e conferir `role = 'gerente'`.
- `supabase/config.toml`: `[functions.mcp-optistock] verify_jwt = false`, com a autorização
  feita no corpo, como na `erp-consulta`.

**NO AR em 18/12/2026 (commit e784715).** Painel de produção: Site URL
`https://focco-inventario.vercel.app`, Redirect `https://focco-inventario.vercel.app/**`, OAuth
Server ligado com `/oauth/autorizar` e registro dinâmico (o Supabase de produção anuncia
`offline_access`). Função `mcp-optistock` publicada (bundle de 4,3 MB, carrega `src/lib`);
metadados e 401 conferidos. Tela publicada na Vercel. Painel "Perguntar" do chat antigo
fica FORA do `AppLayout` (código guardado). Endereço do conector:
`https://evsneoercdzzwxmhuxid.supabase.co/functions/v1/mcp-optistock`

**CONECTADO em 18/12/2026.** A 1ª tentativa deu 500 em `/auth/v1/oauth/token`: o ChatGPT
pede `openid` e o Supabase não emite ID token com a chave HS256. Corrigido no painel (JWT Keys →
Migrate JWT secret → Rotate para ECC P-256). A HS256 ficou como "Previous key": **não revogar**,
a anon key do app é um JWT HS256.

### Etapa 3: as demais consultas (cerca de 1 a 2 dias)
- Reaproveitar as chamadas ao gateway que a `erp-consulta` já faz, com os mesmos padrões e regras.
- Revisar as descrições das consultas com perguntas reais do Fábio.

**3 CONSULTAS NOVAS TESTADAS NO LOCAL em 21/12/2026 (sem commit, sem deploy).**
- `faturamento_focco(de, ate)`: contas de `src/lib/faturamentoFocco.ts`. Nov/2026: venda,
  unidades e documentos iguais à tela; formas e representantes somam a venda. `ate` futuro vira
  hoje; período invertido ou > 400 dias volta erro legível. Por representante o recebido é SÓ em
  dinheiro (soma = `recebido.em_dinheiro`): o campo chama `recebido_em_dinheiro` por isso.
- `estoque_focco_por_marca`: `focoPorMarca` em `resumoGrupo.ts`. Total de unidades, peças e
  custo idêntico ao cartão Focco do `estoque_grupo` na mesma hora.
- `inventarios_recentes(vendedor?, limite?)`: banco do app; filtro por nome/código e aviso
  quando o vendedor não existe. No local os dados são a cópia velha (julho).
- NO AR 21/12 (f7f9dfe + deploy da função).

**21/12/2026, observações do Fábio (`Apenas_Para_Consulta/Observações_Fábio_21.12`):**
- **Empresa 1 fora de todo estoque da Focco.** Ela não movimenta desde 24/09/2026 e é cópia da
  migração (Erick: "tudo foi transferido para a loja 2"). Corte num lugar só, no gateway:
  `focco.EMPRESAS_ESTOQUE = [2]`, padrão de `/estoque`, `/estoque-externo`, `/focco/pecas` e da
  parte de estoque de `/focco/mes`. Faturamento e pedidos seguem nas duas. Panorama continua
  podendo escolher a empresa (consulta). O total da Focco caiu
  para menos da metade (a 1 contava a mesma mercadoria de novo); cartão, por marca e por local
  batem entre si.
- `estoque_focco_por_marca × local` → consulta `estoque_focco_por_local`: depósito + mala de cada
  um (nome), peças/unidades/custo, totais depósito/malas/geral, data da posição.
- Óticas → `estoque_oticas_por_loja`: armações/sol/acessórios por loja, unidades e custo, total
  e data; gateway passou a mandar `custo` e `negativo` por loja do produto. As 9 lojas fecham.
- **Movimentação mensal das Óticas: NÃO feita.** A planilha do SSótica é só a foto do dia. Falta
  achar relatório de movimentação no SSótica ou guardar uma foto por dia.
- Armadilha: Supabase local sem resposta nas portas 544xx = Windows reservou a faixa
  (`excludedportrange`); `net stop winnat; net start winnat` como admin.

### Etapa 4: ligar no ChatGPT e testar com o Fábio
- Deploy da função, que só ocorre com o pedido explícito do Erick.
- O Fábio cria o conector (nome "OPTISTOCK", endereço acima, autenticação OAuth) e faz login.
- Bateria de teste: perguntas com resposta conhecida (conferir os números contra a tela) e
  perguntas sem resposta (a IA tem que dizer que não sabe, sem inventar).

**Total estimado:** 4 a 6 dias de trabalho, mais a etapa 0.

---

## 7. Riscos e cuidados

- **Plano do ChatGPT:** as fontes divergem sobre o Plus. O provável é que o Plus aceite
  conectores só de leitura, e que os de escrita exijam Business ou Enterprise. O Modo
  desenvolvedor é beta e há relatos de instabilidade. Por isso existe a etapa 0.
- **Beta dos dois lados:** o servidor OAuth do Supabase também é beta. Uma mudança da OpenAI ou do
  Supabase pode exigir ajuste.
- **Os dados vão para a OpenAI**, do mesmo jeito que na opção paga. Só totais, nunca dado de
  cliente final.
- **A IA pode errar a conta.** As consultas devem devolver os totais já calculados, para a IA só
  repetir e não somar por conta própria.
- **Carga no ERP:** a IA pode chamar várias consultas seguidas. Por isso o limite de intervalo, e
  vale um contador por dia.
- **O painel "Perguntar" no app fica parado.** Pode ser mantido para o futuro ou removido. Decidir
  com o Fábio.

## Fontes
- Supabase, OAuth 2.1 Server: https://supabase.com/docs/guides/auth/oauth-server
- Supabase, MCP Authentication: https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication
- OpenAI, Developer mode: https://developers.openai.com/api/docs/guides/developer-mode.md
- OpenAI Help, Developer mode e conectores MCP: https://help.openai.com/en/articles/12584461-developer-mode-and-full-mcp-connectors-in-chatgpt

**21/12/2026, noite: `estoque_por_produto` (pedido do Fábio pelo ChatGPT).** Ele testou e só via
`estoque_grupo`: o ChatGPT guarda a lista de consultas do dia em que o conector foi ligado (18/12);
as outras já estavam publicadas, falta **atualizar o conector no ChatGPT**. A consulta nova desce ao
modelo: operação (focco/oticas), local (depósito, malas, representante ou loja), tipo (armação,
solar, acessório; sem tipo = só óculos), marca e modelo; total do filtro inteiro mesmo com a lista
cortada. Testada no local: os totais batem com as telas (marca, malas, total da Focco; categoria
por loja das Óticas); "Crateús" não puxa "Crateús Ext".
