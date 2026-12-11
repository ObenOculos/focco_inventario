"""
Panorama gerencial — agregacoes do Ciclone para a visao do gestor.

POR QUE ESTE MODULO EXISTE, e por que ele nao esta em `db.py`:

`db.py`, `regras.py` e `movimentos.py` sao compartilhados com a ferramenta tkinter
e servem a AUDITORIA — linha a linha, para achar nota emitida com operacao errada.
O Panorama responde outra pergunta ("quanto saiu, de que, para onde") e por isso
precisa do oposto: o `GROUP BY` acontece no Postgres e o que atravessa a VPN sao
centenas de linhas, nao dezenas de milhares. Colocar isso em `db.py` obrigaria a
ferramenta tkinter a carregar consulta que ela nunca usa; deixar no `main.py`
misturaria SQL com transporte HTTP. Mesmo precedente do `SQL_CATALOGO`, que ja
mora no gateway pelo mesmo motivo (e so o app precisa dele).

O que NAO se repete aqui: a CLASSIFICACAO. `classif_operacao` (VENDA, REMESSA,
BONIFICACAO...) continua saindo de `regras.classificar_operacao`, importado. Ela e
funcao pura do CFOP, entao aplica-la DEPOIS do `GROUP BY` da exatamente o mesmo
resultado que aplicar linha a linha — e mantem uma definicao so de "o que e uma
venda" para a tela de auditoria e para a do gestor.

Teto de linhas: quem confere e o `main.py`, com `_conferir_limite`, igual as demais
rotas.
"""

from typing import Any

import pandas as pd

import db
import regras

# Dimensoes de categoria do produto, na hierarquia do Ciclone.
#
# Sao as MESMAS quatro do `SQL_CATALOGO` (marca/tipo/subtipo/grupo) e do
# `categoriasProduto.ts` no app, com os mesmos joins — a tela cruza este resultado
# com o catalogo sincronizado, e um vocabulario diferente dos dois lados produziria
# categorias que nao se encontram.
#
# Lembrete de leitura, porque os nomes do Ciclone enganam: MARCA e a "colecao"
# (OBEN, POWER, CORE EYES); TIPO e o tipo de produto (OCULOS RECEITUARIO, OCULOS
# SOLAR); SUBTIPO e o grupo ESPECIFICO, que na pratica e o publico (MASCULINO,
# FEMININO); GRUPO e o grupo GENERICO, que e o material (ACETATO, METAL).
CATEGORIAS = {
    "marca": "col.eqcol_descricao",
    "tipo": "tpr.eqtpr_descricao",
    "subtipo": "gru.eqgru_descricao",
    "grupo": "grg.eqgrg_descricao",
}

# Categoria ausente vira string VAZIA, nunca NULL.
#
# Duas razoes, e a segunda e a que morde: (1) NULL e '' seriam dois grupos com o
# mesmo sentido, como ja se resolveu no `/produtos`; (2) `= ANY(array)` NUNCA casa
# com NULL, entao um recorte por categoria simplesmente perderia essas linhas em
# silencio ao descer para o nivel de produto. Com '' os dois lados usam a mesma
# expressao, e o app traduz para "Sem categoria" com a definicao que ja tem.
def _categoria(coluna: str) -> str:
    return f"COALESCE(NULLIF(TRIM({coluna}), ''), '')"


# ===========================================================================
# PRECO E CUSTO — as duas expressoes que valorizam uma unidade
# ===========================================================================
#
# Vivem no topo porque QUATRO consultas as usam: estoque interno, estoque em
# terceiro e as duas de saida (para o CMV). Duas formas diferentes de dizer "quanto
# vale" produziriam dois valores para o mesmo produto entre telas.
#
# `_PRECO_TABELA` e a MESMA expressao do `SQL_CATALOGO` que alimenta o catalogo do
# app.
#
# ATENCAO: AS DUAS DEPENDEM DO ALIAS `pe` = `eq_produtoespecifico`. Quem as usar precisa
# ter esse join, casado por empresa+filial+produto — que e a chave da tabela, entao
# e 1:1 e nao multiplica quantidade.
_PRECO_TABELA = "COALESCE(pe.eqpde_valorvendaatacado, pe.eqpde_valorvendavarejo, 0)"
_CUSTO_UNITARIO = (
    "(COALESCE(pe.eqpde_valorcustoindireto, 0) + COALESCE(pe.eqpde_valorcustodireto, 0))"
)


# Blocos de JOIN compartilhados pelos dois niveis.
#
# Sao os mesmos de `SQL_PEDIDOS` mais os tres joins de categoria que o catalogo usa.
# Todos LEFT pelo motivo ja registrado no `SQL_CATALOGO`: um INNER faria um produto
# sem colecao cadastrada SUMIR do total, e um total que esconde linha e pior que um
# total com uma categoria vazia.
#
# Sem sinal de porcentagem nos comentarios DESTE SQL (psycopg2 interpola antes de
# enviar) e so ASCII/Latin-1 (a conexao com o Ciclone e WIN1252).
_SQL_FROM = """
FROM vd_notafiscalsaida n
JOIN vd_notafiscalsaidaproduto prod
      ON  n.pgemp_codigo = prod.pgemp_codigo
      AND n.pgfll_codigo = prod.pgfll_codigo
      AND n.vdnfs_sequencianotafiscal = prod.vdnfs_sequencianotafiscal
LEFT JOIN vd_pedidovenda p
      ON  n.pgemp_codigo = p.pgemp_codigo
      AND n.pgfll_codigo = p.pgfll_codigo
      AND n.vdpdv_codigo = p.vdpdv_codigo
LEFT JOIN eq_produtogenerico gen
      ON  gen.pgemp_codigo = n.pgemp_codigo
      AND gen.eqpdg_codigo = prod.eqpdg_codigo
-- Cadastro por FILIAL, so pelo CUSTO. A chave de `eq_produtoespecifico` e
-- empresa+filial+produto e a nota traz as tres, entao e 1:1 e nao multiplica
-- quantidade nem valor. LEFT porque produto sem cadastro na filial existe: ele
-- entra com custo zero e e contado em `quantidade_sem_custo` (ver `_MEDIDAS`).
LEFT JOIN eq_produtoespecifico pe
      ON  pe.pgemp_codigo = n.pgemp_codigo
      AND pe.pgfll_codigo = n.pgfll_codigo
      AND pe.eqpdg_codigo = prod.eqpdg_codigo
LEFT JOIN eq_colecao         col ON col.eqcol_codigo = gen.eqcol_codigo
LEFT JOIN eq_tipoproduto     tpr ON tpr.eqtpr_codigo = gen.eqtpr_codigo
LEFT JOIN eq_grupoespecifico gru ON gru.eqgru_codigo = gen.eqgru_codigo
LEFT JOIN eq_grupogenerico   grg ON grg.eqgrg_codigo = gru.eqgrg_codigo
LEFT JOIN pg_operacaofiscal  opr ON opr.pgopr_codigo = n.pgopr_codigo
LEFT JOIN pg_naturezaoperacao nat ON nat.pgnat_codigo = prod.pgnat_codigo
LEFT JOIN vd_tipopedidovendaorcamento tp
      ON  tp.vdtpo_codigo = p.vdtpo_codigo
      AND tp.pgemp_codigo = p.pgemp_codigo
      AND tp.pgfll_codigo = p.pgfll_codigo
-- A CONTRAPARTE da saida, pela MESMA view que a entrada usa para a dela. E o que
-- torna os dois lados um so eixo na tela: `pgcln_codigo` aqui, `pgfor_codigo` la,
-- os dois resolvidos por `pg_view_relacionaclnforfun`. LEFT por simetria com o
-- lado da entrada; medido em 2026, nenhuma nota de saida esta sem destinatario.
LEFT JOIN pg_view_relacionaclnforfun cln ON cln.pgview_codigo = n.pgcln_codigo
"""

