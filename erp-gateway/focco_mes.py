"""
O mês da Focco: quanto faturou, como faturou e o que entrou e saiu do estoque.

Pedido do Fábio (12/12/2026, áudio): "puxar o valor faturado e como foi faturado no Ciclone"
nos meses em que ele deixou de preencher a planilha (outubro e novembro), e, sobre o estoque,
"confrontar o que sai na nota: faturou tantas peças, porém saíram quantas", com "tudo que
entrar e sair, inclusive o que não tem nota fiscal".

O que se aprendeu medindo (12/12/2026), e que governa as contas daqui:

  - A planilha dele ("Resumo Gerencial") é exatamente: notas de VENDA não canceladas que
    geram financeiro, por vendedor; "Core" = coleção CORE EYES e "OB+PW" = o resto. Outubro
    bate no centavo (R$ 112.452,27). Novembro difere R$ 89,90 porque a planilha foi tirada
    antes de notas de 30/11 serem canceladas e refeitas (com pedido de dezembro): o mês
    "fechado" ainda muda depois, e o número do Ciclone é o que vale.
  - A operação 51024/61024, "VENDA ... BLOCO 50%", NÃO repete a venda: é a outra parte de
    uma nota 51021/61021 do mesmo cliente, com as MESMAS peças e sem mexer no estoque. Os
    valores das duas somam o preço (quase sempre meio a meio; às vezes 1/4 na nota). Por isso
    o valor entra e as peças não: contá-las dobraria a quantidade vendida.
  - 51027, "VENDA S/FIN E EST", não gera financeiro nem baixa estoque. Fica fora do total
    (como na planilha) e é a diferença entre peça faturada e peça que saiu.
  - Assistência (51025/61025) sai do estoque com nota, mas não é venda nem financeiro.

Custo: o item da nota guarda `vdnfp_valorcusto`, o custo UNITÁRIO no momento da venda
(conferido em 14/12/2026: preenchido em 99,5% dos itens de nov/2026). O bloco 50% repete as
peças da nota que ele completa, então o custo dele não conta, como as peças.

Recebido (pedido de 14/12/2026): as baixas de títulos a receber (`fn_crbaixa`), por forma de
pagamento. Renegociação, desconto, perda, devolução e taxa também baixam título, mas não são
dinheiro que entrou: vêm à parte e não somam no recebido. Em nov/2026 entraram ~R$ 318 mil
contra R$ 243 mil faturados: o dinheiro do mês paga vendas de meses anteriores.

O estoque vem do kardex (`eq_produtoespecificomovimento`), como o extrato da peça em
`focco.py`, e pelas mesmas regras de motivo — ver lá. Aqui é o agregado do mês, só de
óculos (o mesmo recorte do cartão "Estoque da Focco" logo acima na tela).

Sem sinal de porcentagem nos comentários de SQL (psycopg2 interpola) e só Latin-1 neles.
"""

from collections import defaultdict
from datetime import date

import db
from focco import EMPRESAS_ESTOQUE, TIPOS_OCULOS, _consultar, _motivo, _texto

# Forma de faturar, pela descrição da operação. A ordem importa: a assistência também se
# chama "... ASSISTÊNCIA BLOCO D. E", e "BLOCO 50" tem de vir antes de "BLOCO".
FORMAS = (
    ("ASSIST", "assistencia"),
    ("S/FIN", "sem_financeiro"),
    ("BLOCO 50", "bloco50"),
    ("BLOCO", "bloco"),
)


def _forma(descricao: str) -> str:
    d = _texto(descricao).upper()
    for chave, forma in FORMAS:
        if chave in d:
            return forma
    return "nota"


# Formas de pagamento do Ciclone (`fn_formapagamento`) que são dinheiro entrando. As demais
# (taxas, desconto, devolução, perda, renegociação, crédito em carteira) baixam o título
# sem dinheiro novo.
FORMAS_DINHEIRO = {1, 2, 3, 5, 6, 7, 8, 11, 12}

# Item a item, porque Core e OB+PW se separam pela coleção do produto. A soma do valor
# líquido dos itens fecha com o total da nota (conferido por vendedor em 2026-11).
_SQL_FATURAMENTO = """
SELECT date_trunc('month', n.vdnfs_datamovimento)::date,
       n.pgven_codigo,
       MAX(ven.pgview_nome),
       MAX(opr.pgopr_descricao),
       COALESCE(n.vdnfs_situacao, '') = 'C',
       n.vdnfs_gerafinanceiro = 'S',
       COALESCE(col.eqcol_descricao, '') LIKE 'CORE%%',
       COALESCE(gen.eqtpr_codigo, 0) = ANY(%(tipos)s),
       COUNT(DISTINCT n.vdnfs_sequencianotafiscal),
       SUM(COALESCE(prod.vdnfp_quantidade, 0)),
       SUM(COALESCE(prod.vdnfp_valorliquidoreal, 0))
FROM vd_notafiscalsaida n
JOIN vd_notafiscalsaidaproduto prod
      ON  n.pgemp_codigo = prod.pgemp_codigo
      AND n.pgfll_codigo = prod.pgfll_codigo
      AND n.vdnfs_sequencianotafiscal = prod.vdnfs_sequencianotafiscal
JOIN pg_operacaofiscal opr ON opr.pgopr_codigo = n.pgopr_codigo
LEFT JOIN eq_produtogenerico gen
      ON gen.pgemp_codigo = n.pgemp_codigo AND gen.eqpdg_codigo = prod.eqpdg_codigo
LEFT JOIN eq_colecao col ON col.eqcol_codigo = gen.eqcol_codigo
LEFT JOIN pg_view_relacionaclnforfun ven ON ven.pgview_codigo = n.pgven_codigo
WHERE n.pgemp_codigo = ANY(%(empresas)s)
  AND n.vdnfs_datamovimento BETWEEN %(de)s AND %(ate)s
  AND (opr.pgopr_descricao ILIKE 'VENDA%%' OR opr.pgopr_descricao ILIKE '%%ASSIST%%')
GROUP BY 1, 2, 5, 6, 7, 8, n.pgopr_codigo
"""

