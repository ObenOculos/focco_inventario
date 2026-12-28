"""
Estoque da Focco por peça — saldo, venda e extrato, direto do Ciclone.

Pedido do Fábio (10/12/2026): saldo por marca, referência e cor, separando depósito e mala,
e o extrato da referência com o motivo de cada entrada e saída.

A fonte do extrato é `eq_produtoespecificomovimento`, o kardex do Ciclone. O que se
aprendeu dele (medido em 10/12/2026):

  - O grão é a REFERÊNCIA. A cor só existe no texto da observação ("C01  55"), e a compra
    nem isso tem. Por isso o extrato é por referência; filtrar por cor mostraria saída sem
    a entrada correspondente.
  - `eqpdm_tipoestoquemovimento`: I = depósito, E = em terceiro (mala), D = mercadoria de
    outros em nosso poder. A remessa são DUAS linhas do mesmo documento: I sai, E entra.
  - `eqpdm_documento` é "pessoa / número da nota"; no acerto de inventário (A) não é pessoa.
  - Nota cancelada não some: ganha uma segunda linha, de função X, que a desfaz.

Sem sinal de porcentagem nos comentários de SQL (psycopg2 interpola) e só Latin-1 neles.
"""

from collections import defaultdict
from datetime import date, datetime, timedelta

import db
import movimentos

TIPOS_OCULOS = (2, 3)  # 2 = receituário, 3 = solar (os mesmos do catálogo, em main.py)
DIAS_DE_VENDA = 30

# A loja que vende e repõe as malas. A 1 não vende desde maio/2026 e ainda guarda 26 mil
# óculos no saldo: somá-la aqui diria "tem" para peça que falta em quem vende.
LOJA_QUE_VENDE = 2

# Onde está o estoque da Focco: SÓ a empresa 2, depósito e malas. A 1 é o sistema antigo,
# fica para consulta (extrato, Panorama com a empresa escolhida); tudo foi transferido para
# a 2, mas o saldo da 1 ficou lá (~24 mil no depósito, 13 mil "em terceiro"), e somar as duas
# contava a mesma mercadoria duas vezes. Decisão do Fábio e do Erick, 21/12/2026.
# Faturamento e pedidos NÃO usam isto: continuam em `db.EMPRESAS_PADRAO`.
EMPRESAS_ESTOQUE = [LOJA_QUE_VENDE]

_FUNCOES = {"V": "Venda", "C": "Compra", "B": "Bonificação", "A": "Acerto de inventário",
            "M": "Demonstração", "G": "Consignação", "X": "Nota cancelada"}


def _consultar(sql: str, params: dict) -> list[tuple]:
    conn = db.conectar()
    try:
        with conn.cursor() as cur:
            cur.execute(sql, params)
            return cur.fetchall()
    finally:
        conn.close()


def _texto(v) -> str:
    return str(v or "").strip()


def _grade(cor, tamanho) -> str:
    """Cor e tamanho como a observação do movimento escreve, sem os espaços dobrados."""
    return " ".join(f"{_texto(cor)} {_texto(tamanho)}".split())


_SQL_SALDO = """
SELECT est.eqpdg_codigo, est.eqpee_cor, est.eqpee_tamanho, est.pgemp_codigo,
       SUM(COALESCE(est.eqpee_estoque, 0)), SUM(COALESCE(est.eqpee_estoqueemterceiro, 0)),
       MAX(col.eqcol_descricao), MAX(tpr.eqtpr_descricao), MAX(gen.eqpdg_nome)
FROM eq_produtoespecificoestoque est
JOIN eq_produtogenerico gen
  ON gen.pgemp_codigo = est.pgemp_codigo AND gen.eqpdg_codigo = est.eqpdg_codigo
LEFT JOIN eq_colecao     col ON col.eqcol_codigo = gen.eqcol_codigo
LEFT JOIN eq_tipoproduto tpr ON tpr.eqtpr_codigo = gen.eqtpr_codigo
WHERE est.pgemp_codigo = ANY(%(empresas)s)
  AND gen.eqtpr_codigo = ANY(%(tipos)s)
  AND COALESCE(est.eqpee_cor, '') NOT IN ('', 'COR')
  AND (%(produto)s IS NULL OR est.eqpdg_codigo = %(produto)s)
GROUP BY 1, 2, 3, 4
"""