# Dimensoes que descrevem O QUE a saida foi e PARA QUEM ela foi. Vao nos dois
# niveis: e por elas que a tela monta "tipo de saida", e o CFOP e o insumo da
# classificacao de `regras.py`.
#
# "CONTRAPARTE" AQUI NAO E SO CLIENTE — e o espelho exato da armadilha da entrada.
# Em VENDA e BONIFICACAO o destinatario e o cliente (512 e 375 distintos em 2026);
# em REMESSA, DEMONSTRACAO e ACERTO DE ESTOQUE ele e o REPRESENTANTE recebendo a
# mala (10, 1 e 1). Quem separa os casos e a CLASSIFICACAO, nunca o nome — por isso
# as duas viajam juntas e o r-otulo na tela e "Destino", nao "Cliente".
#
# `contraparte_representante` sai do CADASTRO (`pg_vendedor`), e NAO da classificacao.
# A tentacao e derivar o papel do CFOP — "remessa vai para representante, venda vai
# para cliente" — e isso esta ERRADO. Medido em 2026-09-09, empresas 1 e 2, ano
# corrente: VENDA tem 125 un endereçadas a 6 representantes e BONIFICACAO tem 980 un a
# outros 6. Um mapa por classificacao rotularia 1.105 unidades com o papel errado.
# (Nao por acaso, "venda endereçada a representante" e o sinal S2 da auditoria em
# `regras.py`.) O campo e funcionalmente dependente do codigo da contraparte, entao
# entra no GROUP BY sem criar uma linha sequer.
#
# CUSTO DE TRAZE-LA: medido em 2026-09-09, o agregado do ano vai de 1.500 para 6.667
# linhas (12 meses: 2.050 -> 9.959). Cabe no teto de 20 mil do gateway, mas ocupa
# metade dele — uma janela maior que 12 meses com as duas empresas precisa ser
# medida antes de ser oferecida na tela.
_DIMENSOES_SAIDA = """
    n.pgcln_codigo                        AS contraparte_cod,
    EXISTS (SELECT 1 FROM pg_vendedor pv WHERE pv.pgven_codigo = n.pgcln_codigo)
                                          AS contraparte_representante,
    COALESCE(NULLIF(TRIM(cln.pgview_nome), ''), '')    AS contraparte,
    COALESCE(NULLIF(TRIM(cln.pgview_estado), ''), '')  AS uf,
    p.vdtpo_codigo                        AS tipo_pedido_cod,
    tp.vdtpo_descricao                    AS tipo_pedido_desc,
    n.pgopr_codigo                        AS operacao_cod,
    opr.pgopr_descricao                   AS operacao_desc,
    prod.pgnat_codigo                     AS cfop,
    nat.pgnat_descricao                   AS cfop_desc
"""

# Codigo auxiliar da grade, so no nivel de produto: e um subselect correlacionado e
# nao vale pagar por ele quando a resposta e por categoria. Mesma derivacao do
# `SQL_PEDIDOS` — cai para "produto cor" quando o Ciclone nao registrou a referencia.
#
# O TRIM externo e por causa da ENTRADA: la ha item sem cor (os codigos genericos de
# faturamento, tipo 'ESTOJO PW'), e `CONCAT` trata NULL como vazio — sem o TRIM a
# chave sairia com um espaco no fim e o mesmo produto viraria dois grupos.
_SQL_CODIGO_AUXILIAR = """
    TRIM(COALESCE(
        (SELECT est.eqpee_referenciaauxiliargrade
         FROM eq_produtoespecificoestoque est
         WHERE est.eqpdg_codigo = prod.eqpdg_codigo
           AND est.eqpee_cor    = prod.eqcor_codigo
           AND est.pgemp_codigo = n.pgemp_codigo
         LIMIT 1),
        CONCAT(prod.eqpdg_codigo, ' ', prod.eqcor_codigo)
    ))
"""

# As medidas, sempre juntas e sempre separadas.
#
# `linhas` viaja junto de proposito: e o unico jeito de a tela dizer "este numero
# saiu de 3 notas" sem uma segunda consulta, e e o que denuncia um agregado inflado
# por join errado.
#
# ## `custo` e o CMV, e ele NAO e o custo da epoca
#
# O Ciclone nao guarda custo na linha da nota. O unico custo que existe e o do
# CADASTRO DE HOJE (`eqpde_valorcusto*`), entao o custo da mercadoria vendida sai de
# `quantidade vendida x custo de hoje`. Se um produto foi reprecificado, a margem de
# um mes antigo se move junto — a tela precisa DIZER isso, e nao so este comentario.
#
# `quantidade_sem_custo` existe por causa da direcao do erro. Produto sem cadastro na
# filial entra com custo zero, e custo faltando nao derruba a margem: ela INFLA. Sem
# esta coluna a tela informaria 80% de margem com ar de certeza absoluta quando o que
# houve foi um cadastro faltando. Com ela, o cliente sabe dizer sobre quantas unidades
# a conta realmente se apoia.
_MEDIDAS = f"""
    SUM(COALESCE(prod.vdnfp_quantidade, 0))        AS quantidade,
    SUM(COALESCE(prod.vdnfp_valorliquidoreal, 0))  AS valor,
    SUM(COALESCE(prod.vdnfp_quantidade, 0) * {_CUSTO_UNITARIO}) AS custo,
    SUM(CASE WHEN {_CUSTO_UNITARIO} = 0
             THEN COALESCE(prod.vdnfp_quantidade, 0) ELSE 0 END) AS quantidade_sem_custo,
    COUNT(*)                                       AS linhas
"""


def _where(
    filtros: dict[str, Any],
    col_data: str,
    incluir_canceladas: bool,
) -> tuple[list[str], dict[str, Any]]:
    """Monta o WHERE e os parametros. Tudo por `= ANY(array)`, nunca por concatenacao."""
    condicoes = [
        "n.pgemp_codigo = ANY(%(empresas)s)",
        f"{col_data} BETWEEN %(data_inicio)s AND %(data_fim)s",
    ]
    params = {
        "empresas": list(filtros["empresas"]),
        "data_inicio": str(filtros["data_inicio"]),
        "data_fim": str(filtros["data_fim"]),
    }

    # Nota cancelada fica FORA por padrao. Ela ja foi anulada: mante-la infla
    # quantidade e valor com documento que nao existe mais, e o total do Panorama
    # e justamente o numero que o gestor confere contra o ERP. Mesmo padrao do
    # refino da Consulta ao ERP, que nasce com "ocultar canceladas" ligado.
    if not incluir_canceladas:
        condicoes.append("COALESCE(n.vdnfs_situacao, '') <> 'C'")

    # Recorte por categoria. A chave e PLURAL (`marcas`, `tipos`...) porque carrega
    # uma lista; o singular do dicionario `CATEGORIAS` nomeia a COLUNA.
    for nome, coluna in CATEGORIAS.items():
        chave = f"{nome}s"
        valores = filtros.get(chave)
        if valores:
            condicoes.append(f"{_categoria(coluna)} = ANY(%({chave})s)")
            params[chave] = [str(v) for v in valores]

    for chave, coluna in (
        ("tipos_pedido", "p.vdtpo_codigo"),
        ("operacoes", "n.pgopr_codigo"),
        ("contrapartes", "n.pgcln_codigo"),
    ):
        valores = filtros.get(chave)
        if valores:
            condicoes.append(f"{coluna} = ANY(%({chave})s)")
            params[chave] = [int(v) for v in valores]

    # CFOP compara como TEXTO. O tipo de `pgnat_codigo` nao e o mesmo em todo lugar
    # do Ciclone (o proprio relatorio de entrada o concatena com `||`), e um
    # `= ANY(integer[])` contra coluna textual estoura o operador em vez de nao casar
    # — falha barulhenta numa consulta que so deveria filtrar. O cliente devolve o
    # valor que ESTE modulo emitiu, entao os dois lados falam a mesma string.
    if filtros.get("cfops"):
        condicoes.append("CAST(prod.pgnat_codigo AS TEXT) = ANY(%(cfops)s)")
        params["cfops"] = [str(c).strip() for c in filtros["cfops"]]

    return condicoes, params