# Kardex agregado por DOCUMENTO e marca: a remessa são duas linhas (depósito sai, mala
# entra) e só juntas dizem o motivo. A operação da nota só importa quando só o depósito
# mexeu (assistência ou perda), como no extrato da peça. A marca vem junto para a tabela
# por marca; o motivo é decidido pelo documento INTEIRO, em `_estoque`, para que separar
# por marca não mude a classificação.
_SQL_KARDEX = """
WITH custo AS (
    -- Último custo de DEPÓSITO de cada produto. A linha da mala traz outro número (na
    -- PW6194, R$ 4,05 contra R$ 15,26 do depósito e da nota); valorizar por ele subestima.
    SELECT DISTINCT ON (c.pgemp_codigo, c.eqpdg_codigo)
           c.pgemp_codigo AS emp, c.eqpdg_codigo AS prod, c.eqpdm_valorcusto AS custo
    FROM eq_produtoespecificomovimento c
    WHERE c.pgemp_codigo = ANY(%(empresas)s)
      AND c.eqpdm_tipoestoquemovimento = 'I' AND c.eqpdm_valorcusto > 0
    ORDER BY c.pgemp_codigo, c.eqpdg_codigo, c.eqpdm_data DESC
),
preco AS (
    -- Preço de tabela do cadastro (o mesmo do Panorama), por filial: fica o maior.
    SELECT pe.pgemp_codigo AS emp, pe.eqpdg_codigo AS prod,
           MAX(COALESCE(pe.eqpde_valorvendaatacado, pe.eqpde_valorvendavarejo, 0)) AS preco
    FROM eq_produtoespecifico pe
    WHERE pe.pgemp_codigo = ANY(%(empresas)s)
    GROUP BY 1, 2
),
k AS (
    SELECT date_trunc('month', k.eqpdm_data)::date AS mes, k.pgemp_codigo AS emp,
           k.pgfll_codigo AS fll, k.eqpdm_documento AS doc, k.eqpdm_funcao AS funcao,
           COALESCE(col.eqcol_descricao, 'SEM MARCA') AS marca,
           SUM(CASE WHEN k.eqpdm_tipoestoquemovimento = 'I' THEN
                   CASE WHEN k.eqpdm_entradasaida = 'E' THEN 1 ELSE -1 END
                   * k.eqpdm_quantidademovimentada ELSE 0 END) AS deposito,
           SUM(CASE WHEN k.eqpdm_tipoestoquemovimento = 'E' THEN
                   CASE WHEN k.eqpdm_entradasaida = 'E' THEN 1 ELSE -1 END
                   * k.eqpdm_quantidademovimentada ELSE 0 END) AS mala,
           -- Em R$, a custo: a linha do depósito pelo custo dela, a da mala pelo do depósito.
           SUM(CASE WHEN k.eqpdm_tipoestoquemovimento = 'I' THEN
                   CASE WHEN k.eqpdm_entradasaida = 'E' THEN 1 ELSE -1 END
                   * k.eqpdm_quantidademovimentada
                   * CASE WHEN k.eqpdm_valorcusto > 0 THEN k.eqpdm_valorcusto
                          ELSE COALESCE(cu.custo, 0) END
                   ELSE 0 END) AS deposito_valor,
           SUM(CASE WHEN k.eqpdm_tipoestoquemovimento = 'E' THEN
                   CASE WHEN k.eqpdm_entradasaida = 'E' THEN 1 ELSE -1 END
                   * k.eqpdm_quantidademovimentada * COALESCE(cu.custo, 0)
                   ELSE 0 END) AS mala_valor,
           -- Em R$ a preço de venda: as duas pontas pelo preço de tabela de hoje.
           SUM(CASE WHEN k.eqpdm_tipoestoquemovimento = 'I' THEN
                   CASE WHEN k.eqpdm_entradasaida = 'E' THEN 1 ELSE -1 END
                   * k.eqpdm_quantidademovimentada * COALESCE(pr.preco, 0)
                   ELSE 0 END) AS deposito_venda,
           SUM(CASE WHEN k.eqpdm_tipoestoquemovimento = 'E' THEN
                   CASE WHEN k.eqpdm_entradasaida = 'E' THEN 1 ELSE -1 END
                   * k.eqpdm_quantidademovimentada * COALESCE(pr.preco, 0)
                   ELSE 0 END) AS mala_venda
    FROM eq_produtoespecificomovimento k
    JOIN eq_produtogenerico gen
      ON gen.pgemp_codigo = k.pgemp_codigo AND gen.eqpdg_codigo = k.eqpdg_codigo
    LEFT JOIN eq_colecao col ON col.eqcol_codigo = gen.eqcol_codigo
    LEFT JOIN custo cu ON cu.emp = k.pgemp_codigo AND cu.prod = k.eqpdg_codigo
    LEFT JOIN preco pr ON pr.emp = k.pgemp_codigo AND pr.prod = k.eqpdg_codigo
    WHERE k.pgemp_codigo = ANY(%(empresas)s)
      AND k.eqpdm_data >= %(de)s
      AND gen.eqtpr_codigo = ANY(%(tipos)s)
    GROUP BY 1, 2, 3, 4, 5, 6
)
SELECT k.mes, k.emp, k.doc, k.funcao, k.deposito, k.mala, k.marca,
       CASE WHEN k.funcao = 'O' AND k.mala = 0 THEN (
            SELECT opr.pgopr_descricao
            FROM vd_notafiscalsaida n
            JOIN pg_operacaofiscal opr ON opr.pgopr_codigo = n.pgopr_codigo
            WHERE n.pgemp_codigo = k.emp AND n.pgfll_codigo = k.fll
              AND CAST(n.pgcln_codigo AS TEXT) = SPLIT_PART(k.doc, ' / ', 1)
              AND CAST(n.vdnfs_numeronotafiscal AS TEXT) = SPLIT_PART(k.doc, ' / ', 2)
            LIMIT 1) END,
       k.deposito_valor, k.mala_valor, k.deposito_venda, k.mala_venda
FROM k
"""

# Uma linha por nota: o detalhe que a tela agrega e filtra (forma, representante, período).
_SQL_NOTAS = """
SELECT n.pgemp_codigo,
       n.vdnfs_sequencianotafiscal,
       n.vdnfs_numeronotafiscal,
       n.vdnfs_datamovimento,
       MAX(cli.pgview_nome),
       n.pgven_codigo,
       MAX(ven.pgview_nome),
       MAX(opr.pgopr_descricao),
       COALESCE(n.vdnfs_situacao, '') = 'C',
       n.vdnfs_gerafinanceiro = 'S',
       SUM(COALESCE(prod.vdnfp_valorliquidoreal, 0)),
       SUM(CASE WHEN COALESCE(col.eqcol_descricao, '') LIKE 'CORE%%'
                THEN COALESCE(prod.vdnfp_valorliquidoreal, 0) ELSE 0 END),
       SUM(CASE WHEN COALESCE(gen.eqtpr_codigo, 0) = ANY(%(tipos)s)
                THEN COALESCE(prod.vdnfp_quantidade, 0) ELSE 0 END),
       SUM(CASE WHEN COALESCE(gen.eqtpr_codigo, 0) = ANY(%(tipos)s)
                 AND COALESCE(col.eqcol_descricao, '') LIKE 'CORE%%'
                THEN COALESCE(prod.vdnfp_quantidade, 0) ELSE 0 END),
       SUM(COALESCE(prod.vdnfp_quantidade, 0) * COALESCE(prod.vdnfp_valorcusto, 0))
FROM vd_notafiscalsaida n
JOIN vd_notafiscalsaidaproduto prod
      ON  n.pgemp_codigo = prod.pgemp_codigo
      AND n.pgfll_codigo = prod.pgfll_codigo
      AND n.vdnfs_sequencianotafiscal = prod.vdnfs_sequencianotafiscal
JOIN pg_operacaofiscal opr ON opr.pgopr_codigo = n.pgopr_codigo
LEFT JOIN eq_produtogenerico gen
      ON gen.pgemp_codigo = n.pgemp_codigo AND gen.eqpdg_codigo = prod.eqpdg_codigo
LEFT JOIN eq_colecao col ON col.eqcol_codigo = gen.eqcol_codigo
LEFT JOIN pg_view_relacionaclnforfun cli ON cli.pgview_codigo = n.pgcln_codigo
LEFT JOIN pg_view_relacionaclnforfun ven ON ven.pgview_codigo = n.pgven_codigo
WHERE n.pgemp_codigo = ANY(%(empresas)s)
  AND n.vdnfs_datamovimento BETWEEN %(de)s AND %(ate)s
  AND opr.pgopr_descricao ILIKE 'VENDA%%'
GROUP BY n.pgemp_codigo, n.pgfll_codigo, n.vdnfs_sequencianotafiscal
ORDER BY n.vdnfs_datamovimento, n.vdnfs_numeronotafiscal
"""

