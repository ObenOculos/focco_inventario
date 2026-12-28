import { ehAcessorio, normalizarCodigoErp } from '@/lib/codigoErp';
import type {
  FichaProduto,
  LinhaComparacao,
  LinhaExibida,
} from '@/hooks/useCompararInventariosQuery';
import type { MovimentoErp } from '@/hooks/useConsultaErpQuery';

/**
 * A conta que reconcilia uma contagem física com os movimentos do ERP.
 *
 * ESTE ARQUIVO É A ÚNICA CÓPIA DA FÓRMULA. Duas telas fazem a mesma pergunta —
 * Comparar Inventários ("qual produto divergiu entre A e B") e Conferência ("o que
 * esta contagem deveria ter, segundo as notas") — e o gateway devolve de propósito
 * só o FATO (`/movimentos` agrega remessa e venda por produto e para por aí), para
 * que a conta exista num lugar só. Se ela for reescrita numa das telas, as duas
 * discordam meses depois e ninguém sabe qual está certa.
 */

/**
 * Estoque que a papelada prevê para a contagem seguinte.
 *
 * `ancora` é a quantidade GRAVADA do inventário anterior — não a original, a
 * corrigida. É isso que faz a correção manual fechar: ver `janelaDeReconciliacao`.
 */
export function calcularEsperado(
  ancora: number,
  remessa: number,
  venda: number,
  retorno = 0,
  /** Só quando o gerente marca "Descontar bonificações" na ficha da mala. */
  bonificacao = 0
): number {
  return ancora + remessa - venda - retorno - bonificacao;
}

/**
 * Quanto da remessa a contagem AINDA NÃO confirma.
 *
 * A contagem sozinha não prova recebimento (regra do Fábio, 2026-12-10): só vale
 * comparada com o que o sistema prevê. Bateu ou sobrou, a remessa do produto está
 * confirmada; faltou, fica em aberto a falta — até o tamanho da remessa, porque o que
 * passar disso já faltava antes dela.
 *
 * Em aberto NÃO quer dizer "não chegou": venda sem nota e erro de contagem dão a mesma
 * falta, e o sistema não distingue. Por isso a tela diz "a conferir".
 */
export function remessaAConferir(remessa: number, esperado: number, contou: number): number {
  return Math.min(Math.max(0, remessa), Math.max(0, esperado - contou));
}

/**
 * Quanto do retorno tem nota mas continua na contagem — o espelho da remessa.
 *
 * Existe porque acontece: em 2026-10, das 227 peças devolvidas em nota pelo Sidcley, 222
 * ainda estavam na contagem feita seis dias depois.
 *
 * Nunca passa do contado: com a nota feita DEPOIS da contagem de partida, o previsto fica
 * negativo e a peça que ninguém contou pareceria estar na mala.
 */
export function retornoAindaNaMala(retorno: number, esperado: number, contou: number): number {
  return Math.min(Math.max(0, retorno), Math.max(0, contou - esperado), Math.max(0, contou));
}

