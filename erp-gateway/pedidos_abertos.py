"""
Pedidos de mala ainda SEM nota no Ciclone — os "pedidos em aberto".

Pedido do Erick (15/12/2026): o app só enxerga o que foi faturado, porque toda a conta da
mala parte da NOTA de saída (`db.SQL_PEDIDOS` começa em `vd_notafiscalsaida`). Um pedido de
remessa que já foi entregue ao representante, mas continua aberto, some da conferência e
vira falta falsa na contagem. Esta consulta parte do PEDIDO, para mostrar esses casos.

O que se viu no banco (15/12/2026):
  - Pedido aberto = `vdpdv_situacao = 'N'`. Ao faturar vira 'A' ("gerou nota").
  - Os itens moram em `vd_pedidovendaproduto`, com a mesma grade (produto + cor) da nota.
  - Não há nota vinculada (`vd_pedidovendadocvinculado` vazio para eles).

O vínculo com o representante é o MESMO da conta da mala (`mala.py`): remessa pelo
destinatário, venda pelo vendedor do pedido. Assim a conferência acha os mesmos pedidos
que acharia se já estivessem faturados.

Sem sinal de porcentagem nos comentários de SQL (psycopg2 interpola) e só Latin-1 neles.
"""

from datetime import date

import pandas as pd

import db
import movimentos

_SQL = """
SELECT
    p.pgemp_codigo                        AS empresa,
    p.vdpdv_codigo                        AS pedido,
    p.vdtpo_codigo                        AS tipo_pedido_cod,
    COALESCE(tp.vdtpo_descricao, '')      AS tipo_pedido_desc,
    p.vdpdv_datahoraemissao               AS emissao,
    p.pgopr_codigo                        AS operacao_cod,
    p.pgcln_codigo                        AS cliente_cod,
    COALESCE(TRIM(cln.pgview_nome), '')   AS cliente_nome,
    p.pgven_codigo                        AS vendedor_pedido_cod,
    cln.pgview_vendedorresponsavel        AS vendedor_resp_cod,
    /* Venda: o vendedor do pedido. Remessa: o destinatario; remessa a cliente (nao a um
       representante) fica com o responsavel por ele, so para exibir. */
    CASE WHEN p.vdtpo_codigo <> ALL(%(tipos_remessa)s) THEN p.pgven_codigo
         WHEN EXISTS (SELECT 1 FROM pg_vendedor pv WHERE pv.pgven_codigo = p.pgcln_codigo)
         THEN p.pgcln_codigo
         ELSE COALESCE(cln.pgview_vendedorresponsavel, p.pgven_codigo) END AS representante_cod,
    COALESCE(TRIM((SELECT f.pgfun_nome FROM pg_funcionario f WHERE f.pgfun_codigo =
        CASE WHEN p.vdtpo_codigo <> ALL(%(tipos_remessa)s) THEN p.pgven_codigo
         WHEN EXISTS (SELECT 1 FROM pg_vendedor pv WHERE pv.pgven_codigo = p.pgcln_codigo)
             THEN p.pgcln_codigo
             ELSE COALESCE(cln.pgview_vendedorresponsavel, p.pgven_codigo) END)), '')
                                          AS representante_nome,
    COALESCE(TRIM(fcria.pgfun_nome), '')  AS criou_pedido,
    COALESCE(TRIM(p.vdpdv_observacao), '') AS obs_pedido,
    COALESCE(
        (SELECT est.eqpee_referenciaauxiliargrade
         FROM eq_produtoespecificoestoque est
         WHERE est.eqpdg_codigo = pp.eqpdg_codigo
           AND est.eqpee_cor    = pp.eqcor_codigo
           AND est.pgemp_codigo = p.pgemp_codigo
         LIMIT 1),
        CONCAT(pp.eqpdg_codigo, ' ', pp.eqcor_codigo)
    )                                     AS codigo_auxiliar,
    COALESCE(pp.vdpvp_nomeproduto, '')    AS nome,
    COALESCE(col.eqcol_descricao, '')     AS marca,
    COALESCE(pp.vdpvp_quantidade, 0)      AS quantidade,
    COALESCE(pp.vdpvp_valortotalliquido, 0) AS valor,
    /* Conferencia de separacao feita ('C'): a peca saiu da prateleira, mesmo sem nota. */
    (p.vdpdv_situacaoconferencia = 'C')   AS conferido,
    /* Fabio, 22/12/2026: a mesma peca ja faturada DEPOIS do pedido, para o mesmo cliente,
       em outra nota. Se o pedido estiver marcado para contar na mala, contaria duas vezes. */
    (SELECT COALESCE(SUM(np.vdnfp_quantidade), 0)
     FROM vd_notafiscalsaida n2
     JOIN vd_notafiscalsaidaproduto np
           ON np.pgemp_codigo = n2.pgemp_codigo AND np.pgfll_codigo = n2.pgfll_codigo
          AND np.vdnfs_sequencianotafiscal = n2.vdnfs_sequencianotafiscal
     WHERE n2.pgemp_codigo = p.pgemp_codigo AND n2.pgcln_codigo = p.pgcln_codigo
       AND n2.vdnfs_situacao <> 'C'
       AND n2.vdnfs_dataemissao >= p.vdpdv_datahoraemissao::date
       AND np.eqpdg_codigo = pp.eqpdg_codigo AND np.eqcor_codigo = pp.eqcor_codigo
    )                                     AS faturado_depois,
    (SELECT STRING_AGG(DISTINCT CAST(n2.vdnfs_numeronotafiscal AS TEXT), ', ')
     FROM vd_notafiscalsaida n2
     JOIN vd_notafiscalsaidaproduto np
           ON np.pgemp_codigo = n2.pgemp_codigo AND np.pgfll_codigo = n2.pgfll_codigo
          AND np.vdnfs_sequencianotafiscal = n2.vdnfs_sequencianotafiscal
     WHERE n2.pgemp_codigo = p.pgemp_codigo AND n2.pgcln_codigo = p.pgcln_codigo
       AND n2.vdnfs_situacao <> 'C'
       AND n2.vdnfs_dataemissao >= p.vdpdv_datahoraemissao::date
       AND np.eqpdg_codigo = pp.eqpdg_codigo AND np.eqcor_codigo = pp.eqcor_codigo
    )                                     AS notas_depois
FROM vd_pedidovenda p
JOIN vd_pedidovendaproduto pp
      ON  pp.pgemp_codigo = p.pgemp_codigo
      AND pp.pgfll_codigo = p.pgfll_codigo
      AND pp.vdpdv_codigo = p.vdpdv_codigo
LEFT JOIN vd_tipopedidovendaorcamento tp
      ON  tp.vdtpo_codigo = p.vdtpo_codigo
      AND tp.pgemp_codigo = p.pgemp_codigo
      AND tp.pgfll_codigo = p.pgfll_codigo
LEFT JOIN pg_view_relacionaclnforfun cln ON cln.pgview_codigo = p.pgcln_codigo
LEFT JOIN eq_produtogenerico gen
      ON gen.pgemp_codigo = p.pgemp_codigo AND gen.eqpdg_codigo = pp.eqpdg_codigo
LEFT JOIN eq_colecao col ON col.eqcol_codigo = gen.eqcol_codigo
LEFT JOIN pg_usuario ucria ON ucria.pgfun_codigo = p.vdpdv_usuarioinsert
LEFT JOIN pg_funcionario fcria ON fcria.pgfun_codigo = ucria.pgfun_codigo
WHERE p.pgemp_codigo = ANY(%(empresas)s)
  AND p.vdpdv_situacao = 'N'
  AND p.vdtpo_codigo = ANY(%(tipos)s)
  AND p.vdpdv_datahoraemissao::date BETWEEN %(de)s AND %(ate)s
  /* Nota cancelada nao conta: o pedido volta a estar em aberto. */
  AND NOT EXISTS (
      SELECT 1 FROM vd_notafiscalsaida n
      WHERE n.pgemp_codigo = p.pgemp_codigo AND n.pgfll_codigo = p.pgfll_codigo
        AND n.vdpdv_codigo = p.vdpdv_codigo AND n.vdnfs_situacao <> 'C')
"""