# A venda que foi cancelada sai da conta pelo documento: o X repete o documento da nota.
_SQL_VENDA = """
SELECT k.eqpdg_codigo, k.eqpdm_observacao, SUM(k.eqpdm_quantidademovimentada)
FROM eq_produtoespecificomovimento k
JOIN eq_produtogenerico gen
  ON gen.pgemp_codigo = k.pgemp_codigo AND gen.eqpdg_codigo = k.eqpdg_codigo
WHERE k.pgemp_codigo = ANY(%(empresas)s)
  AND k.eqpdm_data >= %(de)s
  AND k.eqpdm_funcao = 'V' AND k.eqpdm_entradasaida = 'S'
  AND k.eqpdm_tipoestoquemovimento = 'I'
  AND gen.eqtpr_codigo = ANY(%(tipos)s)
  AND (%(produto)s IS NULL OR k.eqpdg_codigo = %(produto)s)
  AND NOT EXISTS (
        SELECT 1 FROM eq_produtoespecificomovimento x
        WHERE x.pgemp_codigo = k.pgemp_codigo AND x.pgfll_codigo = k.pgfll_codigo
          AND x.eqpdg_codigo = k.eqpdg_codigo AND x.eqpdm_documento = k.eqpdm_documento
          AND x.eqpdm_funcao = 'X')
GROUP BY 1, 2
"""

_SQL_MALAS = """
SELECT t.eqpdg_codigo, t.pgemp_codigo, t.pgfor_codigo, MAX(v.pgview_nome),
       SUM(t.eqpet_estoqueemterceiro)
FROM eq_produtoespecifestoqterceiro t
LEFT JOIN pg_view_relacionaclnforfun v ON v.pgview_codigo = t.pgfor_codigo
WHERE t.pgemp_codigo = ANY(%(empresas)s)
  AND COALESCE(t.eqpet_estoqueemterceiro, 0) <> 0
  AND (%(produto)s IS NULL OR t.eqpdg_codigo = %(produto)s)
GROUP BY 1, 2, 3
"""


def _montar_pecas(produto: str | None) -> tuple[dict[str, dict], dict[str, list]]:
    params = {"empresas": list(EMPRESAS_ESTOQUE), "tipos": list(TIPOS_OCULOS),
              "produto": produto, "de": date.today() - timedelta(days=DIAS_DE_VENDA - 1)}
    pecas: dict[str, dict] = {}
    cores: dict[str, dict[str, dict]] = defaultdict(dict)
    for cod, cor, tam, loja, saldo, terceiro, marca, tipo, desc in _consultar(_SQL_SALDO, params):
        p = pecas.setdefault(cod, {"codigo": cod, "descricao": _texto(desc),
                                   "marca": _texto(marca), "tipo": _texto(tipo), "vendeu30": 0.0})
        # As duas lojas cadastram a mesma peça; vale o cadastro da que vende.
        if loja == LOJA_QUE_VENDE:
            p.update(descricao=_texto(desc), marca=_texto(marca), tipo=_texto(tipo))
        c = cores[cod].setdefault(_grade(cor, tam), {
            "cor": _texto(cor), "tamanho": _texto(tam), "lojas": {}, "malas": 0.0, "vendeu30": 0.0})
        c["lojas"][loja] = c["lojas"].get(loja, 0) + float(saldo)
        c["malas"] += float(terceiro)

    for cod, obs, qtd in _consultar(_SQL_VENDA, params):
        if cod not in pecas:
            continue
        pecas[cod]["vendeu30"] += float(qtd)
        # Venda sem cor na observação conta na referência e em nenhuma cor: é melhor do que
        # inventar de qual foi.
        if c := cores[cod].get(" ".join(_texto(obs).split())):
            c["vendeu30"] += float(qtd)

    malas: dict[str, list] = defaultdict(list)
    for cod, loja, pessoa, nome, qtd in _consultar(_SQL_MALAS, params):
        malas[cod].append({"loja": loja, "codigo": pessoa, "nome": _texto(nome),
                           "quantidade": float(qtd)})

    for cod, p in pecas.items():
        # Tupla porque são milhares: cor, tamanho, saldo na loja 1, na loja 2, nas malas,
        # venda de 30 dias. Cor sem nada disso é cadastro morto.
        p["cores"] = sorted(
            [c["cor"], c["tamanho"], c["lojas"].get(1, 0), c["lojas"].get(2, 0), c["malas"],
             c["vendeu30"]]
            for c in cores[cod].values()
            if c["malas"] or c["vendeu30"] or any(c["lojas"].values()))
        p["malas"] = len({m["codigo"] for m in malas[cod] if m["quantidade"] > 0})
    return pecas, malas


