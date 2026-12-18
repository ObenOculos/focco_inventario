# Plano — Chat do gestor (ChatGPT dentro do OPTISTOCK)

Pedido do Erick (14/12/2026): o Fábio conversar com o app sobre os números que está vendo.
Plano escrito em 16/12/2026.

**Estado (16/12, fim):** passos 3, 4 e 5 programados, ainda sem commit e sem deploy.
`supabase/functions/chat-gestor/index.ts` (passou no `deno check`),
`src/contexts/ChatGestorContext.tsx`, `src/components/chat/ChatGestor.tsx`, o botão no
`AppLayout` e a aba Geral declarando os números. `typecheck`, `build` e `lint` passaram.
O painel ainda não foi visto logado. Falta: a chave (passos 1 e 2), o deploy (6) e o teste (7).

## O que já existe

- Página **Atividades da TI** (`src/pages/AtividadesTi.tsx`, commit 249a0a5), no ar.
- A tabela `atividades_ti` (migração 20261214180000) já está no remoto, com
  `origem = 'chat'` e `contexto jsonb` (tela, filtros, trecho da conversa) prontos para o chat.

## As regras que governam o resto

1. **O chat só lê.** Responde sobre os números da tela e não cria, muda nem apaga nada no app,
   no banco ou no ERP.
2. **O que ele não sabe vira rascunho de pedido.** Pode ser uma conta que o app não faz ou uma
   tela que o Fábio quer. O chat mostra um cartão "Pedido para a TI" com título e descrição. Só o
   clique do Fábio em **Enviar** grava em `atividades_ti` (pelo cliente, sob RLS de gerente, com
   `origem = 'chat'`).
3. **Ele não inventa número.** Só cita o que veio no contexto da tela. Quando faltar dado, diz
   que falta e oferece o rascunho de pedido. Essa é a regra mais importante do prompt.
4. **A chave nunca chega ao navegador.** Ela fica num segredo do Supabase e só a Edge Function
   a lê, no mesmo padrão da `erp-consulta`.

## Decisões (recomendações aprovadas em 16/12)

| Ponto | Decisão |
|---|---|
| Onde fica a chave | Segredo `OPENAI_API_KEY` no Supabase, lido por uma Edge Function nova `chat-gestor` |
| O que o chat enxerga | Fase 1: **só a tela aberta**, com os filtros e as tabelas de agregados que o Fábio está vendo. Consultar o ERP sozinho fica para a fase 2 |
| Onde aparece | Botão fixo (canto inferior direito) em todas as telas do gerente, no `AppLayout`. Abre um painel lateral (`Sheet`), nunca outra página |
| Quem usa | Só `role = 'gerente'`, conferido **na Edge Function** contra `profiles`, não só na interface |
| Modelo | Segredo `OPENAI_MODEL`, para trocar de modelo sem redeploy. O Erick escolhe o modelo no painel da OpenAI |
| Gasto | Teto de gasto mensal no próprio projeto da OpenAI, e limite de tamanho por pergunta e de contexto na função |

## Como funciona

```
Tela (ex.: Focco › Entradas e saídas)
  └─ useContextoDaTela({ tela, filtros, tabelas })   ← cada tela declara o que mostra
        │
Painel do chat ── pergunta + contexto da tela + últimas mensagens ──► Edge Function chat-gestor
        │                                                          ├─ confere JWT + gerente
        │                                                          ├─ corta contexto grande
        │                                                          └─ chama a API da OpenAI
        ◄── resposta em texto  OU  rascunho {titulo, descricao} ────┘
        │
Fábio clica "Enviar para a TI" → insert em atividades_ti (origem 'chat', contexto = tela+filtros+trecho)
```

### 1. Contexto da tela: `src/contexts/ContextoChatContext.tsx`
- Contexto React com o hook `useContextoDaTela(dados)`. A tela chama o hook com o nome dela, os
  filtros ativos (De/Até, marca, vendedor…) e as **tabelas de agregados já calculadas** (as
  mesmas linhas que ela renderiza). Assim o chat não recalcula nada e o número que ele cita é o
  número da tela.
- A tela que não declarar contexto ainda funciona. O chat avisa que não vê os números dela e
  responde só sobre o assunto em geral, ou oferece o pedido.
- Teto de tamanho: no máximo ~200 linhas por tabela, com o total sempre incluído. A tela manda os
  totais primeiro, para o corte não engolir o que importa.

### 2. Edge Function `supabase/functions/chat-gestor/index.ts`
- Mesmo esqueleto da `erp-consulta`: CORS, `Authorization` → usuário → `profiles.role = 'gerente'`,
  senão 403.
- Monta o prompt de sistema em português, com as regras acima, o vocabulário do negócio
  (peça × unidade, os três estoques, mala = estoque externo, remessa/venda/retorno com os nomes
  do Ciclone) e o contexto da tela em JSON.
- Usa uma ferramenta (function calling) `sugerir_pedido_ti({titulo, descricao})`. Quando o modelo
  a chama, a função devolve o rascunho. **Não grava nada.**