# O vinculo de mala.py: remessa pelo DESTINATARIO, venda pelo VENDEDOR do pedido. O
# responsavel pelo cliente puxava pedidos de outros representantes.
_SQL_VINCULO = (
    "\n  AND ((p.vdtpo_codigo = ANY(%(tipos_remessa)s) AND p.pgcln_codigo = ANY(%(vendedores)s))"
    " OR (p.vdtpo_codigo <> ALL(%(tipos_remessa)s) AND p.pgven_codigo = ANY(%(vendedores)s)))"
)


def pedidos_abertos(de: date, ate: date, vendedores: list[int] | None = None,
                    empresas: list[int] | None = None,
                    tipos_remessa: list[int] | None = None,
                    tipos_venda: list[int] | None = None) -> pd.DataFrame:
    """Uma linha por item de pedido aberto, com `tipo` = remessa | venda.

    Só os tipos de pedido que mexem na mala (os mesmos padrões de `movimentos.py`) e sem
    acessórios, que não entram na contagem. `de`/`ate` filtram a EMISSÃO do pedido: ele
    não tem data de movimento, porque não movimentou nada no sistema ainda.
    """
    tremessa = set(movimentos.TIPOS_REMESSA if tipos_remessa is None else tipos_remessa)
    tvenda = set(movimentos.TIPOS_VENDA if tipos_venda is None else tipos_venda)
    params = {"empresas": list(empresas or db.EMPRESAS_PADRAO),
              "tipos": sorted(tremessa | tvenda), "de": str(de), "ate": str(ate),
              "tipos_remessa": sorted(tremessa)}
    sql = _SQL
    if vendedores:
        sql += _SQL_VINCULO
        params["vendedores"] = [int(v) for v in vendedores]
    sql += "\nORDER BY p.vdpdv_datahoraemissao, p.vdpdv_codigo"
    conn = db.conectar()
    try:
        df = pd.read_sql_query(sql, conn, params=params)
    finally:
        conn.close()
    if df.empty:
        return df.assign(tipo=pd.Series(dtype=str), key=pd.Series(dtype=str))
    df = df[~df["codigo_auxiliar"].astype(str).map(movimentos.eh_acessorio)].copy()
    df["tipo"] = df["tipo_pedido_cod"].map(
        lambda t: "remessa" if t in tremessa else "venda")
    df["key"] = df["codigo_auxiliar"].map(movimentos.normalizar_codigo)
    df["quantidade"] = pd.to_numeric(df["quantidade"], errors="coerce").fillna(0)
    df["valor"] = pd.to_numeric(df["valor"], errors="coerce").fillna(0)
    df["faturado_depois"] = pd.to_numeric(df["faturado_depois"], errors="coerce").fillna(0)
    df["conferido"] = df["conferido"].fillna(False).astype(bool)
    df["notas_depois"] = df["notas_depois"].fillna("")
    return df.reset_index(drop=True)