# Os itens das mesmas notas de _SQL_NOTAS, por referencia + cor (ponto 5 do Fabio, 22/12/2026:
# "unidade, vendedor, produto, referencia, cor, quantidade e data"). A nota vem pela chave
# empresa-sequencia; data, vendedor e forma ja estao na nota e nao se repetem aqui.
_SQL_ITENS_VENDA = """
SELECT n.pgemp_codigo,
       n.vdnfs_sequencianotafiscal,
       prod.eqpdg_codigo,
       MAX(prod.eqcor_codigo),
       MAX(gen.eqpdg_nome),
       MAX(col.eqcol_descricao),
       MAX(tpr.eqtpr_descricao),
       SUM(COALESCE(prod.vdnfp_quantidade, 0)),
       SUM(COALESCE(prod.vdnfp_valorliquidoreal, 0)),
       SUM(COALESCE(prod.vdnfp_quantidade, 0) * COALESCE(prod.vdnfp_valorcusto, 0))
FROM vd_notafiscalsaida n
JOIN vd_notafiscalsaidaproduto prod
      ON  n.pgemp_codigo = prod.pgemp_codigo
      AND n.pgfll_codigo = prod.pgfll_codigo
      AND n.vdnfs_sequencianotafiscal = prod.vdnfs_sequencianotafiscal
JOIN pg_operacaofiscal opr ON opr.pgopr_codigo = n.pgopr_codigo
LEFT JOIN eq_produtogenerico gen
      ON gen.pgemp_codigo = n.pgemp_codigo AND gen.eqpdg_codigo = prod.eqpdg_codigo
LEFT JOIN eq_colecao col ON col.eqcol_codigo = gen.eqcol_codigo
LEFT JOIN eq_tipoproduto tpr ON tpr.eqtpr_codigo = gen.eqtpr_codigo
WHERE n.pgemp_codigo = ANY(%(empresas)s)
  AND n.vdnfs_datamovimento BETWEEN %(de)s AND %(ate)s
  AND opr.pgopr_descricao ILIKE 'VENDA%%'
GROUP BY n.pgemp_codigo, n.pgfll_codigo, n.vdnfs_sequencianotafiscal,
         prod.eqpdg_codigo, prod.eqcor_codigo
"""

# Uma linha por titulo baixado. A forma e a da maior parte da baixa: uma baixa paga com
# duas formas e rara, e dividi-la por titulo inventaria precisao que o Ciclone nao tem.
_SQL_RECEBIDO = """
SELECT b.fncrb_databaixa,
       t.fncrt_numerotitulo,
       t.fncrt_parcela,
       cli.pgview_nome,
       t.pgven_codigo,
       ven.pgview_nome,
       f.fnfpt_codigo,
       f.fnfpt_descricao,
       tb.fntbd_valorbaixa
FROM fn_crbaixa b
JOIN fn_crtitulobaixado tb
      ON  tb.pgemp_codigo = b.pgemp_codigo
      AND tb.pgfll_codigo = b.pgfll_codigo
      AND tb.fncrb_numerobaixa = b.fncrb_numerobaixa
JOIN fn_crtitulo t
      ON  t.pgemp_codigo = tb.pgemp_codigo
      AND t.pgfll_codigo = tb.pgfll_codigo
      AND t.pgcln_codigo = tb.pgcln_codigo
      AND t.fncrt_sequenciatitulo = tb.fncrt_sequenciatitulo
LEFT JOIN LATERAL (
    SELECT fp.fnfpt_codigo, fp.fnfpt_descricao
    FROM fn_crbaixaformapagamento bf
    JOIN fn_formapagamento fp ON fp.fnfpt_codigo = bf.fnfpt_codigo
    WHERE bf.pgemp_codigo = b.pgemp_codigo
      AND bf.pgfll_codigo = b.pgfll_codigo
      AND bf.fncrb_numerobaixa = b.fncrb_numerobaixa
    ORDER BY bf.fnbfp_valor DESC
    LIMIT 1) f ON TRUE
LEFT JOIN pg_view_relacionaclnforfun cli ON cli.pgview_codigo = tb.pgcln_codigo
LEFT JOIN pg_view_relacionaclnforfun ven ON ven.pgview_codigo = t.pgven_codigo
WHERE b.pgemp_codigo = ANY(%(empresas)s)
  AND b.fncrb_databaixa BETWEEN %(de)s AND %(ate)s
  AND COALESCE(b.fncrb_situacao, '') <> 'C'
ORDER BY b.fncrb_databaixa
"""

# Recebido por mes e representante do titulo, para o grafico: a mesma regra de forma da
# lista acima.
_SQL_RECEBIDO_MES = """
SELECT date_trunc('month', b.fncrb_databaixa)::date, f.fnfpt_codigo, t.pgven_codigo,
       SUM(tb.fntbd_valorbaixa)
FROM fn_crbaixa b
JOIN fn_crtitulobaixado tb
      ON  tb.pgemp_codigo = b.pgemp_codigo
      AND tb.pgfll_codigo = b.pgfll_codigo
      AND tb.fncrb_numerobaixa = b.fncrb_numerobaixa
JOIN fn_crtitulo t
      ON  t.pgemp_codigo = tb.pgemp_codigo
      AND t.pgfll_codigo = tb.pgfll_codigo
      AND t.pgcln_codigo = tb.pgcln_codigo
      AND t.fncrt_sequenciatitulo = tb.fncrt_sequenciatitulo
LEFT JOIN LATERAL (
    SELECT bf.fnfpt_codigo
    FROM fn_crbaixaformapagamento bf
    WHERE bf.pgemp_codigo = b.pgemp_codigo
      AND bf.pgfll_codigo = b.pgfll_codigo
      AND bf.fncrb_numerobaixa = b.fncrb_numerobaixa
    ORDER BY bf.fnbfp_valor DESC
    LIMIT 1) f ON TRUE
WHERE b.pgemp_codigo = ANY(%(empresas)s)
  AND b.fncrb_databaixa BETWEEN %(de)s AND %(ate)s
  AND COALESCE(b.fncrb_situacao, '') <> 'C'
GROUP BY 1, 2, 3
"""