def _consultar(sql: str, params: dict[str, Any]) -> pd.DataFrame:
    conn = db.conectar()
    try:
        return pd.read_sql_query(sql, conn, params=params)
    finally:
        conn.close()


def _classificar(df: pd.DataFrame) -> pd.DataFrame:
    """Acrescenta as classificacoes de `regras.py` ao AGREGADO.

    Aplicar depois do GROUP BY e equivalente a aplicar linha a linha porque as duas
    funcoes sao puras: `classificar_operacao` so olha o CFOP e `classificar_pedido`
    so olha o tipo de pedido — ambos fazem parte da chave do agrupamento, entao toda
    linha somada num grupo teria recebido o mesmo rotulo.
    """
    if df.empty:
        df["classif_operacao"] = pd.Series(dtype="object")
        df["classif_pedido"] = pd.Series(dtype="object")
        return df

    df = df.copy()
    df["classif_operacao"] = df["cfop"].apply(regras.classificar_operacao)
    df["classif_pedido"] = df["tipo_pedido_cod"].apply(regras.classificar_pedido)
    for col in ("quantidade", "valor", "custo", "quantidade_sem_custo"):
        df[col] = pd.to_numeric(df[col], errors="coerce").fillna(0)
    return df


def saidas_por_categoria(
    data_inicio,
    data_fim,
    empresas=None,
    base_data="movimento",
    incluir_canceladas=False,
    **recortes,
) -> pd.DataFrame:
    """Uma linha por mes x empresa x categoria x tipo de saida.

    E o grao de ENTRADA do modulo: a tela recebe isto uma vez e faz todo o
    drill-down, o filtro e a serie temporal no cliente, sem voltar ao ERP. O mes
    entra na chave porque "quanto saiu em cada mes" e pergunta de primeira ordem e
    calcula-la depois exigiria trazer a data crua de volta.

    Nenhum tipo de produto e excluido aqui, e isso e deliberado: o `TIPO` e uma das
    dimensoes devolvidas, entao acessorio e expositor aparecem com nome proprio e o
    gestor decide se olha. A allowlist de oculos do `/produtos` existe para o
    CATALOGO do app, onde um cadastro novo entrando sozinho seria um problema; aqui
    esconder linha faria o total nao fechar com o ERP, que e pior.
    """
    if empresas is None:
        empresas = db.EMPRESAS_PADRAO
    col_data = db.COLUNAS_DATA.get(base_data, db.COLUNAS_DATA["movimento"])

    filtros = {"empresas": empresas, "data_inicio": data_inicio, "data_fim": data_fim}
    filtros.update(recortes)
    condicoes, params = _where(filtros, col_data, incluir_canceladas)

    categorias = ",\n".join(
        f"    {_categoria(coluna)} AS {nome}" for nome, coluna in CATEGORIAS.items()
    )
    # `date_trunc` sobre a MESMA coluna que delimita o periodo: com `base_data`
    # em 'emissao', o mes precisa ser o da emissao, senao a serie temporal usaria
    # uma data e o filtro outra, e as barras nao somariam o total da tela.
    sql = f"""
SELECT
    date_trunc('month', {col_data})::date AS mes,
    n.pgemp_codigo                        AS empresa,
{categorias},
    {_DIMENSOES_SAIDA.strip()},
{_MEDIDAS.strip()}
{_SQL_FROM.strip()}
WHERE {" AND ".join(condicoes)}
GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16
ORDER BY mes, marca, tipo_pedido_cod
"""
    return _classificar(_consultar(sql, params))


def saidas_por_produto(
    data_inicio,
    data_fim,
    empresas=None,
    base_data="movimento",
    incluir_canceladas=False,
    **recortes,
) -> pd.DataFrame:
    """A folha do drill-down: uma linha por produto x empresa x tipo de saida.

    Chamada so quando o gestor abre uma categoria, e com o recorte dela nos
    parametros. Sem o mes na chave — no fim do caminho a pergunta e "quais
    produtos", nao "em que mes".

    A EMPRESA precisa estar na chave, e nao e escolha estetica: o subselect que
    deriva o codigo auxiliar se correlaciona por `n.pgemp_codigo`, entao sem a
    empresa agrupada o Postgres recusa a consulta inteira ("must appear in the
    GROUP BY clause"). Deixa-la de fora exigiria descorrelacionar o subselect, o
    que faria o codigo auxiliar de uma empresa vazar para a outra. Somar as duas
    empresas, quando for o caso, e trabalho do cliente.
    """
    if empresas is None:
        empresas = db.EMPRESAS_PADRAO
    col_data = db.COLUNAS_DATA.get(base_data, db.COLUNAS_DATA["movimento"])

    filtros = {"empresas": empresas, "data_inicio": data_inicio, "data_fim": data_fim}
    filtros.update(recortes)
    condicoes, params = _where(filtros, col_data, incluir_canceladas)

    categorias = ",\n".join(
        f"    {_categoria(coluna)} AS {nome}" for nome, coluna in CATEGORIAS.items()
    )
    # `nome_produto` sai por MIN de proposito: e o nome COMO FOI ESCRITO NA NOTA, e a
    # mesma grade pode ter sido faturada com grafias diferentes ao longo do periodo.
    # Agrupar por ele quebraria o produto em varias linhas por causa de um espaco.
    sql = f"""
SELECT
    {_SQL_CODIGO_AUXILIAR.strip()} AS codigo_auxiliar,
    n.pgemp_codigo                        AS empresa,
    prod.eqpdg_codigo                     AS codigo_produto,
    prod.eqcor_codigo                     AS cor,
    MIN(prod.vdnfp_nomeproduto)           AS nome_produto,
{categorias},
    {_DIMENSOES_SAIDA.strip()},
{_MEDIDAS.strip()}
{_SQL_FROM.strip()}
WHERE {" AND ".join(condicoes)}
GROUP BY 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19
ORDER BY quantidade DESC
"""
    return _classificar(_consultar(sql, params))


# ===========================================================================
# ENTRADAS — o que a Focco Brasil recebeu
# ===========================================================================
#
# Fonte: `eq_notafiscalentrada` + `eq_notafiscalentradaproduto`, as tabelas do
# relatorio 6001 do proprio Ciclone ("Documento Fiscal de Entrada c/ Produto").
# Nada disso e alcancado pelo `/pedidos`, que so le nota de SAIDA.

