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

O estoque vem do kardex (`eq_produtoespecificomovimento`), como o extrato da peça em
`focco.py`, e pelas mesmas regras de motivo — ver lá. Aqui é o agregado do mês, só de
óculos (o mesmo recorte do cartão "Estoque da Focco" logo acima na tela).

Sem sinal de porcentagem nos comentários de SQL (psycopg2 interpola) e só Latin-1 neles.
"""

from collections import defaultdict
from datetime import date

import db
from focco import TIPOS_OCULOS, _consultar, _motivo, _texto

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

# Kardex agregado por DOCUMENTO: a remessa são duas linhas (depósito sai, mala entra) e só
# juntas dizem o motivo. A operação da nota só importa quando só o depósito mexeu
# (assistência ou perda), como no extrato da peça.
_SQL_KARDEX = """
WITH k AS (
    SELECT date_trunc('month', k.eqpdm_data)::date AS mes, k.pgemp_codigo AS emp,
           k.pgfll_codigo AS fll, k.eqpdm_documento AS doc, k.eqpdm_funcao AS funcao,
           SUM(CASE WHEN k.eqpdm_tipoestoquemovimento = 'I' THEN
                   CASE WHEN k.eqpdm_entradasaida = 'E' THEN 1 ELSE -1 END
                   * k.eqpdm_quantidademovimentada ELSE 0 END) AS deposito,
           SUM(CASE WHEN k.eqpdm_tipoestoquemovimento = 'E' THEN
                   CASE WHEN k.eqpdm_entradasaida = 'E' THEN 1 ELSE -1 END
                   * k.eqpdm_quantidademovimentada ELSE 0 END) AS mala
    FROM eq_produtoespecificomovimento k
    JOIN eq_produtogenerico gen
      ON gen.pgemp_codigo = k.pgemp_codigo AND gen.eqpdg_codigo = k.eqpdg_codigo
    WHERE k.pgemp_codigo = ANY(%(empresas)s)
      AND k.eqpdm_data >= %(de)s
      AND gen.eqtpr_codigo = ANY(%(tipos)s)
    GROUP BY 1, 2, 3, 4, 5
)
SELECT k.mes, k.emp, k.doc, k.funcao, k.deposito, k.mala,
       CASE WHEN k.funcao = 'O' AND k.mala = 0 THEN (
            SELECT opr.pgopr_descricao
            FROM vd_notafiscalsaida n
            JOIN pg_operacaofiscal opr ON opr.pgopr_codigo = n.pgopr_codigo
            WHERE n.pgemp_codigo = k.emp AND n.pgfll_codigo = k.fll
              AND CAST(n.pgcln_codigo AS TEXT) = SPLIT_PART(k.doc, ' / ', 1)
              AND CAST(n.vdnfs_numeronotafiscal AS TEXT) = SPLIT_PART(k.doc, ' / ', 2)
            LIMIT 1) END
FROM k
"""

# Saldo de hoje, depósito + malas, das duas lojas: o ponto de partida para refazer o saldo de
# cada fim de mês de trás para frente.
_SQL_SALDO_HOJE = """
SELECT SUM(COALESCE(est.eqpee_estoque, 0) + COALESCE(est.eqpee_estoqueemterceiro, 0))
FROM eq_produtoespecificoestoque est
JOIN eq_produtogenerico gen
  ON gen.pgemp_codigo = est.pgemp_codigo AND gen.eqpdg_codigo = est.eqpdg_codigo
WHERE est.pgemp_codigo = ANY(%(empresas)s)
  AND gen.eqtpr_codigo = ANY(%(tipos)s)