# Saldo de hoje, depósito + malas, das duas lojas: o ponto de partida para refazer o saldo de
# cada fim de mês de trás para frente.
# Saldo de hoje por marca e empresa: depósito e o que está com terceiros (as malas).
_SQL_SALDO_HOJE = """
WITH custo AS (
    -- Último custo de DEPÓSITO de cada produto. A linha da mala traz outro número (na
    -- PW6194, R$ 4,05 contra R$ 15,26 do depósito e da nota); valorizar por ele subestima.
    SELECT DISTINCT ON (c.pgemp_codigo, c.eqpdg_codigo)
           c.pgemp_codigo AS emp, c.eqpdg_codigo AS prod, c.eqpdm_valorcusto AS custo
    FROM eq_produtoespecificomovimento c
    WHERE c.pgemp_codigo = ANY(%(empresas)s)
      AND c.eqpdm_tipoestoquemovimento = 'I' AND c.eqpdm_valorcusto > 0
    ORDER BY c.pgemp_codigo, c.eqpdg_codigo, c.eqpdm_data DESC
),
preco AS (
    -- Preço de tabela do cadastro (o mesmo do Panorama), por filial: fica o maior.
    SELECT pe.pgemp_codigo AS emp, pe.eqpdg_codigo AS prod,
           MAX(COALESCE(pe.eqpde_valorvendaatacado, pe.eqpde_valorvendavarejo, 0)) AS preco
    FROM eq_produtoespecifico pe
    WHERE pe.pgemp_codigo = ANY(%(empresas)s)
    GROUP BY 1, 2
)
SELECT COALESCE(col.eqcol_descricao, 'SEM MARCA'), est.pgemp_codigo,
       SUM(COALESCE(est.eqpee_estoque, 0)), SUM(COALESCE(est.eqpee_estoqueemterceiro, 0)),
       SUM(COALESCE(est.eqpee_estoque, 0) * COALESCE(cu.custo, 0)),
       SUM(COALESCE(est.eqpee_estoqueemterceiro, 0) * COALESCE(cu.custo, 0)),
       -- Negativo à parte (PDF do Fábio, "Estoque por destino"): somado, some no positivo.
       SUM(LEAST(COALESCE(est.eqpee_estoque, 0), 0)
           + LEAST(COALESCE(est.eqpee_estoqueemterceiro, 0), 0)),
       SUM(COALESCE(est.eqpee_estoque, 0) * COALESCE(pr.preco, 0)),
       SUM(COALESCE(est.eqpee_estoqueemterceiro, 0) * COALESCE(pr.preco, 0))
FROM eq_produtoespecificoestoque est
JOIN eq_produtogenerico gen
  ON gen.pgemp_codigo = est.pgemp_codigo AND gen.eqpdg_codigo = est.eqpdg_codigo
LEFT JOIN eq_colecao col ON col.eqcol_codigo = gen.eqcol_codigo
LEFT JOIN custo cu ON cu.emp = est.pgemp_codigo AND cu.prod = est.eqpdg_codigo
LEFT JOIN preco pr ON pr.emp = est.pgemp_codigo AND pr.prod = est.eqpdg_codigo
WHERE est.pgemp_codigo = ANY(%(empresas)s)
  AND gen.eqtpr_codigo = ANY(%(tipos)s)
GROUP BY 1, 2
"""

# Onde a peça está: o depósito de cada empresa, e as malas (com terceiros) das duas juntas.
def _lugar_deposito(emp) -> str:
    return f"focco{int(emp):02d}"


LUGAR_MALAS = "malas"

# Motivo sem nota fiscal por trás. O "ajuste da mala" fica fora: ele TEM nota, só que a nota
# só mexe na mala, e já aparece com nome próprio na lista.
SEM_NOTA = {"Acerto de inventário"}
MUDA_DE_LUGAR = {"Remessa para a mala", "Retorno da mala"}


def _faturamento(empresas: list[int], de: date, ate: date) -> dict[str, dict]:
    meses: dict[str, dict] = {}
    for (mes, ven, nome, operacao, cancelada, financeiro, core, oculos,
         notas, qtd, valor) in _consultar(_SQL_FATURAMENTO, {
            "empresas": empresas, "de": de, "ate": ate, "tipos": list(TIPOS_OCULOS)}):
        m = meses.setdefault(mes.isoformat(), {
            "faturado": 0.0, "formas": defaultdict(lambda: {"valor": 0.0, "notas": 0}),
            "canceladas": {"valor": 0.0, "notas": 0}, "assistencia": {"valor": 0.0, "pecas": 0.0},
            "pecas_faturadas": 0.0, "pecas_sem_baixa": 0.0, "vendedores": {}})
        qtd, valor, forma = float(qtd), float(valor), _forma(operacao)
        if cancelada:
            m["canceladas"]["valor"] += valor
            m["canceladas"]["notas"] += notas
            continue
        if forma == "assistencia":
            m["assistencia"]["valor"] += valor
            m["assistencia"]["pecas"] += qtd if oculos else 0
            continue
        f = m["formas"][forma]
        f["valor"] += valor
        f["notas"] += notas
        # O bloco 50% leva as mesmas peças da nota que ele completa: só o valor conta.
        if oculos and forma != "bloco50":
            m["pecas_faturadas"] += qtd
            if forma == "sem_financeiro":
                m["pecas_sem_baixa"] += qtd
        if not financeiro:
            continue
        m["faturado"] += valor
        v = m["vendedores"].setdefault(ven, {
            "codigo": ven, "nome": _texto(nome) or f"Vendedor {ven}",
            "total": 0.0, "core": 0.0, "pecas_core": 0.0, "pecas": 0.0})
        v["total"] += valor
        # Óculos que o representante vendeu: a coluna "vendidas" da tabela das malas.
        if oculos and forma != "bloco50":
            v["pecas"] += qtd
        if core:
            v["core"] += valor
            if forma != "bloco50":
                v["pecas_core"] += qtd
    return meses