# A primeira remessa do representante: o "desde o inicio" da conferencia da mala.
# Pela EMISSAO do pedido, a mesma data que a conferencia usa para recortar as notas.
_SQL_PRIMEIRA_REMESSA = """
SELECT MIN(p.vdpdv_datahoraemissao)::date
FROM vd_notafiscalsaida n
JOIN vd_pedidovenda p
      ON  n.pgemp_codigo = p.pgemp_codigo
      AND n.pgfll_codigo = p.pgfll_codigo
      AND n.vdpdv_codigo = p.vdpdv_codigo
WHERE n.pgemp_codigo = ANY(%(empresas)s)
  AND p.vdtpo_codigo = ANY(%(tipos)s)
  AND n.vdnfs_situacao <> 'C'
  /* So o destinatario: o responsavel pelo cliente puxava remessa de outro representante. */
  AND n.pgcln_codigo = %(vendedor)s
"""


# A primeira VENDA de mala do representante: vendedor da nota, a regra de mala.py.
# Ha quem venda antes de receber remessa (Danilson: venda 05/06/26, remessa 18/06/26).
_SQL_PRIMEIRA_VENDA = """
SELECT MIN(p.vdpdv_datahoraemissao)::date
FROM vd_notafiscalsaida n
JOIN vd_pedidovenda p
      ON  n.pgemp_codigo = p.pgemp_codigo
      AND n.pgfll_codigo = p.pgfll_codigo
      AND n.vdpdv_codigo = p.vdpdv_codigo
LEFT JOIN pg_view_relacionaclnforfun cln ON cln.pgview_codigo = n.pgcln_codigo
WHERE n.pgemp_codigo = ANY(%(empresas)s)
  AND p.vdtpo_codigo = ANY(%(tipos)s)
  AND n.vdnfs_situacao <> 'C'
  AND (n.pgven_codigo = %(vendedor)s
       OR (%(carteira)s AND cln.pgview_vendedorresponsavel = %(vendedor)s))
"""


def primeira_venda(vendedor: int, empresas: list[int] | None = None,
                   tipos_venda: list[int] | None = None, carteira: bool = False) -> date | None:
    """Dia da primeira venda de mala faturada pelo representante; None se nunca vendeu.

    `carteira=True` conta também a venda de outro a cliente da carteira dele.
    """
    tipos = sorted(movimentos.TIPOS_VENDA if tipos_venda is None else tipos_venda)
    conn = db.conectar()
    try:
        with conn.cursor() as cur:
            cur.execute(_SQL_PRIMEIRA_VENDA, {
                "empresas": list(empresas or db.EMPRESAS_PADRAO), "tipos": tipos,
                "vendedor": int(vendedor), "carteira": bool(carteira)})
            linha = cur.fetchone()
    finally:
        conn.close()
    return linha[0] if linha else None


def primeira_remessa(vendedor: int, empresas: list[int] | None = None,
                     tipos_remessa: list[int] | None = None) -> date | None:
    """Dia da primeira remessa faturada para o representante; None se nunca recebeu."""
    tipos = sorted(movimentos.TIPOS_REMESSA if tipos_remessa is None else tipos_remessa)
    conn = db.conectar()
    try:
        with conn.cursor() as cur:
            cur.execute(_SQL_PRIMEIRA_REMESSA, {
                "empresas": list(empresas or db.EMPRESAS_PADRAO), "tipos": tipos,
                "vendedor": int(vendedor)})
            linha = cur.fetchone()
    finally:
        conn.close()
    return linha[0] if linha else None