# Estoque parado (Fábio, 22/12/2026, ponto 6): data de cadastro e última venda por local.
# Três consultas simples juntadas aqui: a junção kardex x nota por texto, num SQL só, passou
# de 5 minutos; separadas, levam ~3 s. Empresas 1 e 2: a referência é a mesma, e a venda da
# empresa 1 é o histórico dela antes de tudo passar para a 2.
_SQL_CADASTRO = """
SELECT eqpdg_codigo, MIN(eqpdg_datahoraregistro)
FROM eq_produtogenerico
WHERE eqtpr_codigo = ANY(%(tipos)s)
GROUP BY 1
"""

_SQL_VENDAS_KARDEX = """
SELECT k.eqpdg_codigo, k.eqpdm_observacao, k.pgemp_codigo, k.pgfll_codigo, k.eqpdm_documento,
       MAX(k.eqpdm_data)
FROM eq_produtoespecificomovimento k
JOIN eq_produtogenerico gen
  ON gen.pgemp_codigo = k.pgemp_codigo AND gen.eqpdg_codigo = k.eqpdg_codigo
WHERE k.pgemp_codigo = ANY(%(empresas)s)
  AND k.eqpdm_funcao = 'V' AND k.eqpdm_entradasaida = 'S'
  AND k.eqpdm_tipoestoquemovimento = 'I'
  AND gen.eqtpr_codigo = ANY(%(tipos)s)
GROUP BY 1, 2, 3, 4, 5
"""

_SQL_CANCELADOS = """
SELECT DISTINCT pgemp_codigo, pgfll_codigo, eqpdg_codigo, eqpdm_documento
FROM eq_produtoespecificomovimento
WHERE pgemp_codigo = ANY(%(empresas)s) AND eqpdm_funcao = 'X'
"""

_SQL_VENDEDOR_DA_NOTA = """
SELECT pgemp_codigo, pgfll_codigo, pgcln_codigo, vdnfs_numeronotafiscal, pgven_codigo
FROM vd_notafiscalsaida
WHERE pgemp_codigo = ANY(%(empresas)s)
"""


def _ultimas_vendas() -> tuple[dict[str, list], str | None]:
    """Por referência: [[grade da observação, vendedor da nota, 'AAAA-MM-DD'], ...].

    A venda do representante baixa do DEPÓSITO no Ciclone (a mala só muda por remessa e
    retorno), então "vendeu nesta mala" é a nota em que o representante é o vendedor.
    Vendedor 0 = nota sem vendedor. Também devolve o dia mais antigo do kardex: antes dele,
    "nunca vendeu" vira "não sabemos".
    """
    p = {"empresas": [1, 2], "tipos": list(TIPOS_OCULOS)}
    cancelados = {(e, f, _texto(c), _texto(d)) for e, f, c, d in _consultar(_SQL_CANCELADOS, p)}
    vendedor = {(e, f, str(cl), str(nf)): int(v or 0)
                for e, f, cl, nf, v in _consultar(_SQL_VENDEDOR_DA_NOTA, p)}
    por: dict[tuple, date] = {}
    desde = None
    for cod, obs, emp, fll, doc, dia in _consultar(_SQL_VENDAS_KARDEX, p):
        cod, doc = _texto(cod), _texto(doc)
        if (emp, fll, cod, doc) in cancelados:
            continue
        cliente, _, nota = doc.partition(" / ")
        ven = vendedor.get((emp, fll, cliente.strip(), nota.strip()), 0)
        k = (cod, " ".join(_texto(obs).split()), ven)
        if dia and (k not in por or dia > por[k]):
            por[k] = dia
        if dia and (desde is None or dia < desde):
            desde = dia
    saida: dict[str, list] = defaultdict(list)
    for (cod, grade, ven), dia in por.items():
        saida[cod].append([grade, ven, dia.isoformat()])
    return saida, (desde.isoformat() if desde else None)


