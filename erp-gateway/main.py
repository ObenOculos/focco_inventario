"""
ERP Gateway — camada HTTP fina sobre os módulos de consulta ao Ciclone.

Este serviço NÃO tem regra de negócio própria. Ele expõe, sob autenticação, as
funções que já existem em `db.py` / `regras.py` / `movimentos.py` — os mesmos
módulos usados pela ferramenta tkinter, sem cópia e sem alteração. Se a regra
mudar lá (tipos de pedido, operações fiscais), muda aqui junto.

A postura de rede importa mais que o código:

  - Escuta SOMENTE em 127.0.0.1. Quem publica é o `cloudflared`, que abre
    conexão de SAÍDA para a Cloudflare. Nenhuma porta é aberta nesta máquina.
  - Não há CORS de propósito: o browser nunca fala com este serviço. Quem
    chama é a Edge Function `erp-consulta`, que já validou o JWT do Supabase
    e exigiu `role='gerente'`.
  - As credenciais do ERP ficam no `.env` local e nunca trafegam.
"""

import logging
import os
import secrets
import sys
import threading
import time
from contextlib import contextmanager
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

AQUI = Path(__file__).resolve().parent

# O .env DESTE serviço é carregado explicitamente e ANTES de importar os módulos
# do Ciclone. `config.py` lê as credenciais com os.getenv no momento do import,
# e o load_dotenv() dele resolve o caminho a partir do arquivo que chama —
# ou seja, a pasta da ferramenta tkinter, não esta. Preenchendo os.environ aqui,
# o resultado deixa de depender dessa sutileza.
load_dotenv(AQUI / ".env")

# Teto de tempo por consulta, aplicado pelo próprio Postgres. libpq lê PGOPTIONS
# do ambiente, então isso vale sem tocar em `config.py`/`db.py`. Sem ele, uma
# consulta ampla poderia segurar um worker até o timeout do túnel.
os.environ.setdefault(
    "PGOPTIONS", f"-c statement_timeout={int(os.getenv('ERP_STATEMENT_TIMEOUT_MS', 30000))}"
)


def _carregar_modulos_ciclone() -> Path:
    """Coloca os módulos de consulta ao Ciclone no import path.

    Hoje eles moram na pasta da ferramenta tkinter, na mesma máquina: apontar
    para lá evita cópia e mantém gateway e ferramenta com a MESMA regra de
    negócio. Ao migrar para o servidor (onde a ferramenta tkinter não vai),
    copie `config.py`, `db.py`, `regras.py` e `movimentos.py` para `./ciclone`
    e não defina CICLONE_MODULES — o padrão já aponta para lá.
    """
    caminho = Path(os.getenv("CICLONE_MODULES", AQUI / "ciclone")).expanduser()
    if not caminho.is_dir():
        raise RuntimeError(
            f"Módulos do Ciclone não encontrados em '{caminho}'. Defina CICLONE_MODULES "
            "no .env apontando para a pasta que contém db.py, regras.py e movimentos.py."
        )
    faltando = [m for m in ("config.py", "db.py", "regras.py", "movimentos.py")
                if not (caminho / m).is_file()]
    if faltando:
        raise RuntimeError(f"Faltam módulos em '{caminho}': {', '.join(faltando)}")
    sys.path.insert(0, str(caminho))
    return caminho


CAMINHO_CICLONE = _carregar_modulos_ciclone()

# As credenciais do ERP também são aceitas do .env da própria ferramenta tkinter,
# para não existirem duas cópias da mesma senha em máquinas onde as duas rodam.
# `override=False`: o .env do gateway, já carregado, continua tendo precedência.
load_dotenv(CAMINHO_CICLONE / ".env", override=False)

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from fastapi import Depends, FastAPI, Header, HTTPException, Query  # noqa: E402

import db  # noqa: E402
import movimentos  # noqa: E402
import regras  # noqa: E402

# Importado DEPOIS dos módulos do Ciclone: `panorama` importa `db` e `regras`, que
# só existem no import path depois de `_carregar_modulos_ciclone()`.
import focco  # noqa: E402
import focco_mes  # noqa: E402
import oticas  # noqa: E402
import oticas_vendas  # noqa: E402
import oticas_movimento  # noqa: E402
import panorama  # noqa: E402
import mala  # noqa: E402
import pedidos_abertos  # noqa: E402
import power  # noqa: E402

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)
log = logging.getLogger("erp-gateway")


def _log_em_arquivo() -> None:
    """Espelha os logs num arquivo, incluindo os do uvicorn.

    Existe para a tarefa agendada poder chamar o python DIRETO, sem um .cmd
    intermediário que redirecione a saída. O .cmd anterior criava um processo pai
    que o Agendador matava sozinho, deixando o python órfão segurando a porta —
    e órfão sob token S4U não se mata sem elevação. Com o python como processo da
    própria tarefa, um Stop-ScheduledTask basta.
    """
    caminho = Path(os.getenv("GATEWAY_LOG", AQUI / "servico" / "gateway.log"))
    try:
        caminho.parent.mkdir(parents=True, exist_ok=True)
        handler = logging.FileHandler(caminho, encoding="utf-8")
    except OSError as exc:  # disco cheio, permissão: não é motivo para não subir
        log.warning("Não foi possível abrir o log em '%s': %s", caminho, exc)
        return
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
    # Só o logger raiz: os do uvicorn propagam para ele, e anexar nos dois fazia
    # cada linha sair duplicada no arquivo. `uvicorn.access` é a exceção — ele não
    # propaga, então precisa do handler próprio.
    logging.getLogger().addHandler(handler)
    logging.getLogger("uvicorn.access").addHandler(handler)


_log_em_arquivo()

SEGREDO = os.getenv("GATEWAY_SECRET", "")

# Teto de consultas simultâneas ao Ciclone.
#
# `db.conectar()` abre uma conexão POR REQUISIÇÃO, e o FastAPI roda endpoints
# síncronos num threadpool de dezenas de threads. Uma rajada de cliques na tela
# vira uma dezena de conexões simultâneas atravessando a VPN, que se atropelam:
# medimos a mesma consulta indo de 1,5 s para 30 s sob concorrência. O limite
# enfileira em vez de degradar todas ao mesmo tempo.
_LIMITE_ERP = threading.Semaphore(int(os.getenv("GATEWAY_MAX_CONCORRENTES", 3)))
# Teto de linhas por resposta. Diferente do timeout, protege a rede e o browser:
# `consultar_pedidos` aceita vendedor nulo (= todos), e um intervalo largo pode
# devolver centenas de milhares de linhas.
LIMITE_LINHAS = int(os.getenv("GATEWAY_MAX_LINHAS", 20000))

app = FastAPI(
    title="ERP Gateway — Ciclone",
    description="Consulta somente-leitura ao ERP Ciclone. Uso interno.",
    version="1.0",
    # Documentação interativa desligada por padrão. Ela não vaza dado, mas
    # publica o mapa da API — e `redoc_url` precisa ser desligado junto, senão
    # continua servindo o mesmo esquema por outra rota.
    docs_url=os.getenv("GATEWAY_DOCS_URL") or None,
    redoc_url=None,
)