/** `2026-06-11` → `2026-06-12`. Sem passar por Date local, que desloca por fuso. */
export function diaSeguinte(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export interface Janela {
  de: string;
  ate: string;
}

/**
 * A janela de movimentos entre duas contagens.
 *
 * COMEÇA NO DIA SEGUINTE À ÂNCORA, e esse `+1` é o que impede a duplicidade de
 * borda. O gateway filtra com `BETWEEN de AND ate` — inclusivo dos dois lados (ver
 * `db.consultar_pedidos`). Com `[dA, dB]` seguido de `[dB, dC]`, a nota emitida
 * exatamente em `dB` entra nas DUAS janelas e a peça é contada duas vezes, sem que
 * nada na tela indique isso. Com `[dA+1, dB]` e `[dB+1, dC]` as janelas ladrilham a
 * linha do tempo, cada nota cai em exatamente uma.
 *
 * O lado escolhido também é o honesto: a contagem de `dA` já reflete tudo que
 * aconteceu até o fim de `dA`. A consulta ao ERP é por DATA e `data_inventario` tem
 * hora, então uma das duas pontas do dia sempre erra — errar por omissão é melhor:
 * omissão vira uma divergência visível uma vez, duplicidade infla em silêncio.
 *
 * ⚠️ O QUE ESTA FUNÇÃO NÃO RESOLVE: a nota emitida DEPOIS do envio físico. A
 * mercadoria saiu antes da contagem de 11/06 (e está contada nela), mas a nota é de
 * 18/06 e cai na janela seguinte — a peça aparece duas vezes. Nenhuma regra de data
 * conserta isso, porque o ERP não guarda a data física. O que salva é a defasagem ser
 * de FASE, não de quantidade: a mesma nota vira SOBRA na janela que termina antes da
 * emissão e FALTA na janela que a contém. Corrigir o inventário anterior para o
 * Esperado acerta as duas de uma vez — e acerta em definitivo porque a âncora da
 * próxima janela é a quantidade GRAVADA, já corrigida.
 */
export function janelaDeReconciliacao(dataAncora: string, dataFinal: string): Janela {
  return { de: diaSeguinte(dataAncora), ate: dataFinal };
}

/** Início posterior ao fim é janela vazia — e uma consulta que não pode dar certo. */
export function janelaValida(j: { de: string | null; ate: string | null }): boolean {
  return !!j.de && !!j.ate && j.de <= j.ate;
}

/** O movimento agregado de um produto, como o gateway devolve. */
export interface MovimentoDoProduto {
  remessa: number;
  venda: number;
}

export const SEM_MOVIMENTO_DO_PRODUTO: MovimentoDoProduto = { remessa: 0, venda: 0 };

/**
 * Lê os dois mapas de movimento de uma vez.
 *
 * São dois porque cada lado tem a SUA janela: a data em que o ERP registra a remessa
 * não é a em que a mercadoria entra na mala, e a venda costuma ser faturada depois da
 * entrega. Quando as janelas coincidem — que é o padrão — as chaves de cache ficam
 * idênticas e o react-query faz uma requisição só.
 */
export function movimentoDoProduto(
  chave: string,
  remessaPorChave: ReadonlyMap<string, { remessa: number }>,
  vendaPorChave: ReadonlyMap<string, { venda: number }>
): MovimentoDoProduto {
  return {
    remessa: remessaPorChave.get(chave)?.remessa ?? 0,
    venda: vendaPorChave.get(chave)?.venda ?? 0,
  };
}

const SEM_RETORNO: ReadonlyMap<string, MovimentoErp> = new Map();

/**
 * Junta as linhas de uma comparação A × B com a remessa e a venda do período.
 *
 * Mora aqui, e não numa das telas, porque Comparar Inventários e a Ficha da mala fazem
 * EXATAMENTE esta junção — e duas cópias dela discordariam no primeiro ajuste. Cobre os
 * três casos que já custaram caro:
 *
 *  - Acessório sai: não entra no inventário físico e o ERP já o exclui; mantê-lo
 *    produziria divergência igual à contagem inteira.
 *  - Produto com movimento que ninguém contou vira linha própria (`so_movimento`), com
 *    preço e categoria do catálogo (`fichas`) — a RPC da comparação só conhece produto
 *    contado, e sem a ficha a linha valeria R$ 0,00 e cairia em "Sem categoria".
 *  - Linha só-movimento que circulou e zerou (remessa 2, venda 2) FICA: divergência
 *    zero, mas omiti-la apaga o rastro e encolhe o denominador da acuracidade.
 *
 * O retorno só entra quando a tela o passa, e só a página da mala passa: é ela que tem a
 * coluna. Descontar numa tela que não mostra o retorno deixaria a conta sem explicação.
 *
 * Sem nenhum movimento, devolve as linhas como a RPC entregou (`esperado` = Qtd A): a
 * fórmula degrada sozinha para `B − A`, sem um segundo caminho de código.
 */
export function reconciliarLinhas(
  linhas: readonly LinhaComparacao[],
  remessaPorChave: ReadonlyMap<string, MovimentoErp>,
  vendaPorChave: ReadonlyMap<string, MovimentoErp>,
  fichas: ReadonlyMap<string, FichaProduto>,
  retornoPorChave: ReadonlyMap<string, MovimentoErp> = SEM_RETORNO
): LinhaExibida[] {
  const base = linhas.map((l) => ({
    ...l,
    remessa: 0,
    venda: 0,
    retorno: 0,
    bonificacao: 0,
    esperado: l.quantidade_a,
    so_movimento: false,
  }));
  if (remessaPorChave.size === 0 && vendaPorChave.size === 0 && retornoPorChave.size === 0)
    return base;

  const usadas = new Set<string>();
  const reconciliadas = base
    .filter((l) => !ehAcessorio(l.codigo_auxiliar))
    .map((l) => {
      const chave = normalizarCodigoErp(l.codigo_auxiliar);
      usadas.add(chave);
      const { remessa, venda } = movimentoDoProduto(chave, remessaPorChave, vendaPorChave);
      const retorno = retornoPorChave.get(chave)?.retorno ?? 0;
      const bonificacao = vendaPorChave.get(chave)?.bonificacao ?? 0;
      const esperado = calcularEsperado(l.quantidade_a, remessa, venda, retorno, bonificacao);
      return {
        ...l,
        remessa,
        venda,
        retorno,
        bonificacao,
        esperado,
        diferenca: l.quantidade_b - esperado,
      };
    });

  const chavesDeMovimento = new Set([
    ...remessaPorChave.keys(),
    ...vendaPorChave.keys(),
    ...retornoPorChave.keys(),
  ]);
  const soMovimento: LinhaExibida[] = [...chavesDeMovimento]
    .filter((k) => !usadas.has(k))
    .map((k) => {
      const r = remessaPorChave.get(k);
      const v = vendaPorChave.get(k) ?? retornoPorChave.get(k);
      const retorno = retornoPorChave.get(k)?.retorno ?? 0;
      const { remessa, venda } = movimentoDoProduto(k, remessaPorChave, vendaPorChave);
      // Ninguém contou: a âncora é zero. É a mesma fórmula, não um caso à parte.
      const bonificacao = vendaPorChave.get(k)?.bonificacao ?? 0;
      const esperado = calcularEsperado(0, remessa, venda, retorno, bonificacao);
      const ficha = fichas.get(k);
      return {
        codigo_auxiliar: r?.codigo_auxiliar ?? v?.codigo_auxiliar ?? k,
        nome_produto: r?.nome ?? v?.nome ?? k,
        valor_unitario: ficha?.valor ?? 0,
        quantidade_a: 0,
        quantidade_b: 0,
        presente_em_a: false,
        presente_em_b: false,
        marca: ficha?.marca ?? null,
        tipo: ficha?.tipo ?? null,
        subtipo: ficha?.subtipo ?? null,
        grupo: ficha?.grupo ?? null,
        remessa,
        venda,
        retorno,
        bonificacao,
        esperado,
        diferenca: -esperado,
        so_movimento: true,
      };
    })
    // Só sai a linha que não movimentou NADA nesta configuração — acontece quando um dos
    // lados está desligado e a chave veio da outra ponta.
    .filter((l) => l.remessa !== 0 || l.venda !== 0 || l.retorno !== 0 || l.bonificacao !== 0);

  return [...reconciliadas, ...soMovimento];
}

/**
 * Códigos (crus) com movimento no ERP que ninguém contou, nem em A nem em B.
 *
 * É a lista que dispara a busca de preço e categoria no catálogo — ver
 * `reconciliarLinhas`. Ordenada para a chave de cache não mudar só porque os mapas
 * mudaram de ordem.
 */
export function codigosSoMovimento(
  linhas: readonly LinhaComparacao[],
  remessaPorChave: ReadonlyMap<string, MovimentoErp>,
  vendaPorChave: ReadonlyMap<string, MovimentoErp>
): string[] {
  const contadas = new Set(
    linhas
      .filter((l) => !ehAcessorio(l.codigo_auxiliar))
      .map((l) => normalizarCodigoErp(l.codigo_auxiliar))
  );
  return [...new Set([...remessaPorChave.keys(), ...vendaPorChave.keys()])]
    .filter((k) => !contadas.has(k))
    .map((k) => remessaPorChave.get(k)?.codigo_auxiliar ?? vendaPorChave.get(k)?.codigo_auxiliar ?? k)
    .sort();
}