# Naturezas de entrada, pelos 3 ultimos digitos do CFOP.
#
# POR QUE ISTO NAO USA `regras.classificar_operacao`: aquele mapa e de CFOP de
# SAIDA (5xxx/6xxx) e daria a resposta ERRADA aqui com cara de certa. O sufixo 102
# la significa VENDA; numa nota de entrada, 2102 e COMPRA. O 904 la e REMESSA;
# aqui e o RETORNO da remessa — mercadoria voltando, sinal oposto. Reaproveitar
# aquele dicionario rotularia compra como venda em silencio.
#
# Os rotulos sao os do proprio Ciclone, so encurtados: o que se colapsa e a
# distincao dentro/fora do estado (1904 e 2904 sao a mesma coisa em UFs
# diferentes), que nao e pergunta gerencial. O CFOP completo e a descricao original
# viajam junto para quem quiser conferir.
CFOP_NATUREZA_ENTRADA = {
    "102": "COMPRA",
    "101": "COMPRA",
    "401": "COMPRA",
    "403": "COMPRA",
    "409": "COMPRA",
    "415": "COMPRA",
    "551": "COMPRA ATIVO IMOBILIZADO",
    "556": "COMPRA USO E CONSUMO",
    "904": "RETORNO DE REMESSA",
    "902": "RETORNO DE REMESSA",
    "903": "RETORNO DE REMESSA",
    "202": "DEVOLUCAO DE VENDA",
    "201": "DEVOLUCAO DE VENDA",
    "410": "DEVOLUCAO DE VENDA",
    "411": "DEVOLUCAO DE VENDA",
    "912": "DEMONSTRACAO",
    "913": "RETORNO DE DEMONSTRACAO",
    "917": "CONSIGNACAO",
    "910": "BONIFICACAO/BRINDE",
    "911": "AMOSTRA GRATIS",
    "949": "ACERTO DE ESTOQUE",
}


def classificar_entrada(cfop) -> str:
    """Natureza da entrada a partir do CFOP. Desconhecido ganha rotulo proprio."""
    if cfop is None or (isinstance(cfop, float) and pd.isna(cfop)):
        return "SEM CFOP"
    s = str(int(cfop)) if not isinstance(cfop, str) else cfop.strip()
    natureza = s[-3:] if len(s) >= 3 else s
    return CFOP_NATUREZA_ENTRADA.get(natureza, f"OUTRA ENTRADA ({s})")


# Colunas que delimitam o periodo. Proprias, e nao as de `db.COLUNAS_DATA`: aquelas
# apontam para a nota de saida e para a emissao do PEDIDO, que nao existem aqui.
COLUNAS_DATA_ENTRADA = {
    "movimento": "n.eqnfe_datamovimento",
    "emissao": "n.eqnfe_dataemissao",
}

# A nota de entrada e VERSIONADA POR CANCELAMENTO: o Ciclone guarda as versoes
# anteriores na mesma tabela, e sem ficar so com a ultima a mesma nota aparece
# varias vezes e TODO total infla. Esta clausula e do proprio relatorio 6001 — nao e
# invencao nossa, e nao e opcional.
_SQL_ULTIMA_VERSAO = """
    n.eqnfe_sequenciacancelamento = (
        SELECT MAX(t2.eqnfe_sequenciacancelamento)
        FROM eq_notafiscalentrada t2
        WHERE t2.pgemp_codigo           = n.pgemp_codigo
          AND t2.pgfll_codigo           = n.pgfll_codigo
          AND t2.pgopr_codigo           = n.pgopr_codigo
          AND t2.pgfor_codigo           = n.pgfor_codigo
          AND t2.eqnfe_numeronotafiscal = n.eqnfe_numeronotafiscal
          AND t2.eqnfe_serienotafiscal  = n.eqnfe_serienotafiscal)
"""

_SQL_FROM_ENTRADA = """
FROM eq_notafiscalentrada n
JOIN eq_notafiscalentradaproduto prod
      ON  n.pgemp_codigo = prod.pgemp_codigo
      AND n.pgfll_codigo = prod.pgfll_codigo
      AND n.eqnfe_sequencianotafiscal = prod.eqnfe_sequencianotafiscal
LEFT JOIN eq_produtogenerico gen
      ON  gen.pgemp_codigo = n.pgemp_codigo
      AND gen.eqpdg_codigo = prod.eqpdg_codigo
LEFT JOIN eq_colecao         col ON col.eqcol_codigo = gen.eqcol_codigo
LEFT JOIN eq_tipoproduto     tpr ON tpr.eqtpr_codigo = gen.eqtpr_codigo
LEFT JOIN eq_grupoespecifico gru ON gru.eqgru_codigo = gen.eqgru_codigo
LEFT JOIN eq_grupogenerico   grg ON grg.eqgrg_codigo = gru.eqgrg_codigo
LEFT JOIN pg_operacaofiscal  opr ON opr.pgopr_codigo = n.pgopr_codigo
LEFT JOIN pg_naturezaoperacao nat ON nat.pgnat_codigo = prod.pgnat_codigo
LEFT JOIN pg_view_relacionaclnforfun forn ON forn.pgview_codigo = n.pgfor_codigo
"""

# Quem mandou, e sob que natureza. A CONTRAPARTE da entrada — mesmo nome e mesma
# view que a da saida (`_DIMENSOES_SAIDA`), porque e o mesmo conceito visto do outro
# lado: de quem veio / para quem foi.
#
# "CONTRAPARTE" AQUI NAO E SO FORNECEDOR. Em RETORNO DE REMESSA o remetente e o
# proprio REPRESENTANTE devolvendo o que sobrou da mala — medido em 2026: dos 13
# remetentes do ano, cinco sao vendedores. Quem separa os dois casos e a
# CLASSIFICACAO, nunca o nome; por isso as duas viajam juntas e a tela abre por
# classificacao antes da contraparte.
_DIMENSOES_ENTRADA = """
    n.pgfor_codigo                        AS contraparte_cod,
    EXISTS (SELECT 1 FROM pg_vendedor pv WHERE pv.pgven_codigo = n.pgfor_codigo)
                                          AS contraparte_representante,
    COALESCE(NULLIF(TRIM(forn.pgview_nome), ''), '')   AS contraparte,
    COALESCE(NULLIF(TRIM(forn.pgview_estado), ''), '') AS uf,
    n.pgopr_codigo                        AS operacao_cod,
    opr.pgopr_descricao                   AS operacao_desc,
    prod.pgnat_codigo                     AS cfop,
    nat.pgnat_descricao                   AS cfop_desc
"""

_MEDIDAS_ENTRADA = """
    SUM(COALESCE(prod.eqnfp_quantidade, 0))        AS quantidade,
    SUM(COALESCE(prod.eqnfp_valorliquidoreal, 0))  AS valor,
    COUNT(*)                                       AS linhas
"""


