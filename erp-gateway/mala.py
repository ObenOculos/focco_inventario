"""
A conta da mala de UM representante: remessa e venda por produto, para a conferência.

Cópia de `movimentos.movimentos_por_produto` (ferramenta Python) com o vínculo do
representante corrigido em 15/12/2026, um campo por lado da conta:

  - REMESSA: o representante é o DESTINATÁRIO da nota.
  - VENDA:   o representante é o VENDEDOR DA NOTA (decisão do Erick): é quem estava com a
    peça e vendeu. O "responsável pelo cliente" é a carteira do cadastro, desatualizada.

O vínculo da ferramenta casa o vendedor por três campos (vendedor da nota, destinatário,
responsável pelo cliente). Para venda faz sentido; para remessa, o terceiro puxa remessas
feitas a OUTROS representantes cujo cadastro de cliente aponta este como responsável.
Medido: as notas 566/905/906/1031 de 2022 (Paulo Jorge e Núbia, ~6 mil unidades) caíam na
mala do Danilson, que só recebeu a primeira remessa em 18/06/2026. Em 2026 o vínculo largo
somava +290 un ao Daniel e +44 ao Mister Cláudio.

Na venda era pior: 302 de 545 notas de 2026 (2.463 un) tinham vendedor diferente do
responsável e contavam nas DUAS malas. O Daniel recebia +1.058 un de venda de outros
(Mister Cláudio vendeu 394 un a clientes da carteira dele); o Amarildo, que vendeu 14,
perdia 744 da mala. Na conferência isso aparecia como sobra falsa.

A ferramenta Python recebeu a MESMA regra no mesmo dia, em `movimentos._agregar` (as duas
cópias: Apenas_Para_Consulta e Projetos_Dev/.../consulta_pedidos). Este arquivo continua
separado porque a ferramenta é desacoplada de propósito (decisão de 2026-08-05): mudar
um lado não muda o outro.
"""

import pandas as pd

import db
import movimentos
import regras

COLUNAS = ["key", "codigo_auxiliar", "nome", "remessa", "venda"]


def remessa_e_da_mala(df: pd.DataFrame, vendedor: int, tipos_remessa: set) -> pd.Series:
    """Linha de remessa que é desta mala: o representante é o destinatário da nota."""
    tipo = pd.to_numeric(df["tipo_pedido_cod"], errors="coerce")
    destino = pd.to_numeric(df["destinatario_cod"], errors="coerce")
    return tipo.isin(tipos_remessa) & (destino == int(vendedor))


def venda_e_da_mala(df: pd.DataFrame, vendedor: int, tipos_venda: set,
                    carteira: bool = False) -> pd.Series:
    """Linha de venda que é desta mala: o representante é o vendedor da nota.

    `carteira=True` soma também a venda feita POR OUTRO a cliente da carteira dele
    (responsável pelo cliente). É opção da conferência, desligada: o Danilson tinha
    vendas de abril/26 emitidas com o código do Rodrigo a clientes que hoje são dele.
    """
    tipo = pd.to_numeric(df["tipo_pedido_cod"], errors="coerce")
    quem = pd.to_numeric(df["vendedor_nota_cod"], errors="coerce") == int(vendedor)
    if carteira:
        quem |= pd.to_numeric(df["vendedor_resp_cliente_cod"], errors="coerce") == int(vendedor)
    return tipo.isin(tipos_venda) & quem


def movimentos_por_produto(vendedor, data_inicio, data_fim, empresas=None,
                           tipos_venda=None, tipos_remessa=None,
                           operacoes=None, base_data="movimento",
                           venda_carteira=False) -> pd.DataFrame:
    """[key, codigo_auxiliar, nome, remessa, venda], notas não canceladas, sem acessórios."""
    tvenda = set(movimentos.TIPOS_VENDA if tipos_venda is None else tipos_venda)
    tremessa = set(movimentos.TIPOS_REMESSA if tipos_remessa is None else tipos_remessa)
    df = db.consultar_pedidos(vendedor, data_inicio, data_fim, empresas, base_data=base_data)
    df = regras.enriquecer(df)
    if df.empty:
        return pd.DataFrame(columns=COLUNAS)
    df = df[df["nota_situacao_cod"] != "C"].copy()
    if operacoes is not None:
        ops = {int(o) for o in operacoes}
        df = df[pd.to_numeric(df["operacao_cod"], errors="coerce").isin(ops)]
    if df.empty:
        return pd.DataFrame(columns=COLUNAS)
    df["codigo_auxiliar"] = df["codigo_auxiliar"].astype(str)
    df = df[~df["codigo_auxiliar"].map(movimentos.eh_acessorio)].copy()
    df["key"] = df["codigo_auxiliar"].map(movimentos.normalizar_codigo)
    df["quantidade"] = pd.to_numeric(df["quantidade"], errors="coerce").fillna(0)
    df["_venda"] = df["quantidade"].where(venda_e_da_mala(df, vendedor, tvenda, venda_carteira), 0)
    df["_remessa"] = df["quantidade"].where(remessa_e_da_mala(df, vendedor, tremessa), 0)
    df = df[(df["_venda"] != 0) | (df["_remessa"] != 0)]
    if df.empty:
        return pd.DataFrame(columns=COLUNAS)

    out = df.groupby("key").agg(
        nome=("produto_desc", "first"),
        remessa=("_remessa", "sum"),
        venda=("_venda", "sum"),
    ).reset_index()
    # Rótulo: a grafia com mais unidades (mesma regra da ferramenta, ver movimentos.py).
    peso = df.groupby(["key", "codigo_auxiliar"], as_index=False).agg(_peso=("quantidade", "sum"))
    rotulo = (peso.sort_values(["key", "_peso", "codigo_auxiliar"], ascending=[True, False, True])
                  .drop_duplicates("key").set_index("key")["codigo_auxiliar"])
    out["codigo_auxiliar"] = out["key"].map(rotulo)
    return out[COLUNAS]