def _estoque(empresas: list[int], de: date):
    """Entradas e saídas por motivo em cada mês, o movimento líquido cru de cada mês, e o
    mesmo por marca, com o líquido separado por lugar (depósito de cada empresa e malas).

    O líquido cru inclui as notas canceladas e as linhas X que as desfazem: é ele que refaz
    o saldo. Já a lista por motivo deixa as duas de fora, porque nota cancelada não aconteceu.
    """
    linhas = _consultar(_SQL_KARDEX, {"empresas": empresas, "de": de, "tipos": list(TIPOS_OCULOS)})
    canceladas = {(emp, _texto(doc)) for _, emp, doc, funcao, *_ in linhas if funcao == "X"}
    # Documento com cancelamento não some inteiro: conta o que SOBROU dele. Nota cancelada de
    # verdade sobra zero; mas há compra lançada duas vezes e cancelada uma (30075/362: entrou
    # 8.028, o X tirou 4.014), e tirar o documento inteiro escondia 9.156 unidades de compra
    # real em 2026 e o extrato não fechava. `fator` = sobrou ÷ lançado, aplicado às linhas.
    lancado: dict[tuple, float] = defaultdict(float)
    desfeito: dict[tuple, float] = defaultdict(float)
    for _m, emp, doc, funcao, deposito, mala, *_ in linhas:
        k = (emp, _texto(doc))
        if k in canceladas:
            (desfeito if funcao == "X" else lancado)[k] += float(deposito) + float(mala)
    fator = {k: ((v + desfeito[k]) / v if abs(v + desfeito[k]) > 0.5 else 0.0) if v else 0.0
             for k, v in lancado.items()}

    # O motivo é do documento inteiro (todas as marcas somadas), como antes da marca existir.
    por_doc: dict[tuple, list[float]] = defaultdict(lambda: [0.0, 0.0])
    for mes, emp, doc, funcao, deposito, mala, _marca, _op, *_v in linhas:
        t = por_doc[(mes, emp, _texto(doc), funcao)]
        t[0] += float(deposito)
        t[1] += float(mala)
    operacao_doc = {(mes, emp, _texto(doc), funcao): _texto(op)
                    for mes, emp, doc, funcao, _d, _m, _marca, op, *_v in linhas if op}

    liquido: dict[str, float] = defaultdict(float)
    meses: dict[str, dict] = {}
    # marcas[mes][marca] = {"lugar": {lugar: líquido cru}, "entradas": {...}, "saidas": {...}}
    marcas: dict[str, dict] = defaultdict(lambda: defaultdict(lambda: {
        "lugar": defaultdict(float), "lugar_valor": defaultdict(float),
        "entradas": defaultdict(float), "saidas": defaultdict(float),
        "entradas_valor": defaultdict(float), "saidas_valor": defaultdict(float),
        "lugar_venda": defaultdict(float),
        "entradas_venda": defaultdict(float), "saidas_venda": defaultdict(float)}))
    for (mes, emp, doc, funcao, deposito, mala, marca, _op, dep_valor, mala_valor,
         dep_venda, mala_venda) in linhas:
        chave = mes.isoformat()
        deposito, mala = float(deposito), float(mala)
        dep_valor, mala_valor = float(dep_valor or 0), float(mala_valor or 0)
        dep_venda, mala_venda = float(dep_venda or 0), float(mala_venda or 0)
        liquido[chave] += deposito + mala
        mm = marcas[chave][_texto(marca)]
        mm["lugar"][_lugar_deposito(emp)] += deposito
        mm["lugar"][LUGAR_MALAS] += mala
        mm["lugar_valor"][_lugar_deposito(emp)] += dep_valor
        mm["lugar_valor"][LUGAR_MALAS] += mala_valor
        mm["lugar_venda"][_lugar_deposito(emp)] += dep_venda
        mm["lugar_venda"][LUGAR_MALAS] += mala_venda
        m = meses.setdefault(chave, {"entradas": defaultdict(float), "saidas": defaultdict(float),
                                     "entradas_valor": defaultdict(float),
                                     "saidas_valor": defaultdict(float),
                                     "entradas_venda": defaultdict(float),
                                     "saidas_venda": defaultdict(float),
                                     "lugar": defaultdict(float), "canceladas": 0,
                                     # (marca, lugar, motivo) -> [entrou, saiu, R$ entrou, R$ saiu]
                                     "fluxo": defaultdict(lambda: [0.0, 0.0, 0.0, 0.0]),
                                     # Remessa e retorno por quem recebeu: o documento começa
                                     # pelo código do cadastro ("16 / 16252" = cadastro 16).
                                     "malas": defaultdict(lambda: {"remessa": 0.0, "retorno": 0.0,
                                                                   "ajuste": 0.0})})
        if (emp, _texto(doc)) in canceladas:
            if funcao == "X":
                m["canceladas"] += 1
                continue
            f = fator.get((emp, _texto(doc)), 0.0)
            if not f:
                continue
            deposito, mala = deposito * f, mala * f
            dep_valor, mala_valor = dep_valor * f, mala_valor * f
            dep_venda, mala_venda = dep_venda * f, mala_venda * f
        k = (mes, emp, _texto(doc), funcao)
        dep_doc, mala_doc = por_doc[k]
        motivo = _motivo(funcao, dep_doc, mala_doc, operacao_doc.get(k, ""))
        # Fluxo por LUGAR (Fábio, 22/12/2026: "por unidade e mala"). Aqui a transferência
        # aparece dos dois lados, saindo do depósito e entrando na mala, porque o lugar
        # sozinho precisa fechar; no total da empresa ela se anula (os dois lados se somam).
        for lugar, q, v in ((_lugar_deposito(emp), deposito, dep_valor),
                            (LUGAR_MALAS, mala, mala_valor)):
            if not q:
                continue
            mot = motivo
            if lugar == LUGAR_MALAS and motivo in MUDA_DE_LUGAR:
                mot = "Recebido do depósito" if motivo == "Remessa para a mala" else "Devolvido ao depósito"
            f = m["fluxo"][(_texto(marca), lugar, mot)]
            f[0 if q > 0 else 1] += abs(q)
            f[2 if q > 0 else 3] += abs(v)
        if motivo in MUDA_DE_LUGAR:
            # Para o grupo é a mesma peça em outro lugar. Conta o que saiu do depósito
            # (remessa) ou entrou nele (retorno), que é o lado que a nota confirma.
            m["lugar"][motivo] += abs(deposito)
            cliente = _texto(doc).split(" / ")[0].strip()
            if cliente.isdigit():
                lado = "remessa" if motivo == "Remessa para a mala" else "retorno"
                m["malas"][int(cliente)][lado] += abs(deposito)
            continue
        if motivo == "Ajuste da mala":
            # Só a mala mexeu (os "retornos" de agosto que AUMENTARAM malas, pergunta 8 ao
            # Fábio). Não é devolução: fica numa coluna própria, com sinal.
            cliente = _texto(doc).split(" / ")[0].strip()
            if cliente.isdigit():
                m["malas"][int(cliente)]["ajuste"] += mala
        efeito = deposito + mala
        valor = dep_valor + mala_valor
        venda = dep_venda + mala_venda
        if efeito > 0:
            m["entradas"][motivo] += efeito
            mm["entradas"][motivo] += efeito
            m["entradas_valor"][motivo] += valor
            mm["entradas_valor"][motivo] += valor
            m["entradas_venda"][motivo] += venda
            mm["entradas_venda"][motivo] += venda
        elif efeito < 0:
            m["saidas"][motivo] += -efeito
            mm["saidas"][motivo] += -efeito
            m["saidas_valor"][motivo] += -valor
            mm["saidas_valor"][motivo] += -valor
            m["saidas_venda"][motivo] += -venda
            mm["saidas_venda"][motivo] += -venda
    return meses, liquido, marcas


def _lista(motivos: dict[str, float], valores: dict[str, float] | None = None,
           vendas: dict[str, float] | None = None) -> list[dict]:
    valores, vendas = valores or {}, vendas or {}
    return sorted(({"motivo": k, "pecas": v, "sem_nota": k in SEM_NOTA,
                    "valor": round(valores.get(k, 0.0), 2),
                    "venda": round(vendas.get(k, 0.0), 2)}
                   for k, v in motivos.items() if v), key=lambda x: -x["pecas"])


_SQL_IDADE_SALDO = """
SELECT est.eqpdg_codigo, COALESCE(MAX(col.eqcol_descricao), 'SEM MARCA'),
       SUM(COALESCE(est.eqpee_estoque, 0) + COALESCE(est.eqpee_estoqueemterceiro, 0))
FROM eq_produtoespecificoestoque est
JOIN eq_produtogenerico gen
  ON gen.pgemp_codigo = est.pgemp_codigo AND gen.eqpdg_codigo = est.eqpdg_codigo
LEFT JOIN eq_colecao col ON col.eqcol_codigo = gen.eqcol_codigo
WHERE est.pgemp_codigo = ANY(%(empresas)s)
  AND gen.eqtpr_codigo = ANY(%(tipos)s)
  AND COALESCE(est.eqpee_cor, '') NOT IN ('', 'COR')
GROUP BY 1
"""

# Custo e preço de tabela do cadastro (o mesmo do Panorama). Moram por filial: fica o maior.
_SQL_IDADE_PRECO = """
SELECT pe.eqpdg_codigo,
       MAX(COALESCE(pe.eqpde_valorcustoindireto, 0) + COALESCE(pe.eqpde_valorcustodireto, 0)),
       MAX(COALESCE(pe.eqpde_valorvendaatacado, pe.eqpde_valorvendavarejo, 0))
FROM eq_produtoespecifico pe
WHERE pe.pgemp_codigo = ANY(%(empresas)s)
GROUP BY 1
"""