def _where_entrada(
    filtros: dict[str, Any],
    col_data: str,
    incluir_canceladas: bool,
    incluir_sem_movimento: bool,
) -> tuple[list[str], dict[str, Any]]:
    condicoes = [
        "n.pgemp_codigo = ANY(%(empresas)s)",
        f"{col_data} BETWEEN %(data_inicio)s AND %(data_fim)s",
        _SQL_ULTIMA_VERSAO.strip(),
    ]
    params: dict[str, Any] = {
        "empresas": list(filtros["empresas"]),
        "data_inicio": str(filtros["data_inicio"]),
        "data_fim": str(filtros["data_fim"]),
    }

    if not incluir_canceladas:
        condicoes.append("COALESCE(n.eqnfe_situacao, '') <> 'C'")

    # ESTE FILTRO E O QUE IMPEDE A COMPRA DE CONTAR EM DOBRO, e por isso vem ligado.
    # Toda compra entra como DUAS notas de mesmo numero. Quem as separa e a OPERACAO
    # FISCAL, com correspondencia 1:1 com `movimentaestoque` — medido em 2026-09-09,
    # empresas 1 e 2, ano corrente:
    #   21021 "COMPRA P/ COMERCIALIZACAO F. E"       -> 100% 'N', 11 produtos
    #         GENERICOS de faturamento ('ARM DE OCULOS ACET', 'ARM DE OCULOS MET'),
    #         66.518 un;
    #   21022 "COMPRA P/ COMERCIALIZACAO BLOCO F. E" -> 100% 'S', 139 SKUs reais,
    #         65.902 un — e esta que entra no estoque.
    # As quantidades sao quase iguais, entao somar ambas DOBRA as unidades e mistura
    # duas bases de valor.
    #
    # ATENCAO: NAO e a SERIE que separa as duas, ao contrario do que esta nota dizia
    # ate 2026-09-09. As series se sobrepoem — a 21021 aparece nas series 0, 000 e 1;
    # a 21022 nas series 0, 1, 2 e 3. Filtrar por serie contaria errado.
    #
    # O CFOP tambem NAO separa: as duas sao 2102, entao `classificar_entrada` rotula
    # ambas como COMPRA. E por isso que o corte tem de ser este filtro, e nao a
    # classificacao.
    #
    # O teste e CONTRA 'N', e nao a favor de 'S', porque o campo nao e um sim/nao: o
    # retorno de remessa usa 'E' e 'A', e a demonstracao usa 'D'. Exigir 'S' apagaria
    # o retorno inteiro — que e justamente a mercadoria voltando da mala.
    if not incluir_sem_movimento:
        condicoes.append("COALESCE(prod.eqnfp_movimentaestoque, '') <> 'N'")

    for nome, coluna in CATEGORIAS.items():
        chave = f"{nome}s"
        valores = filtros.get(chave)
        if valores:
            condicoes.append(f"{_categoria(coluna)} = ANY(%({chave})s)")
            params[chave] = [str(v) for v in valores]

    for chave, coluna in (
        ("contrapartes", "n.pgfor_codigo"),
        ("operacoes", "n.pgopr_codigo"),
    ):
        valores = filtros.get(chave)
        if valores:
            condicoes.append(f"{coluna} = ANY(%({chave})s)")
            params[chave] = [int(v) for v in valores]

    if filtros.get("cfops"):
        condicoes.append("CAST(prod.pgnat_codigo AS TEXT) = ANY(%(cfops)s)")
        params["cfops"] = [str(c).strip() for c in filtros["cfops"]]

    return condicoes, params


def _classificar_entrada(df: pd.DataFrame) -> pd.DataFrame:
    """Mesma equivalencia do `_classificar`: `classificar_entrada` e pura e o CFOP
    esta na chave do agrupamento, entao aplica-la ao agregado da o mesmo resultado."""
    if df.empty:
        df["classif_entrada"] = pd.Series(dtype="object")
        return df
    df = df.copy()
    df["classif_entrada"] = df["cfop"].apply(classificar_entrada)
    for col in ("quantidade", "valor"):
        df[col] = pd.to_numeric(df[col], errors="coerce").fillna(0)
    return df


def entradas_por_categoria(
    data_inicio,
    data_fim,
    empresas=None,
    base_data="movimento",
    incluir_canceladas=False,
    incluir_sem_movimento=False,
    **recortes,
) -> pd.DataFrame:
    """Uma linha por mes x empresa x categoria x contraparte x natureza da entrada.

    O espelho do `saidas_por_categoria`, e de proposito com a mesma forma: as duas
    lentes do Panorama compartilham medida, categoria e drill-down, e so mudam de
    eixo proprio (tipo de saida la, tipo de entrada aqui).

    Fornecedor cabe na chave porque sao poucos — 13 em oito meses de 2026. Se um dia
    passarem de algumas centenas, ele sai daqui e vira nivel pedido sob demanda,
    como o produto.
    """
    if empresas is None:
        empresas = db.EMPRESAS_PADRAO
    col_data = COLUNAS_DATA_ENTRADA.get(base_data, COLUNAS_DATA_ENTRADA["movimento"])

    filtros = {"empresas": empresas, "data_inicio": data_inicio, "data_fim": data_fim}
    filtros.update(recortes)
    condicoes, params = _where_entrada(
        filtros, col_data, incluir_canceladas, incluir_sem_movimento
    )

    categorias = ",\n".join(
        f"    {_categoria(coluna)} AS {nome}" for nome, coluna in CATEGORIAS.items()
    )
    sql = f"""
SELECT
    date_trunc('month', {col_data})::date AS mes,
    n.pgemp_codigo                        AS empresa,
{categorias},
    {_DIMENSOES_ENTRADA.strip()},
    {_MEDIDAS_ENTRADA.strip()}
{_SQL_FROM_ENTRADA.strip()}
WHERE {" AND ".join(condicoes)}
GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14
ORDER BY mes, contraparte
"""
    return _classificar_entrada(_consultar(sql, params))


def entradas_por_produto(
    data_inicio,
    data_fim,
    empresas=None,
    base_data="movimento",
    incluir_canceladas=False,
    incluir_sem_movimento=False,
    **recortes,
) -> pd.DataFrame:
    """A folha da lente de entradas: produto x empresa x contraparte x natureza.

    `nome_produto` sai por MIN pelo mesmo motivo da saida: e o nome COMO FOI ESCRITO
    NA NOTA, e agrupar por ele partiria o produto por causa de uma grafia.
    """
    if empresas is None:
        empresas = db.EMPRESAS_PADRAO
    col_data = COLUNAS_DATA_ENTRADA.get(base_data, COLUNAS_DATA_ENTRADA["movimento"])

    filtros = {"empresas": empresas, "data_inicio": data_inicio, "data_fim": data_fim}
    filtros.update(recortes)
    condicoes, params = _where_entrada(
        filtros, col_data, incluir_canceladas, incluir_sem_movimento
    )

    categorias = ",\n".join(
        f"    {_categoria(coluna)} AS {nome}" for nome, coluna in CATEGORIAS.items()
    )
    sql = f"""
SELECT
    {_SQL_CODIGO_AUXILIAR.strip()} AS codigo_auxiliar,
    n.pgemp_codigo                        AS empresa,
    prod.eqpdg_codigo                     AS codigo_produto,
    COALESCE(prod.eqcor_codigo, '')       AS cor,
    MIN(prod.eqnfp_nomeproduto)           AS nome_produto,
{categorias},
    {_DIMENSOES_ENTRADA.strip()},
    {_MEDIDAS_ENTRADA.strip()}
{_SQL_FROM_ENTRADA.strip()}
WHERE {" AND ".join(condicoes)}
GROUP BY 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17
ORDER BY quantidade DESC
"""
    return _classificar_entrada(_consultar(sql, params))