"""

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
            "total": 0.0, "core": 0.0, "pecas_core": 0.0})
        v["total"] += valor
        if core:
            v["core"] += valor
            if forma != "bloco50":
                v["pecas_core"] += qtd
    return meses


def _estoque(empresas: list[int], de: date) -> tuple[dict[str, dict], dict[str, float]]:
    """Entradas e saídas por motivo em cada mês, e o movimento líquido cru de cada mês.

    O líquido cru inclui as notas canceladas e as linhas X que as desfazem: é ele que refaz
    o saldo. Já a lista por motivo deixa as duas de fora, porque nota cancelada não aconteceu.
    """
    linhas = _consultar(_SQL_KARDEX, {"empresas": empresas, "de": de, "tipos": list(TIPOS_OCULOS)})
    canceladas = {(emp, _texto(doc)) for _, emp, doc, funcao, *_ in linhas if funcao == "X"}

    liquido: dict[str, float] = defaultdict(float)
    meses: dict[str, dict] = {}
    for mes, emp, doc, funcao, deposito, mala, operacao in linhas:
        chave = mes.isoformat()
        deposito, mala = float(deposito), float(mala)
        liquido[chave] += deposito + mala
        m = meses.setdefault(chave, {"entradas": defaultdict(float), "saidas": defaultdict(float),
                                     "lugar": defaultdict(float), "canceladas": 0})
        if (emp, _texto(doc)) in canceladas:
            if funcao == "X":
                m["canceladas"] += 1
            continue
        motivo = _motivo(funcao, deposito, mala, _texto(operacao))
        if motivo in MUDA_DE_LUGAR:
            # Para o grupo é a mesma peça em outro lugar. Conta o que saiu do depósito
            # (remessa) ou entrou nele (retorno), que é o lado que a nota confirma.
            m["lugar"][motivo] += abs(deposito)
            continue
        efeito = deposito + mala
        if efeito > 0:
            m["entradas"][motivo] += efeito
        elif efeito < 0:
            m["saidas"][motivo] += -efeito
    return meses, liquido


def _lista(motivos: dict[str, float]) -> list[dict]:
    return sorted(({"motivo": k, "pecas": v, "sem_nota": k in SEM_NOTA}
                   for k, v in motivos.items() if v), key=lambda x: -x["pecas"])


def mes_a_mes(de: date, ate: date, empresas: list[int] | None = None) -> dict:
    """Um registro por mês, de `de` (primeiro dia de um mês) até `ate`.

    O saldo de fim de mês é refeito a partir do saldo de hoje, descontando o movimento
    posterior; por isso o kardex é lido de `de` até hoje, mesmo quando `ate` é anterior.
    """
    empresas = empresas or list(db.EMPRESAS_PADRAO)
    faturamento = _faturamento(empresas, de, ate)
    estoque, liquido = _estoque(empresas, de)
    saldo_hoje = float(_consultar(_SQL_SALDO_HOJE, {
        "empresas": empresas, "tipos": list(TIPOS_OCULOS)})[0][0] or 0)

    saida = []
    saldo_final = saldo_hoje
    # Do mês mais novo (o de hoje) para o mais antigo.
    for chave in sorted(set(liquido) | set(faturamento), reverse=True):
        saldo_inicial = saldo_final - liquido.get(chave, 0.0)
        if chave <= ate.isoformat():
            f = faturamento.get(chave)
            e = estoque.get(chave, {"entradas": {}, "saidas": {}, "lugar": {}, "canceladas": 0})
            vendeu = e["saidas"].get("Venda", 0.0)
            saida.append({
                "mes": chave,
                "faturado": f["faturado"] if f else 0.0,
                "formas": {k: v for k, v in f["formas"].items()} if f else {},
                "canceladas": f["canceladas"] if f else {"valor": 0.0, "notas": 0},
                "assistencia": f["assistencia"] if f else {"valor": 0.0, "pecas": 0.0},
                "vendedores": sorted(f["vendedores"].values(), key=lambda v: -v["total"]) if f else [],
                "pecas_faturadas": f["pecas_faturadas"] if f else 0.0,
                "pecas_sem_baixa": f["pecas_sem_baixa"] if f else 0.0,
                "pecas_saiu_venda": vendeu,
                "saldo_inicial": saldo_inicial,
                "saldo_final": saldo_final,
                "entradas": _lista(e["entradas"]),
                "saidas": _lista(e["saidas"]),
                "remessa": e["lugar"].get("Remessa para a mala", 0.0),
                "retorno": e["lugar"].get("Retorno da mala", 0.0),
                "notas_canceladas_estoque": e["canceladas"],
            })
        saldo_final = saldo_inicial
    saida.sort(key=lambda m: m["mes"])
    return {"de": de.isoformat(), "ate": ate.isoformat(), "saldo_hoje": saldo_hoje, "meses": saida}