# ── Autenticação ─────────────────────────────────────────────────────────────
def exigir_segredo(x_gateway_secret: str = Header(default="", alias="X-Gateway-Secret")):
    """Segredo compartilhado com a Edge Function.

    Não é autenticação de usuário — quem identifica e autoriza a pessoa é a Edge
    Function, contra `profiles.role`. Aqui só se responde: 'quem chama é o nosso
    backend?'. compare_digest evita vazar o segredo por tempo de resposta.
    """
    if not SEGREDO:
        raise HTTPException(500, "GATEWAY_SECRET não configurado no servidor.")
    if not secrets.compare_digest(x_gateway_secret, SEGREDO):
        raise HTTPException(401, "Segredo do gateway inválido ou ausente.")


PROTEGIDO = [Depends(exigir_segredo)]


# ── Serialização ─────────────────────────────────────────────────────────────
def _para_json(df: pd.DataFrame) -> list[dict]:
    """DataFrame -> lista de dicts serializável.

    Resolve o que `to_dict` cru não resolve e que estouraria na hora de gerar o
    JSON: NaN/NaT viram null, Timestamp vira ISO-8601, e os numéricos voltam a
    ser tipos nativos — psycopg2 devolve Decimal em colunas numeric, e o pandas
    devolve np.int64/np.float64.
    """
    if df is None or df.empty:
        return []
    limpo = df.astype(object).where(pd.notna(df), None)
    registros = limpo.to_dict(orient="records")
    for linha in registros:
        for chave, valor in linha.items():
            if isinstance(valor, (pd.Timestamp, datetime, date)):
                linha[chave] = valor.isoformat()
            elif isinstance(valor, Decimal):
                linha[chave] = float(valor)
            elif isinstance(valor, np.integer):
                linha[chave] = int(valor)
            elif isinstance(valor, np.floating):
                linha[chave] = float(valor)
            elif isinstance(valor, np.bool_):
                linha[chave] = bool(valor)
    return registros


def _conferir_limite(df: pd.DataFrame, rota: str) -> None:
    if len(df) > LIMITE_LINHAS:
        raise HTTPException(
            413,
            f"A consulta devolveu {len(df):,} linhas (teto: {LIMITE_LINHAS:,}). "
            "Reduza o período ou informe um vendedor.".replace(",", "."),
        )
    log.info("%s -> %d linhas", rota, len(df))


@contextmanager
def _fila_erp(rota: str):
    """Serializa o acesso ao ERP dentro do teto de concorrência.

    A espera é registrada quando passa de 1 s: uma fila longa aparecendo no log é
    o sinal de que o teto está apertado demais (ou de que a tela está disparando
    consultas a mais).
    """
    inicio = time.monotonic()
    _LIMITE_ERP.acquire()
    espera = time.monotonic() - inicio
    if espera > 1:
        log.info("%s esperou %.1fs na fila do ERP", rota, espera)
    try:
        yield
    finally:
        _LIMITE_ERP.release()


def _erro_erp(exc: Exception) -> HTTPException:
    """Falha de banco vira 503, não 500.

    A distinção é o que permite a tela dizer 'ERP indisponível' em vez de 'erro
    inesperado' — o caso comum aqui é a VPN cair ou a máquina do escritório
    perder rede, e isso não é bug do app.
    """
    log.error("Falha ao consultar o ERP: %s", exc)
    return HTTPException(503, f"ERP indisponível: {exc}")


# ── Rotas ────────────────────────────────────────────────────────────────────
@app.get("/saude")
def saude():
    """Liveness do processo. Sem autenticação e sem tocar no ERP — é o que o
    túnel e o supervisor consultam, e precisa continuar barato.

    Não devolve nada além disso: é a ÚNICA rota aberta, e do outro lado do túnel
    está a internet. Caminho de disco e configuração vão em /saude/erp, atrás do
    segredo.
    """
    return {"ok": True, "servico": "erp-gateway"}


@app.get("/saude/erp", dependencies=PROTEGIDO)
def saude_erp():
    """Testa a conexão com o Ciclone de verdade (VPN + credenciais)."""
    try:
        conn = db.conectar()
        conn.close()
    except Exception as exc:
        raise _erro_erp(exc)
    return {"ok": True, "erp": "acessível", "modulos": str(CAMINHO_CICLONE)}


@app.get("/vendedores", dependencies=PROTEGIDO)
def vendedores():
    """[codigo, nome, situacao] — alimenta o seletor da tela."""
    try:
        df = db.listar_vendedores()
    except Exception as exc:
        raise _erro_erp(exc)
    return {"total": len(df), "dados": _para_json(df)}


def _unificar_por_codigo(df: pd.DataFrame) -> list[dict]:
    """Colapsa descrições que compartilham o mesmo código.

    O Ciclone tem códigos com mais de uma descrição — o tipo 13 aparece como
    'MALA RN' e 'MALA RODRIGO'. Para a conciliação o que existe é o CÓDIGO: é por
    ele que `movimentos.py` filtra, e o próprio comentário de lá já trata os dois
    como um só ('venda-mala Rodrigo/RN'). Entregar as duas linhas faria a tela
    exibir um item repetido em que marcar um marca o outro.

    As descrições são juntadas em vez de descartadas para não esconder do usuário
    que aquele código cobre mais de uma coisa.
    """
    juntos: dict[int, list[str]] = {}
    for r in df.itertuples(index=False):
        codigo = int(r.codigo)
        descricao = str(r.descricao or "").strip()
        if descricao and descricao not in juntos.setdefault(codigo, []):
            juntos[codigo].append(descricao)
    return [
        {"codigo": c, "descricao": " / ".join(d)} for c, d in sorted(juntos.items())
    ]


# Tipos de produto que são ÓCULOS — o que entra no inventário do representante.
# É allowlist de propósito: um tipo novo no Ciclone (uma "cordinha", um brinde)
# fica de fora por padrão. A lista de acessórios de `movimentos.py` é denylist e
# deixou passar 16 itens quando conferida contra este campo — expositores, brinde
# e cadastros genéricos de faturamento.
TIPOS_OCULOS = (2, 3)  # 2=OCULOS RECEITUARIO, 3=OCULOS SOLAR