def notas_de_retorno(data_inicio, data_fim, vendedores=None, empresas=None,
                     base_data="movimento") -> pd.DataFrame:
    """Linhas das notas de retorno de remessa, com os nomes de coluna do `/pedidos`.

    O retorno e nota de ENTRADA: nunca esteve em `consultar_pedidos`, que so le as de
    saida. Mora aqui, e nao em `db.py`, para herdar o corte de versao cancelada e de
    nota sem movimento. `vendedores` vazio = todos os representantes.

    A cancelada entra e vem marcada, como as de saida: a tela tem filtro proprio.
    """
    col_data = COLUNAS_DATA_ENTRADA.get(base_data, COLUNAS_DATA_ENTRADA["movimento"])
    naturezas = [k for k, v in CFOP_NATUREZA_ENTRADA.items() if v == "RETORNO DE REMESSA"]
    condicoes, params = _where_entrada(
        {"empresas": empresas or db.EMPRESAS_PADRAO, "data_inicio": data_inicio,
         "data_fim": data_fim, "contrapartes": vendedores},
        col_data, incluir_canceladas=True, incluir_sem_movimento=False)
    condicoes.append("RIGHT(CAST(prod.pgnat_codigo AS TEXT), 3) = ANY(%(naturezas)s)")
    # Retorno de conserto e de outros terceiros usa CFOP da mesma familia.
    condicoes.append("EXISTS (SELECT 1 FROM pg_vendedor pv WHERE pv.pgven_codigo = n.pgfor_codigo)")
    params["naturezas"] = naturezas
    df = _consultar(f"""
SELECT
    n.pgemp_codigo                        AS empresa,
    n.eqnfe_numeronotafiscal              AS numero_nota,
    n.eqnfe_serienotafiscal               AS serie_nota,
    n.eqnfe_datamovimento                 AS nota_movimento,
    n.eqnfe_situacao                      AS nota_situacao_cod,
    COALESCE(TRIM(forn.pgview_nome), '')  AS cliente_nome,
    COALESCE(TRIM(forn.pgview_nome), '')  AS vendedor_nome,
    COALESCE(TRIM(forn.pgview_estado), '') AS cliente_estado,
    n.pgopr_codigo                        AS operacao_cod,
    opr.pgopr_descricao                   AS operacao_desc,
    prod.pgnat_codigo                     AS cfop,
    nat.pgnat_descricao                   AS cfop_desc,
    prod.eqpdg_codigo                     AS produto_cod,
    {_SQL_CODIGO_AUXILIAR.strip()} AS codigo_auxiliar,
    prod.eqnfp_nomeproduto                AS produto_desc,
    {_categoria(CATEGORIAS["marca"])}     AS marca,
    prod.eqcor_codigo                     AS cor_cod,
    prod.eqtam_codigo                     AS tamanho_cod,
    COALESCE(prod.eqnfp_quantidade, 0)    AS quantidade,
    COALESCE(prod.eqnfp_valorliquidoreal, 0) AS valor_liquido
{_SQL_FROM_ENTRADA.strip()}
WHERE {" AND ".join(condicoes)}
ORDER BY nota_movimento, numero_nota
""", params)
    df["classif_operacao"] = "RETORNO DE REMESSA"
    df["situacao_nota"] = df["nota_situacao_cod"].map(regras.SITUACAO_NOTA).fillna("")
    df["papel_vendedor"] = "devolveu (retorno)"
    df["divergencia"] = ""
    return df


# ===========================================================================
# ESTOQUE INTERNO - o saldo da empresa no Ciclone
# ===========================================================================
#
# DOIS NIVEIS, e a diferenca entre eles nao e so de agregacao: e de TABELA.
#
#   nivel="modelo"  -> `eq_produtoespecifico.eqpde_estoque`, por empresa + filial +
#                      produto generico. Coluna real e somavel. E a mesma fonte do
#                      relatorio "Analise de Estoque por Colecao Marca".
#   nivel="produto" -> `eq_produtoespecificoestoque.eqpee_estoque`, que quebra tambem
#                      por COR e traz o codigo auxiliar da grade. E a fonte do
#                      relatorio 006059, "Analise de Estoque por Colecao/Marca x
#                      Produto c/ Grade".
#
# Os niveis nao se chamam "categoria"/"produto" como nas outras lentes DE PROPOSITO:
# aqui o nivel de entrada nao e categoria nenhuma, e um cadastro por modelo. Dar a ele
# o nome errado foi metade do engano descrito abaixo.
#
# ATENCAO - CORRECAO DE 2026-09-02, e vale a leitura antes de mexer:
#
#   Este arquivo AFIRMAVA que o saldo por grade nao existia fora do cliente Ciclone,
#   porque `eqpee_estoque` seria `cast(( 0 /*#_estoque#*/ ) ...)`, um macro. ISSO
#   ESTAVA ERRADO. Aquele `cast` existe, mas so no relatorio "Listagem dos Produtos
#   com Estoque Detalhado", onde e convencao do construtor de relatorios: ele injeta
#   ali o calculo do proprio ERP. A COLUNA e real.
#
#   Medido por consulta direta em 2026-09-02: `eq_produtoespecificoestoque` e tabela,
#   `eqpee_estoque` e numeric, 1.593 grades com saldo na empresa 2 (2.407 na 1), e
#   `SUM(eqpee_estoque)` por modelo bate com `eqpde_estoque` em 748 de 748 modelos,
#   diferenca 0,00. E a mesma tabela de onde o `SQL_CATALOGO` ja le
#   `eqpee_referenciaauxiliargrade`, entao o codigo auxiliar sai junto.
#
#   Consequencia: interno e externo DESCEM AO MESMO GRAO. Acabou o descompasso que
#   obrigava a subir o externo para modelo antes de comparar os dois.
#
# E FOTO, NAO FLUXO. O saldo e o de agora; nao existe periodo, nao existe serie mensal
# e nao faz sentido perguntar "quanto de estoque em marco". Por isso nenhum dos dois
# niveis recebe data.
#
# Cardinalidade (medida em 2026-09-02, empresas 1+2, so com saldo): 1.784 linhas no
# nivel modelo, ~4.000 no nivel produto. As duas cabem numa viagem so - bem longe das
# 16.500 do estoque externo por SKU, que foi o que obrigou aquela lente a paginar por
# nivel.

# Codigo auxiliar da grade. NAO filtra sentinela de cor/tamanho, e isso e deliberado.
#
# O relatorio "Estoque Detalhado" tem um WHERE que casa `eqpde_controlaestoquecor` com
# a sentinela 'COR' (e o mesmo para tamanho). Copiar aquele filtro AQUI quebraria o
# total: a prova de que a soma por grade bate com o saldo do modelo (748 de 748) foi
# feita somando TODAS as linhas, inclusive as de sentinela - que sao justamente os
# acessorios sem cor (ESTOJO PW sozinho tem 22.801 unidades).
_SQL_CODIGO_AUXILIAR_GRADE = """
    TRIM(COALESCE(
        est.eqpee_referenciaauxiliargrade,
        CASE WHEN COALESCE(est.eqpee_cor, '') NOT IN ('', 'COR')
             THEN CONCAT(est.eqpdg_codigo, ' ', est.eqpee_cor)
             ELSE est.eqpdg_codigo END
    ))
"""