# Cada compra (entrada de nota de fornecedor no depósito), descontado o cancelamento do MESMO
# documento. Antes a nota com qualquer cancelamento saía inteira; mas há compra lançada duas
# vezes e cancelada uma (30075/362 e outras de 2026), e sumiam 9.156 unidades de compra real.
_SQL_IDADE_COMPRAS = """
WITH c AS (
    SELECT k.pgemp_codigo, k.pgfll_codigo, k.eqpdg_codigo, k.eqpdm_documento,
           MIN(k.eqpdm_data) AS dia, SUM(k.eqpdm_quantidademovimentada) AS qtd
    FROM eq_produtoespecificomovimento k
    JOIN eq_produtogenerico gen
      ON gen.pgemp_codigo = k.pgemp_codigo AND gen.eqpdg_codigo = k.eqpdg_codigo
    WHERE k.pgemp_codigo = ANY(%(empresas)s)
      AND gen.eqtpr_codigo = ANY(%(tipos)s)
      AND k.eqpdm_funcao = 'C' AND k.eqpdm_entradasaida = 'E'
      AND k.eqpdm_tipoestoquemovimento = 'I'
    GROUP BY 1, 2, 3, 4
),
x AS (
    SELECT k.pgemp_codigo, k.pgfll_codigo, k.eqpdg_codigo, k.eqpdm_documento,
           SUM(CASE WHEN k.eqpdm_entradasaida = 'E' THEN 1 ELSE -1 END
               * k.eqpdm_quantidademovimentada) AS qtd
    FROM eq_produtoespecificomovimento k
    WHERE k.pgemp_codigo = ANY(%(empresas)s)
      AND k.eqpdm_funcao = 'X' AND k.eqpdm_tipoestoquemovimento = 'I'
    GROUP BY 1, 2, 3, 4
)
SELECT c.eqpdg_codigo, c.dia,
       GREATEST(LEAST(c.qtd + COALESCE(x.qtd, 0), c.qtd), 0),
       COALESCE(MAX(col.eqcol_descricao) OVER (PARTITION BY c.eqpdg_codigo), 'SEM MARCA')
FROM c
LEFT JOIN x USING (pgemp_codigo, pgfll_codigo, eqpdg_codigo, eqpdm_documento)
JOIN eq_produtogenerico gen
  ON gen.pgemp_codigo = c.pgemp_codigo AND gen.eqpdg_codigo = c.eqpdg_codigo
LEFT JOIN eq_colecao col ON col.eqcol_codigo = gen.eqcol_codigo
"""

# Peças (código auxiliar = referência + cor) com saldo positivo hoje, por referência.
_SQL_IDADE_PECAS = """
SELECT cod, COUNT(*) FROM (
    SELECT est.eqpdg_codigo AS cod, est.eqpee_cor
    FROM eq_produtoespecificoestoque est
    JOIN eq_produtogenerico gen
      ON gen.pgemp_codigo = est.pgemp_codigo AND gen.eqpdg_codigo = est.eqpdg_codigo
    WHERE est.pgemp_codigo = ANY(%(empresas)s)
      AND gen.eqtpr_codigo = ANY(%(tipos)s)
      AND COALESCE(est.eqpee_cor, '') NOT IN ('', 'COR')
    GROUP BY 1, 2
    HAVING SUM(COALESCE(est.eqpee_estoque, 0) + COALESCE(est.eqpee_estoqueemterceiro, 0)) > 0
) x GROUP BY 1
"""

SEM_COMPRA = "sem_compra"


def idade(empresas: list[int]) -> list[dict]:
    """O estoque de hoje pelo ano em que a peça entrou (pedido B do Fábio, 14/12/2026).

    O kardex não diz qual peça é qual, então vale a regra do primeiro que entra, primeiro que
    sai: o que sobrou de cada produto são as compras MAIS RECENTES dele. O que passa do total
    comprado (entrou por acerto de inventário, ou antes do kardex de 2021) fica em
    "sem compra": dizer um ano ali seria inventar. Produto com saldo líquido negativo fica
    fora, porque não tem idade.

    Peça é código auxiliar (referência + cor); unidade é quantidade. O kardex é por
    referência, sem cor: as unidades se dividem entre as compras, mas cada peça conta UMA
    vez, no ano da compra mais recente da referência, para a soma dos anos dar o total.
    """
    p = {"empresas": empresas, "tipos": list(TIPOS_OCULOS)}
    precos = {_texto(cod): (float(c or 0), float(v or 0))
              for cod, c, v in _consultar(_SQL_IDADE_PRECO, p)}
    compras: dict[str, list] = defaultdict(list)
    # Quanto foi comprado em cada ano, mesmo o que já saiu: "comprado × ainda no estoque".
    comprado: dict[tuple, float] = defaultdict(float)
    for cod, dia, qtd, marca in _consultar(_SQL_IDADE_COMPRAS, p):
        if not qtd:
            continue
        compras[_texto(cod)].append((dia, float(qtd)))
        comprado[(str(dia.year), _texto(marca))] += float(qtd)
    pecas = {_texto(cod): int(n) for cod, n in _consultar(_SQL_IDADE_PECAS, p)}
    # [unidades, custo, venda, peças]
    faixas: dict[tuple, list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0, 0])
    for cod, marca, saldo in _consultar(_SQL_IDADE_SALDO, p):
        cod, resto = _texto(cod), float(saldo or 0)
        if resto <= 0:
            continue
        custo, venda = precos.get(cod, (0.0, 0.0))
        mais_nova = None
        for dia, qtd in sorted(compras[cod], reverse=True):
            if resto <= 0:
                break
            usa = min(qtd, resto)
            resto -= usa
            chave = (str(dia.year), _texto(marca))
            mais_nova = mais_nova or chave
            f = faixas[chave]
            f[0] += usa; f[1] += usa * custo; f[2] += usa * venda
        if resto > 0:
            chave = (SEM_COMPRA, _texto(marca))
            mais_nova = mais_nova or chave
            f = faixas[chave]
            f[0] += resto; f[1] += resto * custo; f[2] += resto * venda
        faixas[mais_nova][3] += pecas.get(cod, 0)
    for chave in comprado:
        faixas[chave]  # o ano em que tudo o que foi comprado já saiu também aparece
    return [{"ano": ano, "marca": marca, "pecas": v[3], "unidades": v[0],
             "custo": round(v[1], 2), "venda": round(v[2], 2),
             "comprado": round(comprado.get((ano, marca), 0.0), 2)}
            for (ano, marca), v in sorted(faixas.items())]