- Limites: pergunta ≤ 2.000 caracteres, histórico ≤ 10 mensagens, contexto ≤ ~60 KB e timeout de 60 s.
- Erros com mensagem amigável: sem chave, sem crédito na OpenAI e tempo esgotado têm, cada um,
  uma frase própria em vez de "erro 500".

### 3. Painel `src/components/chat/ChatGestor.tsx`
- `Sheet` lateral, com o histórico só na memória da sessão (fase 1 não guarda conversa no banco).
- Cabeçalho mostra **o que o chat está vendo** ("Vendo: Focco › Entradas e saídas, 01/11 a
  30/11"), para o Fábio saber de onde vem a resposta.
- Cartão do rascunho de pedido: título e descrição editáveis, botão **Enviar para a TI** e,
  depois, o link "Ver em Atividades da TI".
- Segue o `DESIGN_SYSTEM.md`: tokens semânticos, `Button` pronto, `aria-label` no botão do ícone,
  spinner só dentro do botão.

### 4. Telas que declaram contexto primeiro
As que o Fábio mais abre, nesta ordem:
1. Central › **Geral** (`ResumoGeral.tsx`)
2. Central › **Focco** (faturamento mês a mês, entradas e saídas, estoque por ano)
3. **Ficha da mala** / conta da mala
4. Panorama (4 lentes)

As demais entram depois, uma a uma.

## Passo a passo

| # | Passo | Quem |
|---|---|---|
| 1 | Criar a chave em **platform.openai.com** (API keys) e pôr um teto de gasto em Billing › Limits | Erick |
| 2 | Gravar o segredo **sem passar a chave pelo chat**: `npx supabase secrets set OPENAI_API_KEY=sk-...` (e `OPENAI_MODEL=...`) | Erick |
| 3 | Edge Function `chat-gestor` + teste local com `supabase functions serve` | Claude |
| 4 | Contexto React + painel do chat no `AppLayout` | Claude |
| 5 | Contexto declarado na aba Geral, para validar o fluxo de ponta a ponta | Claude |
| 6 | Deploy da função (`supabase functions deploy chat-gestor`), que só roda com pedido explícito do Erick | Erick autoriza |
| 7 | Teste logado: pergunta com resposta na tela, pergunta sem resposta (tem de virar rascunho) e envio do pedido | Erick + Claude |
| 8 | Contexto nas telas Focco, Ficha da mala e Panorama | Claude |

## Cuidados

- **A assinatura do ChatGPT não paga a API.** O login com Google em platform.openai.com é a mesma
  conta, mas a API é cobrada à parte, por uso, e precisa de crédito ou cartão em Billing.
- **Os números da empresa vão para a OpenAI.** Pela política da OpenAI, os dados enviados pela API
  não treinam modelos por padrão, mas saem da casa. Mandar só agregados da tela (fase 1) já limita
  isso. Não mandar CPF, telefone nem dado de cliente final.
- **O "não inventar" precisa ser testado.** Antes de liberar ao Fábio, fazer perguntas cuja
  resposta não está na tela e confirmar que o chat diz que não sabe, sem chutar um número.

## Fase 2 (não fazer agora)

- O chat consulta o gateway sozinho (ferramentas de leitura `faturamento_mes`, `estoque_marca`,
  …), sempre por rotas que já existem e com a mesma autorização da `erp-consulta`.
- Guardar as conversas no banco (tabela com RLS do próprio autor), se o Fábio quiser rever.
- Contador de uso por dia/usuário para acompanhar o gasto dentro do app.

## PAUSADO em 16/12/2026: esperando a decisão do Fábio

O código está pronto e não foi commitado nem publicado (ver "Estado" no topo). A função usa a
**Responses API** da OpenAI: nos modelos GPT-6, a ferramenta do rascunho de pedido só funciona por ela.

**Por que parou:** a assinatura do ChatGPT Plus não paga o uso pelo app. A API é cobrada à parte e a
conta da OpenAI está sem crédito.

**Opções levadas ao Fábio (preços por milhão de tokens, entrada / saída):**
1. **Grátis:** botão "Copiar para o ChatGPT". O Fábio cola os números da tela no ChatGPT Plus.
   Ainda não foi feito.
2. **Modelo barato no app**, a cerca de R$ 0,01 por pergunta (uns R$ 3 a 5 por mês):
   `gpt-6-luna` ou `claude-haiku-5-5`, os dois a US$ 0,10 / 0,50. Testar a regra de "não inventar
   número" antes de liberar.
3. **Modelo intermediário**, a cerca de R$ 0,10 a 0,20 por pergunta: `gpt-6.1-terra`
   (US$ 1 / 5), `gpt-6.2-sol` (US$ 2 / 10) ou `claude-sonnet-5-5` (US$ 2 / 10).
4. **Escolher o modelo no painel:** dá para fazer, com uma lista fechada na função. Se a lista
   tiver Claude, a chamada ao Claude precisa ser escrita, com o SDK `@anthropic-ai/sdk`.

**Descartado: IA no computador local.** Este PC (i5-2320, 8 GB, sem placa de vídeo) e o servidor
(Xeon E-2224 com 4 núcleos, 16 GB, sem placa de vídeo, Windows Server 2016) são fracos para rodar
um modelo: cada resposta levaria minutos e os erros de conta seriam frequentes. Só valeria com uma
placa de vídeo NVIDIA de 8 GB ou mais. Falta saber se o servidor é o mesmo do Ciclone.

**Segredos no Supabase:** `OPENAI_API_KEY` está gravado. `OPENAI_MODEL` está com o texto literal
`<modelo>` e precisa ser regravado com o nome real, por exemplo `gpt-6.1-terra`.

**Para retomar:** conforme a decisão, (a) gravar `OPENAI_MODEL`, pôr crédito, commit, deploy e
teste; ou (b) trocar para o Claude; ou (c) fazer só o botão "Copiar".

## Opção 5 (sugerida em 16/12): conector MCP, a comunicação ao contrário

**Plano completo, com o que é MCP, o login, as consultas e as etapas: `PLANO_CONECTOR_MCP.md`.**

Ainda não decidida nem construída. Aqui o app não chama a IA. É o ChatGPT do Fábio que chama o
OPTISTOCK: a conversa acontece no ChatGPT (site ou celular) e não há custo por pergunta, porque o
uso entra na assinatura dele.

### O fluxo

```
Fábio pergunta no ChatGPT (conta dele, Plus ou Pro)
  │  1. o ChatGPT decide que precisa de dados e escolhe uma consulta do conector
  ▼
Conector MCP: Edge Function no Supabase (endereço público HTTPS, com login)
  │  2. confere o login: só usuário com profiles.role = 'gerente'
  │  3. roda a consulta pedida, somente leitura
  ├──► banco do Supabase (inventários, mala, atividades)
  └──► gateway do ERP pelo Tailscale Funnel (o mesmo caminho da `erp-consulta`) ──► Ciclone / Power
  │  4. devolve os números (agregados, sem dado de cliente final)
  ▼
ChatGPT monta a resposta para o Fábio
```

Passo a passo de uma pergunta como "quanto a Focco vendeu este mês?":
1. O Fábio pergunta no ChatGPT, com o conector "OPTISTOCK" ligado.
2. O ChatGPT lê a lista de consultas do conector, cada uma com nome e descrição, e escolhe, por
   exemplo, `faturamento_mes(operacao='Focco', de, ate)`.
3. O ChatGPT chama o endereço do conector, levando o token de login do Fábio.
4. O conector valida o token, confere se ele é gerente e busca os dados no banco ou no gateway.
5. O conector devolve uma tabela pequena de agregados, e o ChatGPT responde em texto.

### Login (o endereço é público)

- Primeira vez: ao adicionar o conector, o ChatGPT abre uma tela de login do OPTISTOCK (OAuth).
  O Fábio entra com o usuário dele e autoriza. Depois disso o ChatGPT guarda o token e renova
  sozinho.
- Toda chamada sem token válido, ou de quem não é gerente, recebe recusa. Não usar link com
  senha embutida no endereço.

### Rede

- **Não é preciso liberar porta nem rota na empresa.** O conector roda no Supabase, que já é
  público, e o gateway já está exposto pelo Funnel para a `erp-consulta`.
- Só seria preciso mexer na rede se o conector rodasse no servidor local. Isso não é recomendado:
  seria mais uma porta exposta, e o conector cairia junto com o servidor ou o Tailscale.

### Diferenças para o chat dentro do app

| | Chat no app (pronto) | Conector MCP |
|---|---|---|
| Onde se pergunta | painel "Perguntar" no OPTISTOCK | ChatGPT do Fábio |
| Custo | por pergunta (API) | dentro da assinatura dele |
| De onde vêm os dados | o que a tela está mostrando | consultas prontas que o ChatGPT escolhe |
| Pedido para a TI | rascunho e envio pelo painel | o Plus provavelmente só permite ler; gravar parece exigir Business ou Enterprise |
| Celular | pelo app | pelo app do ChatGPT |

### Pontos de atenção

- **A assinatura tem que ser do Fábio:** Plus ou Pro na conta dele. As fontes não são claras se o
  Plus aceita conector personalizado. A opção fica em "Modo desenvolvedor", ainda em beta e com
  relatos de instabilidade.
- **Teste antes de construir:** pedir ao Fábio para verificar no ChatGPT dele se existe
  Configurações → Aplicativos/Conectores → Modo desenvolvedor, com a opção de criar um conector
  personalizado. Se não existir, a opção 5 cai.
- **O que é reaproveitado:** o padrão de autorização das Edge Functions, a chamada ao gateway da
  `erp-consulta` e o vocabulário do `PROMPT_SISTEMA`, que vira a descrição das consultas.
- **O que é novo:** o servidor MCP, o login OAuth e uma consulta para cada assunto, como
  estoque do grupo, faturamento do mês, mala de um vendedor ou pendências.
- **Os dados vão para a OpenAI do mesmo jeito.** Mandar só agregados, nunca CPF, telefone ou
  cliente final.