SQL_CATALOGO = """
SELECT
    gen.eqpdg_codigo                                          AS codigo_produto,
    gen.eqpdg_nome                                            AS nome_produto,
    est.eqpee_cor                                             AS cor,
    COALESCE(est.eqpee_referenciaauxiliargrade,
             CASE WHEN est.eqpee_cor IS NOT NULL AND est.eqpee_cor <> ''
                       AND est.eqpee_cor <> 'COR'
                  THEN CONCAT(gen.eqpdg_codigo, ' ', est.eqpee_cor)
                  ELSE gen.eqpdg_codigo END)                  AS codigo_auxiliar,
    COALESCE(prod.eqpde_valorvendaatacado,
             prod.eqpde_valorvendavarejo, 0)                  AS valor_produto,
    COALESCE(prod.eqpde_valorvendaatacado, prod.eqpde_valorvendavarejo, 0)
      - (COALESCE(prod.eqpde_valorvendaatacado, prod.eqpde_valorvendavarejo, 0)
         * COALESCE(remessa.preco_remessa_atacado,
                    remessa.preco_remessa_varejo, 0) / 100)   AS valor_remessa,
    -- A situação da GRADE manda quando existe: no Ciclone o OB1190 pode estar
    -- ativo enquanto a cor A02 já foi inativada.
    COALESCE(est.eqpee_situacao, gen.eqpdg_situacao)           AS situacao,
    -- ---- Atributos de categoria -------------------------------------------
    -- Só ASCII e Latin-1 nos comentários DESTE SQL: a conexão com o Ciclone é
    -- cp1252, e um caractere fora dessa tabela (um traço de caixa, por exemplo)
    -- estoura na codificação da query, antes mesmo de sair da máquina.
    --
    -- MARCA vem da COLEÇÃO: no Ciclone não existe cadastro de marca, e as marcas
    -- da casa (OBEN, POWER, CORE EYES) estão como coleção — é por isso que o
    -- relatório do próprio ERP se chama "Análise de Estoque por Coleção Marca".
    col.eqcol_descricao                                        AS marca,
    tpr.eqtpr_descricao                                        AS tipo,
    -- No Ciclone o grupo GENÉRICO é o material (ACETATO/METAL) e o ESPECÍFICO é o
    -- público (FEMININO/MASCULINO). Os nomes das tabelas sugerem hierarquia de
    -- mesma natureza; os dados dizem que são dimensões diferentes.
    gru.eqgru_descricao                                        AS subtipo,
    grg.eqgrg_descricao                                        AS grupo,
    cor_esp.eqcor_nome                                         AS cor_nome
FROM eq_produtogenerico gen
LEFT JOIN eq_produtoespecifico prod
       ON prod.pgemp_codigo = gen.pgemp_codigo
      AND prod.eqpdg_codigo = gen.eqpdg_codigo
LEFT JOIN eq_produtoespecificoestoque est
       ON est.pgemp_codigo = prod.pgemp_codigo
      AND est.pgfll_codigo = prod.pgfll_codigo
      AND est.eqpdg_codigo = prod.eqpdg_codigo
      AND COALESCE(est.eqpee_cor, '') <> 'COR'
-- Todos LEFT: hoje os cinco atributos estão preenchidos em todos os óculos, mas um
-- INNER faria um cadastro futuro sem coleção SUMIR do catálogo do app — o produto
-- desapareceria da tela de inventário por causa de um campo de classificação.
--
-- Nada de sinal de porcentagem em comentário DESTE SQL: psycopg2 interpola a query
-- antes de enviá-la, e um sinal solto vira placeholder malformado ("dict is not a
-- sequence") sem nenhuma pista de que a causa está num comentário.
LEFT JOIN eq_colecao        col ON col.eqcol_codigo = gen.eqcol_codigo
LEFT JOIN eq_tipoproduto    tpr ON tpr.eqtpr_codigo = gen.eqtpr_codigo
LEFT JOIN eq_grupoespecifico gru ON gru.eqgru_codigo = gen.eqgru_codigo
LEFT JOIN eq_grupogenerico   grg ON grg.eqgrg_codigo = gru.eqgrg_codigo
LEFT JOIN eq_corespecifica cor_esp ON cor_esp.eqcor_codigo = est.eqpee_cor
LEFT JOIN (SELECT eqpdg_codigo,
                  MAX(vdtvp_valorreajusteatacado) AS preco_remessa_atacado,
                  MAX(vdtvp_valorreajustevarejo)  AS preco_remessa_varejo
           FROM vd_tabelavendaproduto
           WHERE vdtbv_codigo = 3 AND vdtvp_situacao = 'A'
           GROUP BY eqpdg_codigo) remessa
       ON remessa.eqpdg_codigo = prod.eqpdg_codigo
WHERE gen.pgemp_codigo = ANY(%(empresas)s)
  AND gen.eqtpr_codigo = ANY(%(tipos)s)
  AND est.eqpee_cor IS NOT NULL
"""


@app.get("/produtos", dependencies=PROTEGIDO)
def catalogo_produtos(
    empresas: list[int] | None = Query(None),
    incluir_inativos: bool = Query(True, description="Inativos sobem marcados."),
):
    """Catálogo de óculos para sincronizar com o Supabase.

    Traz ativos e inativos: produto inativado no Ciclone continua existindo no
    histórico de inventários, e some do catálogo do app perderia o nome e o valor
    de contagens antigas. Quem decide o que fazer com a situação é o app.

    Acessórios saem por DOIS filtros que se cobrem: o tipo de produto (allowlist)
    e a regra de texto de `movimentos.py` (rede para os miscadastros — há estojos
    cadastrados como "OCULOS SOLAR" no Ciclone).
    """
    if empresas is None:
        empresas = db.EMPRESAS_PADRAO
    try:
        with _fila_erp("/produtos"):
            conn = db.conectar()
            try:
                # `dict[str, Any]`, e o `Any` não é preguiça: o `pandas-stubs`
                # declara `params` como `Mapping[str, Scalar]`, que não admite lista.
                # Aqui a lista é OBRIGATÓRIA — `= ANY(%(empresas)s)` só funciona
                # porque o psycopg2 adapta lista para ARRAY do Postgres; uma tupla
                # viraria o registro `(1, 2)` e a comparação estouraria no banco.
                # Obedecer ao stub quebraria a consulta. Mesmo padrão de
                # `panorama.py`, onde o `params` já nasce anotado assim.
                params: dict[str, Any] = {
                    "empresas": list(empresas),
                    "tipos": list(TIPOS_OCULOS),
                }
                df = pd.read_sql_query(SQL_CATALOGO, conn, params=params)
            finally:
                conn.close()
    except Exception as exc:
        raise _erro_erp(exc)

    if df.empty:
        return {"total": 0, "dados": []}

    df["codigo_auxiliar"] = df["codigo_auxiliar"].fillna("").astype(str).str.strip()

    # Produto sem código auxiliar não sobe: o código é a chave do catálogo no app e
    # de todo item de inventário. Hoje isso não descarta nada — a consulta deriva o
    # código de `produto + cor` quando o Ciclone não tem a referência registrada,
    # e não há grade sem cor. É guarda contra dado futuro, não filtro ativo.
    sem_codigo = int((df["codigo_auxiliar"] == "").sum())
    if sem_codigo:
        log.warning("/produtos: %d linhas descartadas por não terem código auxiliar", sem_codigo)
        df = df[df["codigo_auxiliar"] != ""]

    df = df[~df["codigo_auxiliar"].map(movimentos.eh_acessorio)]
    df["ativo"] = df["situacao"].astype(str).str.upper().str.strip() == "A"

    if not incluir_inativos:
        df = df[df["ativo"]]

    # O mesmo código auxiliar existe nas duas empresas. Fica UMA linha por código,
    # preferindo a ativa e, entre ativas, a de maior valor — que é a regra que
    # `comparativo.py` já usa ao consolidar valores por chave.
    df = (
        df.sort_values(["ativo", "valor_produto"], ascending=[False, False])
        .drop_duplicates("codigo_auxiliar", keep="first")
        .reset_index(drop=True)
    )
    df["modelo"] = df["codigo_produto"].astype(str).str.strip()
    df["cor"] = df["cor"].astype(str).str.strip()

    # Atributos de categoria: sobem como o Ciclone os escreve (caixa alta, sem
    # acento). Traduzir para um vocabulário "bonito" aqui criaria um segundo nome
    # para cada categoria, e o gestor confere a tela contra o relatório do ERP.
    # O que se normaliza é só o que atrapalha o AGRUPAMENTO: espaço nas pontas, e
    # vazio virando ausência — '' e NULL seriam dois grupos com o mesmo sentido.
    for atributo in ("marca", "tipo", "subtipo", "grupo", "cor_nome"):
        df[atributo] = df[atributo].fillna("").astype(str).str.strip()
        df.loc[df[atributo] == "", atributo] = None

    colunas = ["codigo_auxiliar", "codigo_produto", "nome_produto",
               "modelo", "cor", "valor_produto", "valor_remessa", "ativo",
               "marca", "tipo", "subtipo", "grupo", "cor_nome"]
    _conferir_limite(df, "/produtos")
    return {"total": len(df), "dados": _para_json(df[colunas])}