# Saldo de hoje por referência + cor: o positivo e o negativo de cada linha de grade à parte
# (PDF do Fábio, "Estoque por destino": somado, o negativo some no positivo).
_SQL_HOJE_PECAS = """
SELECT COALESCE(MAX(col.eqcol_descricao), 'SEM MARCA'), est.eqpdg_codigo,
       COALESCE(est.eqpee_cor, '') IN ('', 'COR') AS sem_cor,
       SUM(GREATEST(COALESCE(est.eqpee_estoque, 0), 0)
           + GREATEST(COALESCE(est.eqpee_estoqueemterceiro, 0), 0)),
       SUM(LEAST(COALESCE(est.eqpee_estoque, 0), 0)
           + LEAST(COALESCE(est.eqpee_estoqueemterceiro, 0), 0))
FROM eq_produtoespecificoestoque est
JOIN eq_produtogenerico gen
  ON gen.pgemp_codigo = est.pgemp_codigo AND gen.eqpdg_codigo = est.eqpdg_codigo
LEFT JOIN eq_colecao col ON col.eqcol_codigo = gen.eqcol_codigo
WHERE est.pgemp_codigo = ANY(%(empresas)s)
  AND gen.eqtpr_codigo = ANY(%(tipos)s)
GROUP BY est.eqpdg_codigo, est.eqpee_cor, 3
"""


def hoje_por_marca(empresas: list[int]) -> list[dict]:
    """O saldo de hoje por marca, com peças, unidades e R$ em colunas (Erick, 14/12/2026).

    Peça = referência + cor com saldo líquido positivo. A linha de grade sem cor (código geral,
    como o acerto Core de 01/12) não é peça: vem à parte (`sem_cor`), para o total bater com o
    Ciclone e a diferença para o "estoque por ano" ficar à vista. R$ pelo custo e pelo preço de
    tabela do cadastro, os mesmos do estoque por ano, aplicados ao líquido.
    """
    p = {"empresas": empresas, "tipos": list(TIPOS_OCULOS)}
    precos = {_texto(cod): (float(c or 0), float(v or 0))
              for cod, c, v in _consultar(_SQL_IDADE_PRECO, p)}
    por: dict[tuple, dict] = {}
    for marca, cod, sem_cor, pos, neg in _consultar(_SQL_HOJE_PECAS, p):
        pos, neg = float(pos or 0), float(neg or 0)
        custo, venda = precos.get(_texto(cod), (0.0, 0.0))
        m = por.setdefault((_texto(marca), bool(sem_cor)), {
            "marca": _texto(marca), "sem_cor": bool(sem_cor), "pecas": 0, "positivo": 0.0,
            "negativo": 0.0, "liquido": 0.0, "custo": 0.0, "venda": 0.0})
        if not sem_cor and pos + neg > 0:
            m["pecas"] += 1
        m["positivo"] += pos
        m["negativo"] += neg
        m["liquido"] += pos + neg
        m["custo"] += (pos + neg) * custo
        m["venda"] += (pos + neg) * venda
    return sorted(({**v, "custo": round(v["custo"], 2), "venda": round(v["venda"], 2)}
                   for v in por.values() if v["positivo"] or v["negativo"]),
                  key=lambda x: (x["sem_cor"], -x["liquido"]))


def mes_a_mes(de: date, ate: date, empresas: list[int] | None = None) -> dict:
    """Um registro por mês, de `de` (primeiro dia de um mês) até `ate`.

    O saldo de fim de mês é refeito a partir do saldo de hoje, descontando o movimento
    posterior; por isso o kardex é lido de `de` até hoje, mesmo quando `ate` é anterior.
    """
    # Venda e recebido nas duas empresas; ESTOQUE só na 2 (`focco.EMPRESAS_ESTOQUE`), a não ser
    # que a empresa venha escolhida.
    estoque_de = list(empresas or EMPRESAS_ESTOQUE)
    empresas = empresas or list(db.EMPRESAS_PADRAO)
    faturamento = _faturamento(empresas, de, ate)
    estoque, liquido, marcas_mes = _estoque(estoque_de, de)
    recebido: dict[str, float] = defaultdict(float)
    # Por representante do título: o gráfico segue o filtro de representante da tela.
    recebido_ven: dict[str, dict[int, float]] = defaultdict(lambda: defaultdict(float))
    for mes, forma, ven, valor in _consultar(_SQL_RECEBIDO_MES, {"empresas": empresas, "de": de, "ate": ate}):
        if forma in FORMAS_DINHEIRO:
            recebido[mes.isoformat()] += float(valor or 0)
            if ven is not None:
                recebido_ven[mes.isoformat()][ven] += float(valor or 0)
    # Saldo de hoje por marca e lugar; os fins de mês saem dele, descontando o movimento.
    lugar_fim: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    valor_fim: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    venda_fim: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for (marca, emp, dep, terceiro, dep_valor, terceiro_valor, _negativo,
         dep_venda, terceiro_venda) in _consultar(_SQL_SALDO_HOJE, {
            "empresas": estoque_de, "tipos": list(TIPOS_OCULOS)}):
        lugar_fim[_texto(marca)][_lugar_deposito(emp)] += float(dep or 0)
        lugar_fim[_texto(marca)][LUGAR_MALAS] += float(terceiro or 0)
        valor_fim[_texto(marca)][_lugar_deposito(emp)] += float(dep_valor or 0)
        valor_fim[_texto(marca)][LUGAR_MALAS] += float(terceiro_valor or 0)
        venda_fim[_texto(marca)][_lugar_deposito(emp)] += float(dep_venda or 0)
        venda_fim[_texto(marca)][LUGAR_MALAS] += float(terceiro_venda or 0)
    saldo_hoje = sum(sum(v.values()) for v in lugar_fim.values())
    # Hoje por marca: o líquido, e quanto dele é saldo negativo (produto a produto).
    hoje_marcas = hoje_por_marca(estoque_de)

    saida = []
    saldo_final = saldo_hoje
    # Do mês mais novo (o de hoje) para o mais antigo.
    for chave in sorted(set(liquido) | set(faturamento), reverse=True):
        saldo_inicial = saldo_final - liquido.get(chave, 0.0)
        # Por marca: o fim do mês é o de agora; o início desconta o líquido de cada lugar.
        por_marca = []
        for marca in sorted(set(lugar_fim) | set(marcas_mes.get(chave, {}))):
            mov = marcas_mes.get(chave, {}).get(marca)

            def voltar(fim: dict[str, float], movido: dict[str, float]) -> dict[str, float]:
                ini = {k: v - movido.get(k, 0.0) for k, v in fim.items()}
                for k, v in movido.items():
                    ini.setdefault(k, -v)
                return ini

            fim = dict(lugar_fim[marca])
            ini = voltar(fim, mov["lugar"] if mov else {})
            fim_v = dict(valor_fim[marca])
            ini_v = voltar(fim_v, mov["lugar_valor"] if mov else {})
            fim_r = dict(venda_fim[marca])
            ini_r = voltar(fim_r, mov["lugar_venda"] if mov else {})
            if not any(fim.values()) and not any(ini.values()) and not mov:
                continue
            por_marca.append({
                "marca": marca,
                "inicio": {k: round(v, 2) for k, v in ini.items()},
                "fim": {k: round(v, 2) for k, v in fim.items()},
                "inicio_valor": {k: round(v, 2) for k, v in ini_v.items()},
                "fim_valor": {k: round(v, 2) for k, v in fim_v.items()},
                "inicio_venda": {k: round(v, 2) for k, v in ini_r.items()},
                "fim_venda": {k: round(v, 2) for k, v in fim_r.items()},
                "entradas": _lista(mov["entradas"], mov["entradas_valor"],
                                   mov["entradas_venda"]) if mov else [],
                "saidas": _lista(mov["saidas"], mov["saidas_valor"],
                                 mov["saidas_venda"]) if mov else [],
            })
            # O custo das notas canceladas não volta exatamente pelo mesmo valor (o X é
            # valorizado pelo custo do dia do cancelamento): a sobra em R$ vira uma linha
            # própria do fluxo, para o início + fluxo = fim fechar também em reais.
            fluxo_mes = estoque.get(chave, {}).get("fluxo")
            if fluxo_mes is not None:
                for lugar in set(fim_v) | set(ini_v):
                    andou = sum(v[2] - v[3] for (mc, lg, _mt), v in fluxo_mes.items()
                                if mc == marca and lg == lugar)
                    sobra = fim_v.get(lugar, 0.0) - ini_v.get(lugar, 0.0) - andou
                    if abs(sobra) >= 0.01:
                        f = fluxo_mes[(marca, lugar, "Diferença de custo")]
                        f[2 if sobra > 0 else 3] += abs(sobra)
            lugar_fim[marca] = defaultdict(float, ini)
            valor_fim[marca] = defaultdict(float, ini_v)
            venda_fim[marca] = defaultdict(float, ini_r)
        if chave <= ate.isoformat():
            f = faturamento.get(chave)
            e = estoque.get(chave, {"entradas": {}, "saidas": {}, "lugar": {}, "canceladas": 0})
            vendeu = e["saidas"].get("Venda", 0.0)
            saida.append({
                "mes": chave,
                "faturado": f["faturado"] if f else 0.0,
                "recebido": recebido.get(chave, 0.0),
                "recebido_vendedores": {str(k): v for k, v in recebido_ven.get(chave, {}).items()},
                "formas": {k: v for k, v in f["formas"].items()} if f else {},
                "canceladas": f["canceladas"] if f else {"valor": 0.0, "notas": 0},
                "assistencia": f["assistencia"] if f else {"valor": 0.0, "pecas": 0.0},
                "vendedores": sorted(f["vendedores"].values(), key=lambda v: -v["total"]) if f else [],
                "pecas_faturadas": f["pecas_faturadas"] if f else 0.0,
                "pecas_sem_baixa": f["pecas_sem_baixa"] if f else 0.0,
                "pecas_saiu_venda": vendeu,
                "saldo_inicial": saldo_inicial,
                "saldo_final": saldo_final,
                "entradas": _lista(e["entradas"], e.get("entradas_valor"),
                                   e.get("entradas_venda")),
                "saidas": _lista(e["saidas"], e.get("saidas_valor"), e.get("saidas_venda")),
                "remessa": e["lugar"].get("Remessa para a mala", 0.0),
                "retorno": e["lugar"].get("Retorno da mala", 0.0),
                "notas_canceladas_estoque": e["canceladas"],
                # Tupla porque são centenas: marca, lugar, motivo, entrou, saiu, R$ entrou, R$ saiu.
                "fluxo": [[mc, lg, mt, round(v[0], 2), round(v[1], 2), round(v[2], 2), round(v[3], 2)]
                          for (mc, lg, mt), v in sorted(e.get("fluxo", {}).items())
                          if v[0] or v[1] or v[2] or v[3]],
                "marcas": por_marca,
                "malas": [{"codigo": k, "remessa": v["remessa"], "retorno": v["retorno"],
                           "ajuste": v["ajuste"]}
                          for k, v in e.get("malas", {}).items()],
            })
        saldo_final = saldo_inicial
    saida.sort(key=lambda m: m["mes"])
    codigos = sorted({x["codigo"] for m in saida for x in m["malas"]})
    nomes = {c: _texto(n) for c, n in _consultar(
        "SELECT pgview_codigo, MAX(pgview_nome) FROM pg_view_relacionaclnforfun "
        "WHERE pgview_codigo = ANY(%(c)s) GROUP BY 1", {"c": codigos})} if codigos else {}
    return {"de": de.isoformat(), "ate": ate.isoformat(), "saldo_hoje": saldo_hoje,
            "hoje_marcas": hoje_marcas, "idade": idade(estoque_de), "nomes_malas": {str(k): v for k, v in nomes.items()},
            "meses": saida}