def estoque_interno(empresas=None, incluir_zerados=False, nivel="modelo", **recortes):
    """Saldo atual da empresa. `nivel` escolhe entre modelo e codigo auxiliar.

    `incluir_zerados` desligado por padrao: o catalogo tem 3.778 cadastros e so
    1.784 tem saldo diferente de zero. Trazer os zerados dobraria a resposta com
    linhas que nao dizem nada sobre o estoque de hoje.

    SALDO NEGATIVO NAO E FILTRADO, e isso e deliberado: 618 dos 1.784 estao
    negativos: mais saiu do que o cadastro registrava. Esconder faria o total do
    Panorama nao fechar com o do ERP e apagaria justamente a linha que precisa de
    conserto.
    """
    if empresas is None:
        empresas = db.EMPRESAS_PADRAO
    if nivel not in ("modelo", "produto"):
        raise ValueError("nivel deve ser 'modelo' ou 'produto'")

    alvo = "est" if nivel == "produto" else "pe"
    saldo = "est.eqpee_estoque" if nivel == "produto" else "pe.eqpde_estoque"

    condicoes = [f"{alvo}.pgemp_codigo = ANY(%(empresas)s)"]
    params: dict[str, Any] = {"empresas": list(empresas)}

    if not incluir_zerados:
        condicoes.append(f"COALESCE({saldo}, 0) <> 0")

    for nome, coluna in CATEGORIAS.items():
        chave = f"{nome}s"
        valores = recortes.get(chave)
        if valores:
            condicoes.append(f"{_categoria(coluna)} = ANY(%({chave})s)")
            params[chave] = [str(v) for v in valores]

    categorias = ",\n".join(
        f"    {_categoria(coluna)} AS {nome}" for nome, coluna in CATEGORIAS.items()
    )

    # `linhas` aqui conta PRODUTOS, nao linhas de nota - e o que faz a maquina de
    # agregacao do cliente continuar valendo sem um campo so para esta lente.
    if nivel == "produto":
        # `disponivel` e DERIVADO, nao a coluna do cadastro: no grao de grade nao
        # existe `eqpee_estoquedisponivel`. E a mesma conta do relatorio 006059.
        #
        # A situacao vem da GRADE quando existe: no Ciclone o OB1190 pode estar ativo
        # com a cor A02 ja inativada, e e a cor que decide se da para pedir. Mesma
        # regra do `SQL_CATALOGO`.
        sql = f"""
SELECT
    {_SQL_CODIGO_AUXILIAR_GRADE.strip()} AS codigo_auxiliar,
    est.pgemp_codigo                      AS empresa,
    est.pgfll_codigo                      AS filial,
    est.eqpdg_codigo                      AS codigo_produto,
    COALESCE(est.eqpee_cor, '')           AS cor,
    MIN(gen.eqpdg_nome)                   AS nome_produto,
    MIN(COALESCE(est.eqpee_situacao, gen.eqpdg_situacao)) AS situacao,
{categorias},
    SUM(COALESCE(est.eqpee_estoque, 0))                    AS quantidade,
    SUM(COALESCE(est.eqpee_estoque, 0)
        - COALESCE(est.eqpee_estoquesaidapendente, 0))     AS disponivel,
    SUM(COALESCE(est.eqpee_estoquesaidapendente, 0))       AS saida_pendente,
    -- Mercadoria NOSSA em poder de terceiros, na MESMA tabela e no mesmo grao.
    --
    -- Vem junto porque responde a pergunta que o saldo interno sozinho deixa no ar:
    -- "a empresa nao tem esta cor" e verdade sobre o ARMAZEM e engana sobre a
    -- operacao. Medido em 2026-09-02, nos 57 SKUs que um representante tinha e a loja
    -- nao: os 57 tinham saldo em terceiro (2.308 un no total) e 44 estavam com saldo
    -- interno NEGATIVO. Sem esta coluna a tela dizia "nao tem" para item que a casa
    -- tem 71 unidades espalhadas em malas.
    --
    -- NAO substitui o `/estoque-externo`: la a quebra e por terceiro, aqui e o total
    -- da grade. Sao a mesma medida em graos diferentes.
    SUM(COALESCE(est.eqpee_estoqueemterceiro, 0))          AS em_terceiro,
    SUM(COALESCE(est.eqpee_estoque, 0) * {_PRECO_TABELA})  AS valor,
    SUM(COALESCE(est.eqpee_estoque, 0) * {_CUSTO_UNITARIO}) AS custo,
    COUNT(*)                                               AS linhas
FROM eq_produtoespecificoestoque est
JOIN eq_produtogenerico gen
      ON  gen.pgemp_codigo = est.pgemp_codigo
      AND gen.eqpdg_codigo = est.eqpdg_codigo
-- O preco e o custo moram no cadastro por FILIAL, nao na linha de grade. A chave de
-- `eq_produtoespecifico` e empresa+filial+produto e a linha de grade traz as tres,
-- entao e 1:1 e nao multiplica quantidade.
LEFT JOIN eq_produtoespecifico pe
      ON  pe.pgemp_codigo = est.pgemp_codigo
      AND pe.pgfll_codigo = est.pgfll_codigo
      AND pe.eqpdg_codigo = est.eqpdg_codigo
LEFT JOIN eq_colecao         col ON col.eqcol_codigo = gen.eqcol_codigo
LEFT JOIN eq_tipoproduto     tpr ON tpr.eqtpr_codigo = gen.eqtpr_codigo
LEFT JOIN eq_grupoespecifico gru ON gru.eqgru_codigo = gen.eqgru_codigo
LEFT JOIN eq_grupogenerico   grg ON grg.eqgrg_codigo = gru.eqgrg_codigo
WHERE {" AND ".join(condicoes)}
GROUP BY 1, 2, 3, 4, 5, 8, 9, 10, 11
ORDER BY quantidade DESC
"""
    else:
        sql = f"""
SELECT
    pe.pgemp_codigo                       AS empresa,
    pe.pgfll_codigo                       AS filial,
    pe.eqpdg_codigo                       AS codigo_produto,
    MIN(gen.eqpdg_nome)                   AS nome_produto,
    MIN(gen.eqpdg_situacao)               AS situacao,
{categorias},
    SUM(COALESCE(pe.eqpde_estoque, 0))              AS quantidade,
    SUM(COALESCE(pe.eqpde_estoquedisponivel, 0))    AS disponivel,
    SUM(COALESCE(pe.eqpde_estoquesaidapendente, 0)) AS saida_pendente,
    SUM(COALESCE(pe.eqpde_estoque, 0) * {_PRECO_TABELA}) AS valor,
    SUM(COALESCE(pe.eqpde_estoque, 0) * {_CUSTO_UNITARIO}) AS custo,
    COUNT(*)                                        AS linhas
FROM eq_produtoespecifico pe
JOIN eq_produtogenerico gen
      ON  gen.pgemp_codigo = pe.pgemp_codigo
      AND gen.eqpdg_codigo = pe.eqpdg_codigo
LEFT JOIN eq_colecao         col ON col.eqcol_codigo = gen.eqcol_codigo
LEFT JOIN eq_tipoproduto     tpr ON tpr.eqtpr_codigo = gen.eqtpr_codigo
LEFT JOIN eq_grupoespecifico gru ON gru.eqgru_codigo = gen.eqgru_codigo
LEFT JOIN eq_grupogenerico   grg ON grg.eqgrg_codigo = gru.eqgrg_codigo
WHERE {" AND ".join(condicoes)}
GROUP BY 1, 2, 3, 6, 7, 8, 9
ORDER BY quantidade DESC
"""

    df = _consultar(sql, params)
    if df.empty:
        return df
    numericas = ["quantidade", "valor", "custo", "disponivel", "saida_pendente"]
    if "em_terceiro" in df.columns:
        numericas.append("em_terceiro")
    for col in numericas:
        df[col] = pd.to_numeric(df[col], errors="coerce").fillna(0)
    return df