@app.get("/regras", dependencies=PROTEGIDO)
def regras_conciliacao():
    """Vocabulário e padrões das regras de conciliação, numa viagem só.

    A tela precisa das três coisas juntas para montar os checkboxes: a lista de
    tipos de pedido, a de operações fiscais, e quais vêm marcados por padrão.
    Separar em três rotas faria a tela pedir três vezes o que nunca é usado em
    separado.

    Os padrões saem de `movimentos.py` — não são repetidos aqui. É o mesmo módulo
    que a ferramenta local usa, então tela e tkinter partem da mesma base.
    """
    try:
        with _fila_erp("/regras"):
            tipos = db.listar_tipos_pedido()
            operacoes = db.listar_operacoes()
    except Exception as exc:
        raise _erro_erp(exc)
    return {
        "tipos_pedido": _unificar_por_codigo(tipos),
        "operacoes": _unificar_por_codigo(operacoes),
        "padroes": {
            "tipos_remessa": sorted(movimentos.TIPOS_REMESSA),
            "tipos_venda": sorted(movimentos.TIPOS_VENDA),
            # Estas vêm DESMARCADAS: não movimentam estoque físico, então não
            # devem entrar na conciliação. Todas as demais entram.
            "operacoes_sem_movimento_estoque": sorted(
                movimentos.OPERACOES_SEM_MOVIMENTO_ESTOQUE
            ),
        },
    }


def _do_vendedor(df: pd.DataFrame, vendedores: list[int]) -> pd.Series:
    """A linha é de algum dos vendedores consultados? A mesma regra de `mala.py`.

    Remessa é de quem RECEBE; todo o resto é do vendedor da nota. A consulta casa também
    pelo destinatário e pelo responsável do cliente, de propósito, e sem isto a bonificação
    do Amarildo entregue ao Orlando (NF 16506) somava para o Orlando.
    """
    def eh(coluna: str) -> pd.Series:
        return pd.to_numeric(df[coluna], errors="coerce").isin(vendedores)

    remessa = pd.to_numeric(df["tipo_pedido_cod"], errors="coerce").isin(movimentos.TIPOS_REMESSA)
    return eh("destinatario_cod").where(remessa, eh("vendedor_nota_cod"))


@app.get("/pedidos", dependencies=PROTEGIDO)
def pedidos(
    de: date = Query(..., description="Data inicial (AAAA-MM-DD)"),
    ate: date = Query(..., description="Data final (AAAA-MM-DD)"),
    vendedores: list[int] | None = Query(None, description="Códigos; vazio = todos"),
    empresas: list[int] | None = Query(None, description="Padrão: EMPRESAS_PADRAO"),
    base_data: str = Query("movimento", pattern="^(movimento|emissao)$"),
):
    """Linhas de pedido/nota já classificadas — é a tela de auditoria do tkinter.

    Mesmo caminho de código da ferramenta: consulta bruta, `enriquecer` para as
    classificações e sinais de divergência, `marcar_papel` para o vínculo. O
    sinal S2 ('venda endereçada a representante') precisa da lista completa de
    vendedores, por isso ela é buscada aqui.

    `do_vendedor` diz se a linha é de quem foi consultado (ver `_do_vendedor`); sem
    vendedor na consulta vem null, porque não há de quem separar.
    """
    if de > ate:
        raise HTTPException(422, "A data inicial não pode ser posterior à final.")
    try:
        with _fila_erp("/pedidos"):
            bruto = db.consultar_pedidos(vendedores, de, ate, empresas, base_data=base_data)
            codigos = db.listar_vendedores()["codigo"].tolist()
            # Nota de ENTRADA: sem esta segunda consulta a tela mostraria o que foi para a
            # mala e o que vendeu, e nunca o que voltou.
            retornos = panorama.notas_de_retorno(de, ate, vendedores, empresas, base_data)
        _conferir_limite(bruto, "/pedidos")
        df = regras.enriquecer(bruto, vendedores_codigos=codigos)
        if vendedores:
            df = regras.marcar_papel(df, vendedores)
            df["do_vendedor"] = _do_vendedor(df, vendedores)
        else:
            df["do_vendedor"] = None
    except HTTPException:
        raise
    except Exception as exc:
        raise _erro_erp(exc)
    # Juntas depois de serializadas: concatenar os DataFrames trocaria o tipo das colunas
    # que o retorno nao tem (numero do pedido viraria 1234.0).
    vazias = dict.fromkeys(df.columns)
    # O retorno já vem só de quem devolveu.
    do_vendedor = True if vendedores else None
    dados = _para_json(df) + [
        {**vazias, **r, "do_vendedor": do_vendedor} for r in _para_json(retornos)]
    return {"total": len(dados), "dados": dados}


def _juntar_retornos(df: pd.DataFrame, retornos: list[dict]) -> pd.DataFrame:
    """Acrescenta a coluna `retorno` aos movimentos, pela mesma chave da remessa e da venda.

    Peça que só voltou, sem remessa nem venda no período, vira linha própria: sem ela a
    conta da mala acusaria falta do que foi devolvido.
    """
    linhas = {r["key"]: {**r, "retorno": 0.0} for r in df.to_dict("records")}
    for r in retornos:
        if movimentos.eh_acessorio(r["codigo_auxiliar"]):
            continue
        chave = movimentos.normalizar_codigo(r["codigo_auxiliar"])
        linha = linhas.setdefault(chave, {
            "key": chave, "codigo_auxiliar": r["codigo_auxiliar"], "nome": r["nome"],
            "remessa": 0.0, "venda": 0.0, "retorno": 0.0})
        linha["retorno"] += r["retorno"]
    return pd.DataFrame(list(linhas.values()),
                        columns=["key", "codigo_auxiliar", "nome", "remessa", "venda", "retorno"])