def pecas() -> dict:
    """Todas as referências com saldo ou venda, com as cores dentro."""
    lista = [p for p in _montar_pecas(None)[0].values() if p["cores"] or p["vendeu30"]]
    # Opcional: sem isto a tela de estoque parado diz "sem dado", o resto segue.
    try:
        cadastro = {_texto(c): d for c, d in _consultar(_SQL_CADASTRO, {"tipos": list(TIPOS_OCULOS)})}
        vendas, desde = _ultimas_vendas()
        for p in lista:
            d = cadastro.get(p["codigo"])
            p["cadastro"] = d.date().isoformat() if d else None
            # A grade da observação ("C01 55") vira a cor da peça, como na venda de 30 dias.
            cor_da_grade = {_grade(c[0], c[1]): c[0] for c in p["cores"]}
            p["vendas"] = [[cor_da_grade.get(g, g.split(" ")[0] if g else ""), ven, dia]
                           for g, ven, dia in vendas.get(p["codigo"], [])]
        extra = {"vendas_desde": desde}
    except Exception:
        import logging
        logging.getLogger("erp-gateway").exception("Falha na última venda por local")
        extra = {}
    lista.sort(key=lambda p: (-p["vendeu30"], p["codigo"]))
    return {"dias_de_venda": DIAS_DE_VENDA, "pecas": lista, **extra}


# O motivo da saída que só mexe no depósito está na operação da nota: assistência ou perda.
_SQL_EXTRATO = """
SELECT k.eqpdm_datahoramovimentoreal, k.eqpdm_documento, k.eqpdm_funcao,
       k.eqpdm_tipoestoquemovimento, k.eqpdm_entradasaida, k.eqpdm_quantidademovimentada,
       k.eqpdm_observacao,
       CASE WHEN k.eqpdm_funcao = 'O' AND k.eqpdm_tipoestoquemovimento = 'I'
                 AND k.eqpdm_entradasaida = 'S' THEN (
            SELECT opr.pgopr_descricao
            FROM vd_notafiscalsaida n
            JOIN pg_operacaofiscal opr ON opr.pgopr_codigo = n.pgopr_codigo
            WHERE n.pgemp_codigo = k.pgemp_codigo AND n.pgfll_codigo = k.pgfll_codigo
              AND CAST(n.pgcln_codigo AS TEXT) = SPLIT_PART(k.eqpdm_documento, ' / ', 1)
              AND CAST(n.vdnfs_numeronotafiscal AS TEXT) = SPLIT_PART(k.eqpdm_documento, ' / ', 2)
            LIMIT 1) END
FROM eq_produtoespecificomovimento k
WHERE k.pgemp_codigo = %(loja)s
  AND k.eqpdg_codigo = %(produto)s
  AND k.eqpdm_datahoramovimentoreal >= %(de)s
ORDER BY k.eqpdm_datahoramovimentoreal, k.eqpdm_data, k.eqpdm_sequencia
"""


def _motivo(funcao: str, deposito: float, mala: float, operacao: str) -> str:
    if funcao == "D":
        return "Devolução de venda" if deposito > 0 else "Devolução de compra"
    if funcao != "O":
        return _FUNCOES.get(funcao, f"Movimento {funcao}")
    if deposito < 0 < mala:
        return "Remessa para a mala"
    if mala < 0 < deposito:
        return "Retorno da mala"
    # Só a mala mexeu: o depósito não confirma a mercadoria. Dizer "remessa" ou "retorno"
    # aqui afirmaria um movimento físico que a outra ponta não registrou.
    if not deposito:
        return "Ajuste da mala"
    operacao = operacao.upper()
    if "ASSIST" in operacao:
        return "Assistência"
    if "PERDA" in operacao:
        return "Perda"
    return "Outra saída" if deposito < 0 else "Outra entrada"