# ===========================================================================
# ESTOQUE EXTERNO — o que esta em poder de TERCEIROS
# ===========================================================================
#
# Fonte: `eq_produtoespecifestoqterceiro.eqpet_estoqueemterceiro`. Coluna real, e o
# grao e MELHOR que o do estoque interno: alem de empresa e filial, ela quebra por
# TERCEIRO e por COR. Medido em 2026-08-24: 21.248 unidades, 33 terceiros, 16.500
# linhas com saldo, 16.453 delas com cor de verdade.
#
# ATENCAO AO VOCABULARIO, porque ha tres estoques e dois deles vivem sendo
# confundidos:
#
#   - INTERNO    = na empresa (`eqpde_estoque`).
#   - EXTERNO    = nosso, mas em poder de terceiros: representantes e oticas. E ESTE
#                  modulo. Continua sendo estoque da casa; so nao esta nela.
#   - INVENTARIO = o que o representante CONTOU e o gerente aprovou (mora no
#                  Supabase, na RPC `estoque_externo`).
#
# Externo e Inventario descrevem A MESMA mercadoria por dois caminhos: o saldo que o
# ERP calcula (remessa menos venda menos retorno) e a contagem fisica. Confronta-los
# e a razao de existir a lente comparativa — e a divergencia entre eles e informacao,
# nao erro de leitura.
#
# `eqpet_estoquedeterceiro` e o inverso (mercadoria de outros em nosso poder) e NAO
# entra aqui: somar os dois misturaria o que e nosso com o que nao e.

_SQL_FROM_TERCEIRO = """
FROM eq_produtoespecifestoqterceiro t
JOIN eq_produtogenerico gen
      ON  gen.pgemp_codigo = t.pgemp_codigo
      AND gen.eqpdg_codigo = t.eqpdg_codigo
-- O preco mora no cadastro por FILIAL, nao na linha de terceiro. O join casa
-- empresa+filial+produto, que e a chave de `eq_produtoespecifico`, entao e 1:1 e nao
-- multiplica as quantidades.
LEFT JOIN eq_produtoespecifico pe
      ON  pe.pgemp_codigo = t.pgemp_codigo
      AND pe.pgfll_codigo = t.pgfll_codigo
      AND pe.eqpdg_codigo = t.eqpdg_codigo
LEFT JOIN eq_colecao         col ON col.eqcol_codigo = gen.eqcol_codigo
LEFT JOIN eq_tipoproduto     tpr ON tpr.eqtpr_codigo = gen.eqtpr_codigo
LEFT JOIN eq_grupoespecifico gru ON gru.eqgru_codigo = gen.eqgru_codigo
LEFT JOIN eq_grupogenerico   grg ON grg.eqgrg_codigo = gru.eqgrg_codigo
LEFT JOIN pg_view_relacionaclnforfun forn ON forn.pgview_codigo = t.pgfor_codigo
"""

# Codigo auxiliar da grade, versao TERCEIRO.
#
# Nao da para reaproveitar `_SQL_CODIGO_AUXILIAR`: la os aliases sao `prod`/`n`, aqui
# e `t`. E o CASE do fallback importa mais aqui — `eqpee_cor` vale a sentinela 'COR'
# nos itens sem cor (estojo, flanela), e o CONCAT cru produzia "ESTOJO PW COR". A
# regra e a mesma do `SQL_CATALOGO`.
_SQL_CODIGO_AUXILIAR_TERCEIRO = """
    TRIM(COALESCE(
        (SELECT est.eqpee_referenciaauxiliargrade
         FROM eq_produtoespecificoestoque est
         WHERE est.eqpdg_codigo = t.eqpdg_codigo
           AND est.eqpee_cor    = t.eqpee_cor
           AND est.pgemp_codigo = t.pgemp_codigo
         LIMIT 1),
        CASE WHEN COALESCE(t.eqpee_cor, '') NOT IN ('', 'COR')
             THEN CONCAT(t.eqpdg_codigo, ' ', t.eqpee_cor)
             ELSE t.eqpdg_codigo END
    ))
"""

_DIMENSOES_TERCEIRO = """
    t.pgfor_codigo                        AS terceiro_cod,
    COALESCE(NULLIF(TRIM(forn.pgview_nome), ''), '')   AS terceiro,
    COALESCE(NULLIF(TRIM(forn.pgview_estado), ''), '') AS uf
"""

# Mesmas medidas do estoque interno, e por isso `custo` esta aqui: os dois lados do
# estoque precisam ser somaveis a custo, senao "quanto tenho parado" so responderia
# pela metade que esta na empresa.
_MEDIDAS_TERCEIRO = f"""
    SUM(COALESCE(t.eqpet_estoqueemterceiro, 0)) AS quantidade,
    SUM(COALESCE(t.eqpet_estoqueemterceiro, 0) * {_PRECO_TABELA}) AS valor,
    SUM(COALESCE(t.eqpet_estoqueemterceiro, 0) * {_CUSTO_UNITARIO}) AS custo,
    COUNT(*)                                    AS linhas
"""


def estoque_terceiros(empresas=None, nivel="categoria", **recortes) -> pd.DataFrame:
    """Saldo em poder de terceiros, por terceiro.

    Dois niveis como nas lentes de fluxo, e pelo mesmo motivo: terceiro x SKU sao
    16.500 linhas, grande demais para uma resposta de entrada. `categoria` agrupa por
    terceiro x categoria; `produto` desce ao codigo auxiliar dentro do recorte.

    Saldo NEGATIVO nao e filtrado — ele existe (medido: seis terceiros com saldo
    negativo) e significa que saiu mais do que o ERP registrou como enviado. E
    exatamente o tipo de linha que o gestor precisa ver.
    """
    if empresas is None:
        empresas = db.EMPRESAS_PADRAO

    condicoes = [
        "t.pgemp_codigo = ANY(%(empresas)s)",
        "COALESCE(t.eqpet_estoqueemterceiro, 0) <> 0",
    ]
    params: dict[str, Any] = {"empresas": list(empresas)}

    for nome, coluna in CATEGORIAS.items():
        chave = f"{nome}s"
        valores = recortes.get(chave)
        if valores:
            condicoes.append(f"{_categoria(coluna)} = ANY(%({chave})s)")
            params[chave] = [str(v) for v in valores]

    if recortes.get("terceiros"):
        condicoes.append("t.pgfor_codigo = ANY(%(terceiros)s)")
        params["terceiros"] = [int(v) for v in recortes["terceiros"]]

    categorias = ",\n".join(
        f"    {_categoria(coluna)} AS {nome}" for nome, coluna in CATEGORIAS.items()
    )

    if nivel == "produto":
        sql = f"""
SELECT
    {_SQL_CODIGO_AUXILIAR_TERCEIRO.strip()} AS codigo_auxiliar,
    t.pgemp_codigo                        AS empresa,
    t.eqpdg_codigo                        AS codigo_produto,
    COALESCE(t.eqpee_cor, '')             AS cor,
    MIN(gen.eqpdg_nome)                   AS nome_produto,
{categorias},
    {_DIMENSOES_TERCEIRO.strip()},
    {_MEDIDAS_TERCEIRO.strip()}
{_SQL_FROM_TERCEIRO.strip()}
WHERE {" AND ".join(condicoes)}
GROUP BY 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12
ORDER BY quantidade DESC
"""
    else:
        sql = f"""
SELECT
    t.pgemp_codigo                        AS empresa,
{categorias},
    {_DIMENSOES_TERCEIRO.strip()},
    {_MEDIDAS_TERCEIRO.strip()}
{_SQL_FROM_TERCEIRO.strip()}
WHERE {" AND ".join(condicoes)}
GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
ORDER BY quantidade DESC
"""

    df = _consultar(sql, params)
    if df.empty:
        return df
    for col in ("quantidade", "valor", "custo"):
        df[col] = pd.to_numeric(df[col], errors="coerce").fillna(0)
    return df