@app.get("/movimentos", dependencies=PROTEGIDO)
def movimentos_(
    vendedor: int = Query(..., description="Código do vendedor"),
    de: date = Query(..., description="Data do inventário inicial"),
    ate: date = Query(..., description="Data do inventário final"),
    empresas: list[int] | None = Query(None),
    base_data: str = Query("movimento", pattern="^(movimento|emissao)$"),
    tipos_venda: list[int] | None = Query(
        None, description="Tipos de pedido que saem da mala. Omitido = padrão."
    ),
    tipos_remessa: list[int] | None = Query(
        None, description="Tipos de pedido que entram na mala. Omitido = padrão."
    ),
    operacoes: list[int] | None = Query(
        None, description="Operações fiscais a considerar. Omitido = todas."
    ),
    venda_carteira: bool = Query(
        False, description="Soma a venda de outros a clientes da carteira (ver mala.py)."
    ),
):
    """Vendas, remessas e retornos agregados por código auxiliar, para a reconciliação.

    Devolve o FATO do ERP e para por aí. A conta `q2_esperado = q1 + remessa −
    venda − retorno` fica no app, junto dos inventários — uma cópia só da fórmula.

    As regras de conciliação são as mesmas de `movimentos.py`, com override por
    consulta: omitir um parâmetro usa o padrão do módulo, que é o que a ferramenta
    local usa. Nenhuma regra é redefinida aqui.
    """
    if de > ate:
        raise HTTPException(422, "A data inicial não pode ser posterior à final.")
    try:
        with _fila_erp("/movimentos"):
            # `mala`, e não `movimentos`: na remessa só vale o destinatário (ver mala.py).
            df = mala.movimentos_por_produto(
                vendedor,
                str(de),
                str(ate),
                empresas,
                tipos_venda=tipos_venda,
                tipos_remessa=tipos_remessa,
                operacoes=operacoes,
                base_data=base_data,
                venda_carteira=venda_carteira,
            )
            retornos = focco.retornos(vendedor, de, ate, empresas)
        df = _juntar_retornos(df, retornos)
        _conferir_limite(df, "/movimentos")
    except HTTPException:
        raise
    except Exception as exc:
        raise _erro_erp(exc)
    return {"total": len(df), "vendedor": vendedor,
            "de": de.isoformat(), "ate": ate.isoformat(),
            "dados": _para_json(df)}


@app.get("/movimentos/notas", dependencies=PROTEGIDO)
def movimentos_notas(
    vendedor: int = Query(...),
    de: date = Query(...),
    ate: date = Query(...),
    empresas: list[int] | None = Query(None),
    base_data: str = Query("movimento", pattern="^(movimento|emissao)$"),
    tipos_venda: list[int] | None = Query(None),
    tipos_remessa: list[int] | None = Query(None),
    operacoes: list[int] | None = Query(None),
    venda_carteira: bool = Query(False),
):
    """As notas por trás de cada número do `/movimentos`: mesmos parâmetros, mesmo recorte.

    Rota à parte porque só a página da mala mostra o número da nota, e a Visão geral pede
    `/movimentos` de todas as malas. A soma por produto tem de dar o mesmo que lá.
    """
    if de > ate:
        raise HTTPException(422, "A data inicial não pode ser posterior à final.")
    tipo_de = {t: "venda" for t in (movimentos.TIPOS_VENDA if tipos_venda is None else tipos_venda)}
    tipo_de |= {t: "remessa" for t in (
        movimentos.TIPOS_REMESSA if tipos_remessa is None else tipos_remessa)}
    somas: dict[tuple, float] = {}
    # O cabeçalho de cada nota (pedido, cliente, operação…) e o valor de cada item: a tela
    # monta com isso o ESPELHO da nota (pedido do Erick, 15/12/2026). Por nota, e não por
    # linha: a chave de soma das quantidades continua a mesma de antes.
    meta: dict[tuple, dict] = {}
    valores: dict[tuple, float] = {}

    def _txt(v):
        return None if v is None or (isinstance(v, float) and pd.isna(v)) else (str(v).strip() or None)
    try:
        with _fila_erp("/movimentos/notas"):
            df = db.consultar_pedidos(vendedor, str(de), str(ate), empresas, base_data=base_data)
            retornos = focco.retornos(vendedor, de, ate, empresas)
        for r in df.to_dict("records"):
            tipo = None if pd.isna(r["tipo_pedido_cod"]) else tipo_de.get(int(r["tipo_pedido_cod"]))
            if (tipo is None or r["nota_situacao_cod"] == "C"
                    or (operacoes is not None and r["operacao_cod"] not in operacoes)
                    or movimentos.eh_acessorio(r["codigo_auxiliar"])):
                continue
            # O mesmo vínculo de mala.py: remessa pelo destinatário, venda pelo vendedor
            # da nota. Sem isto a lista de notas diria outra coisa que a conta.
            if tipo == "remessa":
                donos = [r["destinatario_cod"]]
            else:
                donos = [r["vendedor_nota_cod"]]
                if venda_carteira:
                    donos.append(r["vendedor_resp_cliente_cod"])
            if not any(not pd.isna(d) and int(d) == vendedor for d in donos):
                continue
            chave = (movimentos.normalizar_codigo(r["codigo_auxiliar"]), tipo, int(r["empresa"]),
                     str(r["numero_nota"]), str(r["nota_movimento"])[:10])
            somas[chave] = somas.get(chave, 0.0) + float(r["quantidade"] or 0)
            valores[chave] = valores.get(chave, 0.0) + float(r.get("valor_liquido") or 0)
            meta.setdefault((tipo, int(r["empresa"]), str(r["numero_nota"])), {
                "pedido": None if pd.isna(r.get("numero_pedido")) else int(r["numero_pedido"]),
                "cliente": _txt(r.get("cliente_nome")),
                "cliente_uf": _txt(r.get("cliente_estado")),
                "serie": _txt(r.get("serie_nota")),
                "operacao": _txt(r.get("operacao_desc")),
                "cfop": _txt(r.get("cfop")),
                "vendedor": _txt(r.get("vendedor_nome")),
                "tipo_pedido": _txt(r.get("tipo_pedido_desc")),
            })
        for r in retornos:
            if movimentos.eh_acessorio(r["codigo_auxiliar"]):
                continue
            chave = (movimentos.normalizar_codigo(r["codigo_auxiliar"]), "retorno", r["loja"],
                     r["nota"], str(r["data"])[:10])
            somas[chave] = somas.get(chave, 0.0) + r["retorno"]
    except Exception as exc:
        raise _erro_erp(exc)
    # O retorno é nota de ENTRADA, sem pedido; quem manda é o próprio representante.
    dados = [{"key": k, "tipo": t, "loja": l, "nota": n, "data": d, "quantidade": q,
              "valor": valores.get((k, t, l, n, d)),
              **meta.get((t, l, n), {})}
             for (k, t, l, n, d), q in somas.items() if q]
    if len(dados) > LIMITE_LINHAS:
        raise HTTPException(413, "Período grande demais para listar as notas.")
    return {"total": len(dados), "dados": dados}