def extrato(produto: str, de: date, loja: int = LOJA_QUE_VENDE) -> dict | None:
    """Saldo de hoje e movimentos de uma referência desde `de`, do mais novo ao mais antigo.

    Uma loja por vez: somadas, o saldo parado da Focco 01 cobre o negativo da Focco 02 (a PW6182
    tinha 135 numa e -11 na outra, e apareceria com 124).

    O saldo de cada linha é refeito de trás para frente a partir do saldo de hoje, como no
    extrato da Power. O Ciclone grava o saldo em cada movimento, mas fora de ordem
    quando duas notas saem juntas (7 em cada 100 linhas); refeito, sempre fecha.
    """
    todas, malas = _montar_pecas(produto)
    peca = todas.get(produto)
    if peca is None:
        return None
    linhas = _consultar(_SQL_EXTRATO, {
        "loja": loja, "produto": produto, "de": datetime.combine(de, datetime.min.time())})

    # Uma nota leva várias cores da mesma referência, e a remessa são duas linhas: junta
    # tudo num movimento só. O dia entra na chave porque o mesmo número pode voltar.
    grupos: dict[tuple, dict] = {}
    for quando, doc, funcao, local, sentido, qtd, obs, operacao in linhas:
        doc = _texto(doc)
        g = grupos.setdefault((quando.date(), doc, funcao), {
            "quando": quando, "documento": doc, "funcao": funcao,
            "deposito": 0.0, "mala": 0.0, "de_terceiro": 0.0, "operacao": "", "cores": {}})
        q = float(qtd) * (1 if sentido == "E" else -1)
        g[{"I": "deposito", "E": "mala"}.get(local, "de_terceiro")] += q
        g["operacao"] = g["operacao"] or _texto(operacao)
        cor = " ".join(_texto(obs).replace("|", " ").split())
        if cor and funcao != "A":
            g["cores"].setdefault(cor, {})[local] = g["cores"].get(cor, {}).get(local, 0) + float(qtd)

    pessoas = {int(p) for g in grupos.values() if g["funcao"] != "A"
               and (p := g["documento"].split(" / ")[0]).isdigit()}
    nomes = dict(_consultar(
        "SELECT pgview_codigo, pgview_nome FROM pg_view_relacionaclnforfun "
        "WHERE pgview_codigo = ANY(%(p)s)", {"p": list(pessoas)})) if pessoas else {}
    canceladas = {g["documento"] for g in grupos.values() if g["funcao"] == "X"}

    deposito = sum(c[1 + loja] for c in peca["cores"])  # c[2] = loja 1, c[3] = loja 2
    nas_malas = sum(m["quantidade"] for m in malas[produto] if m["loja"] == loja)
    saldo_d, saldo_m = deposito, nas_malas
    movimentos = []
    for g in sorted(grupos.values(), key=lambda g: g["quando"], reverse=True):
        pessoa, _, nota = g["documento"].partition(" / ")
        e_pessoa = g["funcao"] != "A" and pessoa.isdigit()
        movimentos.append({
            "quando": g["quando"].isoformat(timespec="minutes"),
            "motivo": _motivo(g["funcao"], g["deposito"], g["mala"], g["operacao"]),
            "pessoa": _texto(nomes.get(int(pessoa))) if e_pessoa else "",
            "nota": nota if e_pessoa else "",
            # A cor aparece no depósito E na mala da mesma remessa; conta uma vez só.
            "cores": [[cor, max(q.values())] for cor, q in g["cores"].items()],
            "deposito": g["deposito"], "mala": g["mala"], "de_terceiro": g["de_terceiro"],
            "saldo_deposito": saldo_d, "saldo_mala": saldo_m,
            "cancelada": g["documento"] in canceladas,
        })
        saldo_d -= g["deposito"]
        saldo_m -= g["mala"]

    por_mala: dict[int, dict] = {}
    for m in malas[produto]:
        total = por_mala.setdefault(m["codigo"], {"codigo": m["codigo"], "nome": m["nome"], "quantidade": 0.0})
        total["quantidade"] += m["quantidade"]

    return {**peca, "loja": loja, "de": de.isoformat(), "deposito": deposito, "nas_malas": nas_malas,
            "inicial_deposito": saldo_d, "inicial_mala": saldo_m,
            "por_mala": sorted(por_mala.values(), key=lambda m: -m["quantidade"]),
            "movimentos": movimentos}