def periodo(de: date, ate: date, empresas: list[int] | None = None) -> dict:
    """Cada nota de venda e cada título recebido entre `de` e `ate`, para a tela agregar.

    A tela filtra por forma, representante e período sem voltar ao Ciclone; por isso vem a
    lista, não a soma. As regras de cada número estão em `_faturamento` e no topo do módulo.
    Notas em tupla: são centenas por mês.
    """
    empresas = empresas or list(db.EMPRESAS_PADRAO)
    notas = []
    for (emp, seq, numero, dia, cliente, ven, vendedor, operacao, cancelada, financeiro,
         valor, valor_core, pecas, pecas_core, custo) in _consultar(_SQL_NOTAS, {
            "empresas": empresas, "de": de, "ate": ate, "tipos": list(TIPOS_OCULOS)}):
        # A assistência vem marcada e a tela a deixa FORA da venda (a planilha do Fábio não a
        # soma), mas mostra quanto foi: no PDF de 12/12 ele a lista na composição da venda.
        forma = _forma(operacao)
        # O bloco 50% leva as peças da nota que ele completa: peça e custo contam lá.
        repete = forma == "bloco50"
        notas.append([
            f"{emp}-{seq}", str(numero), dia.isoformat(), _texto(cliente), ven,
            _texto(vendedor) or f"Vendedor {ven}", forma, bool(cancelada), bool(financeiro),
            round(float(valor or 0), 2), round(float(valor_core or 0), 2),
            0 if repete else float(pecas or 0), 0 if repete else float(pecas_core or 0),
            0.0 if repete else round(float(custo or 0), 2),
        ])

    # Os itens de cada nota, em tupla (milhares no ano): nota, referência, cor, nome, marca,
    # tipo, unidades, valor, custo. Os do bloco 50% saem com 0 unidade e 0 custo, pela mesma
    # regra das peças da nota: as peças já contam na nota que ele completa.
    repete_nota = {n[0] for n in notas if n[6] == "bloco50"}
    itens = []
    for emp, seq, ref, cor, nome, marca, tipo, qtd, valor, custo in _consultar(_SQL_ITENS_VENDA, {
            "empresas": empresas, "de": de, "ate": ate}):
        chave = f"{emp}-{seq}"
        repete = chave in repete_nota
        c = _texto(cor)
        itens.append([
            chave, _texto(ref), "" if c.upper() == "COR" else c, _texto(nome), _texto(marca),
            _texto(tipo), 0 if repete else float(qtd or 0), round(float(valor or 0), 2),
            0.0 if repete else round(float(custo or 0), 2),
        ])

    recebidos = []
    for dia, titulo, parcela, cliente, ven, vendedor, forma, nome_forma, valor in _consultar(
            _SQL_RECEBIDO, {"empresas": empresas, "de": de, "ate": ate}):
        recebidos.append([
            dia.isoformat(), f"{_texto(titulo)}/{parcela}", _texto(cliente), ven,
            _texto(vendedor) or (f"Vendedor {ven}" if ven else ""),
            _texto(nome_forma).title() or "Sem forma", forma in FORMAS_DINHEIRO,
            round(float(valor or 0), 2),
        ])
    return {"de": de.isoformat(), "ate": ate.isoformat(), "notas": notas, "itens": itens,
            "recebidos": recebidos}