@app.get("/pedidos/abertos", dependencies=PROTEGIDO)
def pedidos_abertos_(
    de: date = Query(..., description="Emissão do pedido, de"),
    ate: date = Query(..., description="Emissão do pedido, até"),
    vendedores: list[int] | None = Query(None, description="Vazio = todos"),
    empresas: list[int] | None = Query(None),
    tipos_venda: list[int] | None = Query(None),
    tipos_remessa: list[int] | None = Query(None),
):
    """Itens dos pedidos de mala ainda sem nota: o que `/movimentos` não enxerga.

    Só o FATO. Quais deles entram na conferência é escolha do gerente, guardada no app.
    """
    if de > ate:
        raise HTTPException(422, "A data inicial não pode ser posterior à final.")
    try:
        with _fila_erp("/pedidos/abertos"):
            df = pedidos_abertos.pedidos_abertos(
                de, ate, vendedores, empresas,
                tipos_remessa=tipos_remessa, tipos_venda=tipos_venda)
        _conferir_limite(df, "/pedidos/abertos")
    except HTTPException:
        raise
    except Exception as exc:
        raise _erro_erp(exc)
    return {"total": len(df), "dados": _para_json(df)}


@app.get("/primeira-remessa", dependencies=PROTEGIDO)
def primeira_remessa_(
    vendedor: int = Query(...),
    empresas: list[int] | None = Query(None),
    tipos_remessa: list[int] | None = Query(None),
    tipos_venda: list[int] | None = Query(None),
):
    """A primeira remessa e a primeira venda do representante: os "desde" da conferência.

    `data` continua sendo a remessa, para quem já lia esta rota; a venda vem em `venda`.
    `acerto` é o último acerto de estoque, com o saldo da mala naquele dia (ver focco.py), ou
    nulo. Vem aqui, e não em rota própria, por ser outro "desde" da mesma tela.
    """
    try:
        with _fila_erp("/primeira-remessa"):
            dia = pedidos_abertos.primeira_remessa(vendedor, empresas, tipos_remessa)
            venda = pedidos_abertos.primeira_venda(vendedor, empresas, tipos_venda)
            carteira = pedidos_abertos.primeira_venda(vendedor, empresas, tipos_venda,
                                                      carteira=True)
            acerto = focco.ultimo_acerto(vendedor, empresas)
    except Exception as exc:
        raise _erro_erp(exc)
    iso = lambda d: d.isoformat() if d else None  # noqa: E731
    return {"vendedor": vendedor, "data": iso(dia), "venda": iso(venda),
            "venda_carteira": iso(carteira), "acerto": acerto}


@app.get("/saidas", dependencies=PROTEGIDO)
def saidas(
    de: date = Query(..., description="Data inicial (AAAA-MM-DD)"),
    ate: date = Query(..., description="Data final (AAAA-MM-DD)"),
    nivel: str = Query("categoria", pattern="^(categoria|produto)$"),
    empresas: list[int] | None = Query(None, description="Padrão: EMPRESAS_PADRAO"),
    base_data: str = Query("movimento", pattern="^(movimento|emissao)$"),
    incluir_canceladas: bool = Query(False, description="Canceladas ficam fora por padrão."),
    marcas: list[str] | None = Query(None, description="Recorte; '' = sem categoria."),
    tipos: list[str] | None = Query(None),
    subtipos: list[str] | None = Query(None),
    grupos: list[str] | None = Query(None),
    tipos_pedido: list[int] | None = Query(None),
    operacoes: list[int] | None = Query(None),
    cfops: list[str] | None = Query(None),
    contrapartes: list[int] | None = Query(None, description="Códigos de destinatário."),
):
    """Saídas agregadas — a lente gerencial, oposta à auditoria do `/pedidos`.

    `/pedidos` devolve LINHA; esta rota devolve SOMA. É a diferença que faz a
    consulta de um ano caber: a mesma janela que estoura o teto de linhas em
    `/pedidos` sai daqui com algumas centenas de grupos, porque quem agrega é o
    Postgres.

    `nivel=categoria` é a resposta de entrada, com o mês na chave — a tela recebe
    uma vez e faz todo o drill-down e a série temporal localmente.
    `nivel=produto` é a FOLHA, pedida só quando o gestor abre uma categoria; os
    recortes chegam nos parâmetros para o produto não voltar por inteiro.

    As classificações continuam vindo de `regras.py`, as mesmas da tela de
    auditoria — ver o cabeçalho de `panorama.py` para por que aplicá-las depois do
    GROUP BY dá o mesmo resultado.

    `contraparte` é o DESTINATÁRIO da nota, e não é só cliente: em VENDA e
    BONIFICAÇÃO é o cliente, em REMESSA e DEMONSTRAÇÃO é o representante que
    recebeu a mala. Espelha exatamente a contraparte do `/entradas`, pela mesma
    view do Ciclone. Quem separa os casos é `classif_operacao`, nunca o nome.
    """
    if de > ate:
        raise HTTPException(422, "A data inicial não pode ser posterior à final.")

    recortes = {
        "marcas": marcas,
        "tipos": tipos,
        "subtipos": subtipos,
        "grupos": grupos,
        "tipos_pedido": tipos_pedido,
        "operacoes": operacoes,
        "cfops": cfops,
        "contrapartes": contrapartes,
    }
    consulta = (
        panorama.saidas_por_produto if nivel == "produto" else panorama.saidas_por_categoria
    )
    try:
        with _fila_erp(f"/saidas[{nivel}]"):
            df = consulta(
                str(de),
                str(ate),
                empresas=empresas,
                base_data=base_data,
                incluir_canceladas=incluir_canceladas,
                **recortes,
            )
        _conferir_limite(df, f"/saidas[{nivel}]")
    except HTTPException:
        raise
    except Exception as exc:
        raise _erro_erp(exc)

    return {
        "total": len(df),
        "nivel": nivel,
        "de": de.isoformat(),
        "ate": ate.isoformat(),
        "base_data": base_data,
        "dados": _para_json(df),
    }