# Retorno de verdade: a MESMA nota tira da mala (E sai) e poe no deposito (I entra). Nota que
# so mexe num dos lados e ajuste de saldo, nao mercadoria voltando: em agosto/2026 houve 23
# delas, e conta-las aqui inventaria peca devolvida. Cancelada (X) tambem fica fora.
#
# Observacao = "COR  TAMANHO". A cor passa pelo cadastro da grade porque em alguns produtos
# ela e por extenso e o codigo auxiliar e outro (OB1105 "PRETO F" = "OB1105 C1"): montar o
# codigo com o texto separava o retorno da remessa e criava falta e sobra falsas.
#
# ATE FEV/2023 a observacao vinha INVERTIDA, "TAMANHO  COR" ("54  S01"). Ler sempre a primeira
# parte como cor criava a peca "OB1016 54", que nao existe: sem marca, e com o retorno fora da
# peca certa (4.922 un so no Michel). Por isso o par inteiro e procurado na grade nas duas
# ordens; cortar o texto ficou so para a grade que saiu do cadastro.
_SQL_RETORNOS = """
SELECT COALESCE(
           (SELECT est.eqpee_referenciaauxiliargrade
            FROM eq_produtoespecificoestoque est
            WHERE est.eqpdg_codigo = k.eqpdg_codigo AND est.pgemp_codigo = k.pgemp_codigo
              AND CONCAT(TRIM(est.eqpee_cor), ' ', TRIM(est.eqpee_tamanho))
                  = REGEXP_REPLACE(TRIM(k.eqpdm_observacao), '\\s+', ' ', 'g')
            LIMIT 1),
           (SELECT est.eqpee_referenciaauxiliargrade
            FROM eq_produtoespecificoestoque est
            WHERE est.eqpdg_codigo = k.eqpdg_codigo AND est.pgemp_codigo = k.pgemp_codigo
              AND CONCAT(TRIM(est.eqpee_tamanho), ' ', TRIM(est.eqpee_cor))
                  = REGEXP_REPLACE(TRIM(k.eqpdm_observacao), '\\s+', ' ', 'g')
            LIMIT 1),
           (SELECT est.eqpee_referenciaauxiliargrade
            FROM eq_produtoespecificoestoque est
            WHERE est.eqpdg_codigo = k.eqpdg_codigo AND est.pgemp_codigo = k.pgemp_codigo
              AND est.eqpee_cor = REGEXP_REPLACE(TRIM(k.eqpdm_observacao), '\\s+\\S+$', '')
            LIMIT 1),
           CONCAT(k.eqpdg_codigo, ' ',
                  REGEXP_REPLACE(TRIM(k.eqpdm_observacao), '\\s+\\S+$', ''))),
       MAX(gen.eqpdg_nome),
       SUM(k.eqpdm_quantidademovimentada),
       k.pgemp_codigo, SPLIT_PART(k.eqpdm_documento, ' / ', 2), k.eqpdm_data
FROM eq_produtoespecificomovimento k
JOIN eq_produtogenerico gen
  ON gen.pgemp_codigo = k.pgemp_codigo AND gen.eqpdg_codigo = k.eqpdg_codigo
WHERE k.pgemp_codigo = ANY(%(empresas)s)
  AND k.eqpdm_data BETWEEN %(de)s AND %(ate)s
  AND k.eqpdm_funcao = 'O'
  AND k.eqpdm_tipoestoquemovimento = 'E' AND k.eqpdm_entradasaida = 'S'
  AND SPLIT_PART(k.eqpdm_documento, ' / ', 1) = %(vendedor)s
  AND EXISTS (
        SELECT 1 FROM eq_produtoespecificomovimento i
        WHERE i.pgemp_codigo = k.pgemp_codigo AND i.pgfll_codigo = k.pgfll_codigo
          AND i.eqpdg_codigo = k.eqpdg_codigo AND i.eqpdm_documento = k.eqpdm_documento
          AND i.eqpdm_funcao = 'O' AND i.eqpdm_tipoestoquemovimento = 'I'
          AND i.eqpdm_entradasaida = 'E')
  AND NOT EXISTS (
        SELECT 1 FROM eq_produtoespecificomovimento x
        WHERE x.pgemp_codigo = k.pgemp_codigo AND x.pgfll_codigo = k.pgfll_codigo
          AND x.eqpdg_codigo = k.eqpdg_codigo AND x.eqpdm_documento = k.eqpdm_documento
          AND x.eqpdm_funcao = 'X')
GROUP BY k.eqpdg_codigo, k.eqpdm_observacao, k.pgemp_codigo, 5, k.eqpdm_data
"""

# Retorno emitido em operacao que NAO baixa a mala no Ciclone. Em 07 e 10/08/2026 sairam 25
# notas assim (3.385 un, cinco representantes): a 29043/19043 ("C/T") SOMA no estoque em
# terceiro em vez de baixar, e a 29121 (demonstracao) nao mexe nele. A nota existe e a remessa
# foi devolvida, mas a consulta acima, que le o movimento de estoque, nao as enxerga; por isso
# aqui a leitura e pela nota de entrada.
#
# O NOT EXISTS evita contar em dobro se o Ciclone reprocessar a nota e ela passar a baixar. Se
# o acerto deles vier em OUTRA nota de retorno (29041/19041), estas operacoes saem da lista.
OPERACOES_RETORNO_SEM_BAIXA = (29043, 19043, 29121)

_SQL_RETORNOS_SEM_BAIXA = """
SELECT COALESCE(
           (SELECT est.eqpee_referenciaauxiliargrade
            FROM eq_produtoespecificoestoque est
            WHERE est.eqpdg_codigo = p.eqpdg_codigo AND est.pgemp_codigo = p.pgemp_codigo
              AND TRIM(est.eqpee_cor) = TRIM(p.eqcor_codigo)
              AND TRIM(est.eqpee_tamanho) = TRIM(p.eqtam_codigo)
            LIMIT 1),
           CONCAT(p.eqpdg_codigo, ' ', TRIM(p.eqcor_codigo))),
       MAX(p.eqnfp_nomeproduto),
       SUM(p.eqnfp_quantidade),
       n.pgemp_codigo, CAST(n.eqnfe_numeronotafiscal AS TEXT), n.eqnfe_datamovimento
FROM eq_notafiscalentrada n
JOIN eq_notafiscalentradaproduto p
  ON p.pgemp_codigo = n.pgemp_codigo AND p.pgfll_codigo = n.pgfll_codigo
 AND p.eqnfe_sequencianotafiscal = n.eqnfe_sequencianotafiscal
WHERE n.pgemp_codigo = ANY(%(empresas)s)
  AND n.eqnfe_datamovimento BETWEEN %(de)s AND %(ate)s
  AND CAST(n.pgfor_codigo AS TEXT) = %(vendedor)s
  AND n.pgopr_codigo = ANY(%(operacoes)s)
  AND n.eqnfe_situacao = 'A'
  AND n.eqnfe_sequenciacancelamento = (
        SELECT MAX(v.eqnfe_sequenciacancelamento)
        FROM eq_notafiscalentrada v
        WHERE v.pgemp_codigo = n.pgemp_codigo AND v.pgfll_codigo = n.pgfll_codigo
          AND v.pgopr_codigo = n.pgopr_codigo AND v.pgfor_codigo = n.pgfor_codigo
          AND v.eqnfe_numeronotafiscal = n.eqnfe_numeronotafiscal
          AND v.eqnfe_serienotafiscal = n.eqnfe_serienotafiscal)
  AND NOT EXISTS (
        SELECT 1 FROM eq_produtoespecificomovimento k
        WHERE k.pgemp_codigo = n.pgemp_codigo AND k.pgfll_codigo = n.pgfll_codigo
          AND k.eqpdg_codigo = p.eqpdg_codigo
          AND k.eqpdm_documento = CONCAT(n.pgfor_codigo, ' / ', n.eqnfe_numeronotafiscal)
          AND k.eqpdm_data = n.eqnfe_datamovimento
          AND k.eqpdm_funcao = 'O'
          AND k.eqpdm_tipoestoquemovimento = 'E' AND k.eqpdm_entradasaida = 'S')
GROUP BY p.eqpdg_codigo, p.eqcor_codigo, p.eqtam_codigo, p.pgemp_codigo, n.pgemp_codigo, 5, 6
"""


def retornos(vendedor: int, de: date, ate: date, empresas: list[int] | None = None) -> list[dict]:
    """O que saiu da mala do representante e voltou ao deposito, por nota, referencia e cor.

    A data e a da NOTA. Quando a peca volta antes de a nota ser feita, o retorno cai no
    periodo seguinte: em 2026-12 o Danilson contou dia 2 ja sem as pecas da nota do dia 7.
    """
    params = {"empresas": empresas or list(db.EMPRESAS_PADRAO), "de": de, "ate": ate,
              "vendedor": str(vendedor), "operacoes": list(OPERACOES_RETORNO_SEM_BAIXA)}
    linhas = []
    for cod, nome, qtd, loja, nota, data in (
            _consultar(_SQL_RETORNOS, params) + _consultar(_SQL_RETORNOS_SEM_BAIXA, params)):
        linhas.append({"codigo_auxiliar": _texto(cod), "nome": _texto(nome),
                       "retorno": float(qtd), "loja": int(loja), "nota": _texto(nota), "data": data})
    return linhas


# Acerto de estoque com terceiro (59494/69494, tipo de pedido 99). A venda da mala baixa do
# DEPOSITO no Ciclone; o acerto tira depois a mesma peca da mala e a devolve ao deposito. Por
# isso ele NAO entra na conta como saida: a venda ja esta la e a peca contaria duas vezes
# (1.296 das 1.507 un do Michel). Serve de PONTO DE PARTIDA, com o saldo que o Ciclone tinha
# no fim daquele dia (Erick, 28/12/2026).
#
# O tipo 99 fica no filtro porque ha remessa (tipo 7) emitida com a mesma operacao.
OPERACOES_ACERTO = (59494, 69494)
TIPO_PEDIDO_ACERTO = 99