@app.get("/entradas", dependencies=PROTEGIDO)
def entradas(
    de: date = Query(..., description="Data inicial (AAAA-MM-DD)"),
    ate: date = Query(..., description="Data final (AAAA-MM-DD)"),
    nivel: str = Query("categoria", pattern="^(categoria|produto)$"),
    empresas: list[int] | None = Query(None, description="Padrão: EMPRESAS_PADRAO"),
    base_data: str = Query("movimento", pattern="^(movimento|emissao)$"),
    incluir_canceladas: bool = Query(False),
    incluir_sem_movimento: bool = Query(
        False, description="Liga as notas 'N' — DOBRA a compra. Ver panorama.py."
    ),
    marcas: list[str] | None = Query(None, description="Recorte; '' = sem categoria."),
    tipos: list[str] | None = Query(None),
    subtipos: list[str] | None = Query(None),
    grupos: list[str] | None = Query(None),
    contrapartes: list[int] | None = Query(None, description="Códigos de remetente."),
    operacoes: list[int] | None = Query(None),
    cfops: list[str] | None = Query(None),
):
    """Entradas agregadas — mercadoria que a Focco Brasil recebeu.

    Espelho do `/saidas`, sobre `eq_notafiscalentrada`. Duas coisas que não têm
    equivalente do outro lado e que mudam o número na tela:

      1. **A nota é versionada por cancelamento.** Sem ficar só com a última
         versão, a mesma nota conta várias vezes.
      2. **`incluir_sem_movimento` vem DESLIGADO, e ligá-lo dobra a compra.** Toda
         compra entra como duas notas de mesmo número — uma com código genérico que
         não movimenta estoque, outra com o SKU real que movimenta. Ele existe para
         conferência fiscal, não para leitura gerencial.

    `contraparte` não é só fornecedor: em RETORNO DE REMESSA o remetente é o próprio
    representante devolvendo o que sobrou da mala. Quem separa é `classif_entrada`.
    O campo tem o mesmo nome no `/saidas` porque é o mesmo conceito visto do outro
    lado — é o que permite à tela e à exportação tratarem os dois com um eixo só.
    """
    if de > ate:
        raise HTTPException(422, "A data inicial não pode ser posterior à final.")

    recortes = {
        "marcas": marcas,
        "tipos": tipos,
        "subtipos": subtipos,
        "grupos": grupos,
        "contrapartes": contrapartes,
        "operacoes": operacoes,
        "cfops": cfops,
    }
    consulta = (
        panorama.entradas_por_produto if nivel == "produto" else panorama.entradas_por_categoria
    )
    try:
        with _fila_erp(f"/entradas[{nivel}]"):
            df = consulta(
                str(de),
                str(ate),
                empresas=empresas,
                base_data=base_data,
                incluir_canceladas=incluir_canceladas,
                incluir_sem_movimento=incluir_sem_movimento,
                **recortes,
            )
        _conferir_limite(df, f"/entradas[{nivel}]")
    except HTTPException:
        raise
    except Exception as exc:
        raise _erro_erp(exc)

    return {
        "total": len(df),
        "nivel": nivel,
        "de": de.isoformat(),
        "ate": ate.isoformat(),
        "base_data": base_data,
        "dados": _para_json(df),
    }


@app.get("/estoque", dependencies=PROTEGIDO)
def estoque(
    nivel: str = Query("modelo", pattern="^(modelo|produto)$"),
    empresas: list[int] | None = Query(None, description="Padrão: focco.EMPRESAS_ESTOQUE (só a 2)"),
    incluir_zerados: bool = Query(False, description="Cadastros sem saldo. Dobra a resposta."),
    marcas: list[str] | None = Query(None, description="Recorte; '' = sem categoria."),
    tipos: list[str] | None = Query(None),
    subtipos: list[str] | None = Query(None),
    grupos: list[str] | None = Query(None),
):
    """Saldo atual da empresa — o estoque INTERNO, em dois grãos.

    **Sem período, de propósito.** É foto, não fluxo: o saldo é o de agora, e uma
    data aqui prometeria um histórico que a tabela não guarda.

    `nivel=modelo` (padrão) responde por empresa + filial + produto genérico, de
    `eq_produtoespecifico`. `nivel=produto` desce ao **código auxiliar com cor**, de
    `eq_produtoespecificoestoque` — a mesma tabela de onde o catálogo já tira a
    referência de grade.

    Os níveis se chamam `modelo`/`produto` e não `categoria`/`produto` como nas outras
    rotas porque aqui o nível de entrada não é categoria nenhuma: é um cadastro por
    modelo. Ver o cabeçalho do bloco em `panorama.py`.

    ⚠️ Até 2026-09-02 esta rota afirmava que o saldo por cor **não existia** fora do
    cliente Ciclone. Era falso, e o engano viajou para o app inteiro. Medido: os dois
    níveis somam o mesmo total (empresa 2: 56.069 un, R$ 2.706.009,54) e 765 de 765
    chaves batem exatamente.

    Saldo NEGATIVO não é filtrado: é condição real do ERP (618 dos 1.784 produtos) e
    esconder faria o total não fechar com o do Ciclone.
    """
    try:
        with _fila_erp("/estoque"):
            df = panorama.estoque_interno(
                # Sem empresa escolhida, o estoque é o da 2: ver `focco.EMPRESAS_ESTOQUE`.
                empresas=empresas or focco.EMPRESAS_ESTOQUE,
                incluir_zerados=incluir_zerados,
                nivel=nivel,
                marcas=marcas,
                tipos=tipos,
                subtipos=subtipos,
                grupos=grupos,
            )
        _conferir_limite(df, "/estoque")
    except HTTPException:
        raise
    except Exception as exc:
        raise _erro_erp(exc)

    return {"total": len(df), "dados": _para_json(df)}


@app.get("/estoque-externo", dependencies=PROTEGIDO)
def estoque_externo(
    nivel: str = Query("categoria", pattern="^(categoria|produto)$"),
    empresas: list[int] | None = Query(None, description="Padrão: focco.EMPRESAS_ESTOQUE (só a 2)"),
    marcas: list[str] | None = Query(None, description="Recorte; '' = sem categoria."),
    tipos: list[str] | None = Query(None),
    subtipos: list[str] | None = Query(None),
    grupos: list[str] | None = Query(None),
    terceiros: list[int] | None = Query(None),
):
    """Estoque da MALA pelo saldo do ERP — mercadoria nossa em poder de terceiros.

    Também sem período: é foto, como o `/estoque`.

    O par desta rota é a RPC `estoque_inventariado` no Supabase, que traz a mesma
    mercadoria pela CONTAGEM do representante. Saldo calculado de um lado, contagem
    física do outro — a divergência entre os dois é informação, não erro.

    Grão melhor que o do `/estoque`: aqui há terceiro E cor, porque
    `eq_produtoespecifestoqterceiro` guarda as duas. Por isso existem dois níveis,
    como nas lentes de fluxo: terceiro × SKU são 16.500 linhas.

    Saldo negativo não é filtrado — significa que saiu mais do que o ERP registrou
    como enviado, e é o tipo de linha que precisa ser vista.
    """
    try:
        with _fila_erp(f"/estoque-externo[{nivel}]"):
            df = panorama.estoque_terceiros(
                empresas=empresas or focco.EMPRESAS_ESTOQUE,
                nivel=nivel,
                marcas=marcas,
                tipos=tipos,
                subtipos=subtipos,
                grupos=grupos,
                terceiros=terceiros,
            )
        _conferir_limite(df, f"/estoque-externo[{nivel}]")
    except HTTPException:
        raise
    except Exception as exc:
        raise _erro_erp(exc)

    return {"total": len(df), "nivel": nivel, "dados": _para_json(df)}


@app.get("/power/estoque", dependencies=PROTEGIDO)
def power_estoque():
    """Estoque da Power, das planilhas do Microbit salvas nesta máquina.

    Não passa pelo Ciclone nem pela fila do ERP: lê arquivos locais (ver `power.py`).
    404 quando ainda não há nenhum ESTOQUE_*.XLSX — a tela mostra "falta a planilha",
    que é diferente de "gateway fora do ar".
    """
    try:
        dados = power.resumo()
    except Exception as exc:
        log.exception("Falha lendo as planilhas da Power")
        raise HTTPException(500, f"Não consegui ler as planilhas da Power: {exc}")
    if dados is None:
        raise HTTPException(404, "Nenhuma planilha de estoque da Power encontrada.")
    return dados


@app.get("/power/grau", dependencies=PROTEGIDO)
def power_grau(codigo: str = Query(..., pattern="^[A-Z0-9]{1,13}$")):
    """Extrato de um grau da Power: movimentos de 2026 com o saldo depois de cada um."""
    try:
        dados = power.extrato(codigo)
    except Exception as exc:
        log.exception("Falha lendo o extrato da Power")
        raise HTTPException(500, f"Não consegui ler as planilhas da Power: {exc}")
    if dados is None:
        raise HTTPException(404, "Grau não encontrado no estoque da Power.")
    return dados


@app.get("/oticas/estoque", dependencies=PROTEGIDO)
def oticas_estoque():
    """Estoque das Óticas por loja, das exportações do SSótica salvas nesta máquina.

    Como a Power: arquivos locais, fora da fila do ERP, e 404 quando não há nenhum.
    """
    try:
        dados = oticas.resumo()
    except Exception as exc:
        log.exception("Falha lendo as planilhas das Óticas")
        raise HTTPException(500, f"Não consegui ler as planilhas das Óticas: {exc}")
    if dados is None:
        raise HTTPException(404, "Nenhuma exportação de produtos do SSótica encontrada.")
    # Quando o erro de saldo entrou: o mês do lançamento absurdo, da exportação mensal.
    # Opcional: sem o histórico mensal, a lista sai como antes.
    try:
        absurdos = oticas_movimento.lancamentos_absurdos()
        for x in dados.get("a_conferir", []):
            if x["motivo"] == "saldo":
                x["lancamentos"] = absurdos.get((x["loja"], x["produto"]), [])
    except Exception:
        log.exception("Falha cruzando o movimento mensal com os cadastros a conferir")
    # Mês da última venda por loja e produto (estoque parado, Fábio 22/12/2026). Opcional.
    try:
        dados = {**dados, "ultima_venda": oticas_movimento.ultima_venda(),
                 "ultima_venda_desde": oticas_movimento.primeiro_mes()}
    except Exception:
        log.exception("Falha lendo a última venda das Óticas")
    # A venda vem de outra pasta (a do DRE) e vai junto: a Edge Function tem lista fixa de
    # rotas, e esta já passa. Falhar aqui não pode derrubar o estoque.
    try:
        dados = {**dados, "vendas": oticas_vendas.vendas()}
    except Exception:
        log.exception("Falha lendo a venda das Óticas")
        dados = {**dados, "vendas": None}
    return dados


@app.get("/oticas/movimento", dependencies=PROTEGIDO)
def oticas_movimento_mensal():
    """Entrou (compra) e saiu (venda) de cada loja das Óticas, mês a mês, em unidades e custo.

    Arquivos locais, como `/oticas/estoque`; 404 enquanto o histórico mensal não foi baixado.
    """
    try:
        dados = oticas_movimento.movimento()
    except Exception as exc:
        log.exception("Falha lendo o movimento mensal das Óticas")
        raise HTTPException(500, f"Não consegui ler o movimento das Óticas: {exc}")
    if dados is None:
        raise HTTPException(404, "O movimento mensal das Óticas ainda não foi baixado do SSótica.")
    return dados


@app.get("/focco/pecas", dependencies=PROTEGIDO)
def focco_pecas():
    """Óculos da Focco por referência e cor: saldo por loja, nas malas e venda de 30 dias."""
    try:
        with _fila_erp("/focco/pecas"):
            return focco.pecas()
    except HTTPException:
        raise
    except Exception as exc:
        raise _erro_erp(exc)


@app.get("/focco/extrato", dependencies=PROTEGIDO)
def focco_extrato(
    produto: str = Query(..., min_length=1, max_length=30),
    de: date = Query(..., description="Primeiro dia do extrato."),
    loja: int = Query(focco.LOJA_QUE_VENDE, ge=1, le=2),
):
    """Extrato de uma referência numa loja: cada movimento com o motivo e o saldo depois dele."""
    try:
        with _fila_erp("/focco/extrato"):
            dados = focco.extrato(produto, de, loja)
    except HTTPException:
        raise
    except Exception as exc:
        raise _erro_erp(exc)
    if dados is None:
        raise HTTPException(404, "Referência não encontrada na Focco.")
    return dados


@app.get("/focco/mes", dependencies=PROTEGIDO)
def focco_mes_a_mes(
    meses: int = Query(12, ge=1, le=24, description="Quantos meses, contando o atual."),
):
    """Faturamento (como na planilha do Fábio) e entradas e saídas do estoque, mês a mês."""
    hoje = date.today()
    ano, mes = hoje.year, hoje.month - (meses - 1)
    while mes < 1:
        ano, mes = ano - 1, mes + 12
    try:
        with _fila_erp("/focco/mes"):
            return focco_mes.mes_a_mes(date(ano, mes, 1), hoje)
    except HTTPException:
        raise
    except Exception as exc:
        raise _erro_erp(exc)


@app.get("/focco/periodo", dependencies=PROTEGIDO)
def focco_periodo(
    de: date = Query(..., description="Primeiro dia (AAAA-MM-DD)."),
    ate: date = Query(..., description="Último dia (AAAA-MM-DD)."),
):
    """Cada nota de venda e cada título recebido no período: o detalhe do faturamento."""
    if ate < de:
        raise HTTPException(400, "'ate' antes de 'de'.")
    if (ate - de).days > 400:
        raise HTTPException(400, "Período de no máximo 400 dias.")
    try:
        with _fila_erp("/focco/periodo"):
            return focco_mes.periodo(de, ate)
    except HTTPException:
        raise
    except Exception as exc:
        raise _erro_erp(exc)

if __name__ == "__main__":
    import uvicorn

    # host fixo em 127.0.0.1: a exposição é responsabilidade do cloudflared.
    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("GATEWAY_PORT", 8000)))