_SQL_ULTIMO_ACERTO = """
SELECT MAX(n.vdnfs_datamovimento)
FROM vd_notafiscalsaida n
JOIN vd_pedidovenda p
      ON  n.pgemp_codigo = p.pgemp_codigo
      AND n.pgfll_codigo = p.pgfll_codigo
      AND n.vdpdv_codigo = p.vdpdv_codigo
WHERE n.pgemp_codigo = ANY(%(empresas)s)
  AND n.pgcln_codigo = %(vendedor)s
  AND n.pgopr_codigo = ANY(%(operacoes)s)
  AND p.vdtpo_codigo = %(tipo)s
  AND n.vdnfs_situacao <> 'C'
"""

# Saldo da mala no fim do dia, somando o kardex. O codigo da peca sai da grade como em
# `_SQL_RETORNOS` (a observacao vem nas duas ordens). Saldo negativo FICA: e o que o Ciclone
# tinha, e esconde-lo faria o total diferir do saldo oficial daquele dia.
_SQL_SALDO_MALA_NO_DIA = """
WITH s AS (
    SELECT k.pgemp_codigo, k.eqpdg_codigo,
           REGEXP_REPLACE(TRIM(k.eqpdm_observacao), '\\s+', ' ', 'g') AS obs,
           SUM(CASE WHEN k.eqpdm_entradasaida = 'E' THEN k.eqpdm_quantidademovimentada
                    ELSE -k.eqpdm_quantidademovimentada END) AS qtd
    FROM eq_produtoespecificomovimento k
    WHERE k.pgemp_codigo = ANY(%(empresas)s)
      AND k.eqpdm_data <= %(dia)s
      AND k.eqpdm_tipoestoquemovimento = 'E'
      AND SPLIT_PART(k.eqpdm_documento, ' / ', 1) = %(vendedor)s
    GROUP BY 1, 2, 3
)
SELECT COALESCE(
           (SELECT est.eqpee_referenciaauxiliargrade
            FROM eq_produtoespecificoestoque est
            WHERE est.eqpdg_codigo = s.eqpdg_codigo AND est.pgemp_codigo = s.pgemp_codigo
              AND CONCAT(TRIM(est.eqpee_cor), ' ', TRIM(est.eqpee_tamanho)) = s.obs
            LIMIT 1),
           (SELECT est.eqpee_referenciaauxiliargrade
            FROM eq_produtoespecificoestoque est
            WHERE est.eqpdg_codigo = s.eqpdg_codigo AND est.pgemp_codigo = s.pgemp_codigo
              AND CONCAT(TRIM(est.eqpee_tamanho), ' ', TRIM(est.eqpee_cor)) = s.obs
            LIMIT 1),
           (SELECT est.eqpee_referenciaauxiliargrade
            FROM eq_produtoespecificoestoque est
            WHERE est.eqpdg_codigo = s.eqpdg_codigo AND est.pgemp_codigo = s.pgemp_codigo
              AND est.eqpee_cor = REGEXP_REPLACE(s.obs, '\\s+\\S+$', '')
            LIMIT 1),
           CONCAT(s.eqpdg_codigo, ' ', REGEXP_REPLACE(s.obs, '\\s+\\S+$', ''))),
       gen.eqpdg_nome, s.qtd
FROM s
JOIN eq_produtogenerico gen
  ON gen.pgemp_codigo = s.pgemp_codigo AND gen.eqpdg_codigo = s.eqpdg_codigo
WHERE s.qtd <> 0
"""


def ultimo_acerto(vendedor: int, empresas: list[int] | None = None) -> dict | None:
    """O dia do ultimo acerto da mala e o saldo dela no Ciclone no fim desse dia, por peca.

    None para quem nunca teve acerto: a tela nem oferece a opcao.
    """
    emp = list(empresas or db.EMPRESAS_PADRAO)
    dia = _consultar(_SQL_ULTIMO_ACERTO, {
        "empresas": emp, "vendedor": int(vendedor), "operacoes": list(OPERACOES_ACERTO),
        "tipo": TIPO_PEDIDO_ACERTO})[0][0]
    if dia is None:
        return None
    pecas: dict[str, dict] = {}
    for cod, nome, qtd in _consultar(_SQL_SALDO_MALA_NO_DIA, {
            "empresas": emp, "vendedor": str(vendedor), "dia": dia}):
        codigo = _texto(cod)
        if movimentos.eh_acessorio(codigo):
            continue
        chave = movimentos.normalizar_codigo(codigo)
        peca = pecas.setdefault(chave, {"key": chave, "codigo_auxiliar": codigo,
                                        "nome": _texto(nome), "quantidade": 0.0})
        peca["quantidade"] += float(qtd)
    return {"data": dia.isoformat()[:10],
            "saldo": [p for p in pecas.values() if p["quantidade"]]}
