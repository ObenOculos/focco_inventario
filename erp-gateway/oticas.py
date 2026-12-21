"""
Estoque das Óticas (SSótica) — lido das exportações de produtos salvas nesta máquina.

O SSótica tem API paga, então a fonte é a planilha que a tela "Posição atual" exporta, uma
por loja (decisão de 30/11/2026). Como na Power, o gateway lê a pasta: arquivo novo basta,
sem upload nem tabela. Desde 11/12/2026 quem baixa é a tarefa agendada
`Cobranca_Estoque_SSOtica` (PROJETO_COBRANCA/scripts/ssotica/estoque_ssotica.py), que
guarda de cada loja só o par mais novo. A tela exporta só produto ATIVO: o saldo que
sobrou em cadastro inativo não entra aqui.

  exportacao-produtos-<loja>-AAAA-MM-DD_HH-MM-SS.xlsx

O saldo vem da exportação mais recente de cada loja. As duas últimas colunas trazem o
vendido e o comprado num período ESCOLHIDO NA EXPORTAÇÃO, e o período vem escrito no nome
da coluna. Por isso a mesma loja pode ter dois arquivos que se completam: um com o histórico
inteiro e outro com os últimos 30 dias. Cada um é usado pelo que sabe responder.

O que se aprendeu dos arquivos (medido em 11/12/2026, oito lojas, foto de 05/12):

  - O produto é genérico ("Armação Oben Acetato Masculino"): não há modelo nem cor, as
    colunas existem e vêm vazias. "Outra loja tem?" só pode ser respondido nesse nível.
  - A mesma coisa tem nomes diferentes: "Armação Oben Acetato Masculino", "Armação Acetato
    Masculino Oben" e "EC - ...". Ver `_chave`.
  - Estoque em branco é produto que nunca teve saldo, ou zerou: conta como zero.
  - Há erro de digitação grande o bastante para dominar a soma: ver `_suspeita`.

Cliente, CPF e venda por pessoa NÃO estão nestes arquivos e não devem entrar aqui.
"""

import os
import re
import threading
import unicodedata
from collections import Counter, defaultdict
from datetime import date, datetime
from pathlib import Path

from openpyxl import load_workbook

PASTA = Path(os.getenv(
    "OTICAS_DADOS",
    r"C:\Users\User\Documents\Projetos_Dev\PROJETO_COBRANCA\scripts\ssotica\saida\estoque"))

_RE_ARQUIVO = re.compile(
    r"^exportacao-produtos-(.+)-(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})\.xlsx$", re.I)
_RE_PERIODO = re.compile(r"^(vendas|compras) entre (\d{2})-(\d{2})-(\d{4}) e (\d{2})-(\d{2})-(\d{4})$")

# O nome do arquivo não tem acento e erra o de Quiterianópolis.
_NOMES = {
    "excellence_oticas_eusebio": "Eusébio",
    "oticas_luana_crateus": "Crateús",
    "oticas_luana_crateus_ext": "Crateús Ext",
    "oticas_luana_independencia": "Independência",
    "oticas_luana_itapipoca": "Itapipoca",
    "oticas_luana_novo_oriente": "Novo Oriente",
    "oticas_luana_poranga": "Poranga",
    "oticas_luana_quiterionopolis": "Quiterianópolis",
    "oticas_luana_quiterianopolis": "Quiterianópolis",
    "excellence_oticas_messejana": "Messejana",
    "oticas_luana_amontada": "Amontada",
}

_MARCAS = {"OBEN": "Oben", "POWER": "Power", "EXX": "Exx", "CORE": "Core"}
# Variações de escrita da mesma palavra, vistas nos cadastros.
_PALAVRAS = {"FEMININA": "FEMININO", "MASCULINA": "MASCULINO", "PARAFUSADA": "PARAFUSADO",
             "ARMACOES": "ARMACAO", "0ARMACAO": "ARMACAO", "ARM": "ARMACAO", "INF": "INFANTIL",
             "PARAFUSO": "PARAFUSADO", "MASC": "MASCULINO", "FEM": "FEMININO"}
# "EC" é prefixo de um cadastro antigo da Excellence, não outro produto.
_IGNORAR = {"EC", "DE", "E"}

# Saldo que só se explica por digitação: muito alto e quase sem venda em toda a história.
# O maior saldo plausível das oito lojas é inferior a 150.
_SALDO_ABSURDO = 200
# Óculos de R$ 80.000 existe no cadastro. O maior custo plausível fica perto de R$ 300.
_CUSTO_ABSURDO = 1000
# Acima disto o período da exportação é histórico, não venda recente.
_DIAS_VENDA_RECENTE = 62

ORDEM_GRUPOS = ["Armações", "Óculos de sol", "Acessórios"]

_cache: dict[Path, tuple[float, dict]] = {}
_trava = threading.Lock()


def _sem_acento(v) -> str:
    t = unicodedata.normalize("NFKD", str(v or ""))
    return " ".join("".join(c for c in t if not unicodedata.combining(c)).split()).lower()


def _num(v) -> float:
    if isinstance(v, bool) or v is None:
        return 0.0
    if isinstance(v, (int, float)):
        return float(v)
    try:
        return float(str(v).strip().replace(".", "").replace(",", "."))
    except ValueError:
        return 0.0


def _palavras(nome) -> list[str]:
    brutas = re.findall(r"[A-Z0-9]+", _sem_acento(nome).upper())
    return [_PALAVRAS.get(p, p) for p in brutas if p not in _IGNORAR]


def _chave(nome) -> str:
    """As palavras do nome, sem ordem nem repetição: "Armação Exx Metal Masculino Exx" e
    "Armação Metal Masculino Exx" são o mesmo produto, cadastrado duas vezes."""
    return " ".join(sorted(set(_palavras(nome))))


def _grupo(grupo) -> str | None:
    g = _sem_acento(grupo)
    if g.startswith("arma"):
        return "Armações"
    if "solar" in g:
        return "Óculos de sol"
    # Lente é sob encomenda: está no cadastro e não tem estoque.
    return None if "lente" in g else "Acessórios"


def _marca(nome, grife) -> str:
    # O nome vale mais que a Grife: há "Óculos Exx Solar" com grife "Diversos".
    for p in _palavras(nome):
        if p in _MARCAS:
            return _MARCAS[p]
    g = " ".join(str(grife or "").split())
    return g if g and _sem_acento(g) not in ("access", "diversos", "armacoes diversas") else "Outras"


def _ler(arquivo: Path) -> dict:
    """Uma exportação já interpretada; relida só quando o arquivo muda."""
    mtime = arquivo.stat().st_mtime
    with _trava:
        guardado = _cache.get(arquivo)
        if guardado and guardado[0] == mtime:
            return guardado[1]
    wb = load_workbook(arquivo, read_only=True, data_only=True)
    try:
        linhas = list(wb.worksheets[0].iter_rows(values_only=True))
    finally:
        wb.close()

    cab = {_sem_acento(c): i for i, c in enumerate(linhas[0])} if linhas else {}
    falta = [c for c in ("descricao", "grupo", "estoque atual", "preco de custo") if c not in cab]
    if falta:
        raise ValueError(f"'{arquivo.name}' não tem a coluna {', '.join(falta)}")
    periodo, col_mov = None, {}
    for nome, i in cab.items():
        m = _RE_PERIODO.match(nome)
        if m:
            col_mov[m[1]] = i
            periodo = (date(int(m[4]), int(m[3]), int(m[2])), date(int(m[7]), int(m[6]), int(m[5])))

    itens = []
    for l in linhas[1:]:
        nome = " ".join(str(l[cab["descricao"]] or "").split())
        grupo = _grupo(l[cab["grupo"]])
        if not nome or grupo is None:
            continue
        itens.append({
            "nome": nome, "chave": _chave(nome), "grupo": grupo,
            "marca": _marca(nome, l[cab["grife"]] if "grife" in cab else None),
            "saldo": _num(l[cab["estoque atual"]]), "custo": _num(l[cab["preco de custo"]]),
            "vendeu": _num(l[col_mov["vendas"]]) if "vendas" in col_mov else 0.0,
            "comprou": _num(l[col_mov["compras"]]) if "compras" in col_mov else 0.0,
        })
    lido = {"itens": itens, "periodo": periodo}
    with _trava:
        _cache[arquivo] = (mtime, lido)
    return lido


def _arquivos() -> dict[str, list[tuple[datetime, Path]]]:
    """Exportações por loja, a mais recente primeiro."""
    por: dict[str, list[tuple[datetime, Path]]] = defaultdict(list)
    if not PASTA.is_dir():
        return por
    for f in PASTA.iterdir():
        m = _RE_ARQUIVO.match(f.name)
        if m:
            quando = datetime.fromisoformat(f"{m[2]}T{m[3]}:{m[4]}:{m[5]}")
            por[m[1].lower()].append((quando, f))
    for lista in por.values():
        lista.sort(reverse=True)
    return por


def _dias(periodo) -> int:
    return (periodo[1] - periodo[0]).days + 1


def _suspeita(saldo: float, vendeu: float) -> bool:
    return saldo >= _SALDO_ABSURDO and vendeu < saldo / 10


def resumo() -> dict | None:
    """Saldo de cada loja e cada produto em todas elas. `None` sem nenhuma exportação."""
    arquivos = _arquivos()
    if not arquivos:
        return None

    lojas, a_conferir = [], []
    produtos: dict[str, dict] = {}
    nomes: dict[str, Counter] = defaultdict(Counter)
    periodos = []

    for codigo, lista in arquivos.items():
        nome_loja = _NOMES.get(codigo, codigo.replace("oticas_luana_", "").replace("_", " ").title())
        lidos = [(quando, _ler(f)) for quando, f in lista]
        foto, atual = lidos[0]
        # O histórico diz se o produto já girou; a venda recente diz o que repor.
        com_periodo = [x for _, x in lidos if x["periodo"]]
        historico = max(com_periodo, key=lambda x: _dias(x["periodo"]), default=atual)
        recente = next((x for x in com_periodo if _dias(x["periodo"]) <= _DIAS_VENDA_RECENTE), None)

        acum: dict[str, dict] = defaultdict(
            lambda: {"saldo": 0.0, "negativo": 0.0, "custo": 0.0, "vendeu": 0.0, "comprou": 0.0,
                     "venda": 0.0})
        for x in historico["itens"]:
            acum[x["chave"]]["vendeu"] += x["vendeu"]
            acum[x["chave"]]["comprou"] += x["comprou"]
        for x in (recente["itens"] if recente else []):
            acum[x["chave"]]["venda"] += x["vendeu"]

        loja = {"codigo": codigo, "nome": nome_loja, "foto": foto.isoformat(timespec="minutes"),
                "unidades": 0.0, "custo": 0.0, "sem_custo": 0.0, "negativas": 0.0,
                "tem_venda_recente": recente is not None}
        for x in atual["itens"]:
            c = acum[x["chave"]]
            nomes[x["chave"]][x["nome"]] += 1
            p = produtos.setdefault(x["chave"], {"grupo": x["grupo"], "marca": x["marca"], "lojas": {}})
            p["lojas"].setdefault(codigo, c)
            saldo = x["saldo"]
            if _suspeita(saldo, c["vendeu"]):
                a_conferir.append({"loja": nome_loja, "produto": x["nome"], "motivo": "saldo",
                                   "saldo": saldo, "vendeu": c["vendeu"], "comprou": c["comprou"],
                                   "custo": x["custo"]})
                continue
            if saldo < 0:
                c["negativo"] += saldo
                loja["negativas"] -= saldo
                a_conferir.append({"loja": nome_loja, "produto": x["nome"], "motivo": "negativo",
                                   "saldo": saldo, "vendeu": c["vendeu"], "comprou": c["comprou"],
                                   "custo": x["custo"]})
                continue
            c["saldo"] += saldo
            loja["unidades"] += saldo
            if x["custo"] >= _CUSTO_ABSURDO:
                if saldo > 0:
                    a_conferir.append({"loja": nome_loja, "produto": x["nome"], "motivo": "custo",
                                       "saldo": saldo, "vendeu": c["vendeu"], "comprou": c["comprou"],
                                       "custo": x["custo"]})
                loja["sem_custo"] += saldo
            elif x["custo"] <= 0:
                loja["sem_custo"] += saldo
            else:
                c["custo"] += saldo * x["custo"]
                loja["custo"] += saldo * x["custo"]
        # Amontada existe no SSótica com quatro cadastros e nenhum movimento: não é loja a mostrar.
        if any(x["saldo"] for x in atual["itens"]) or any(x["vendeu"] for x in historico["itens"]):
            lojas.append(loja)
            if recente:
                periodos.append(recente["periodo"])

    lista_produtos = []
    for chave, p in produtos.items():
        por_loja = {
            # `custo` da loja (saldo positivo × custo do cadastro dela): o custo unitário muda de
            # loja para loja, e o estoque por loja × categoria (pedido do Fábio, 21/12) precisa dele.
            # `negativo` à parte: o total da loja soma só o positivo (o negativo vai em
            # `negativas`), e a categoria precisa da mesma conta para fechar com ele.
            cod: {"saldo": c["saldo"] + c["negativo"], "vendeu": c["vendeu"], "venda": c["venda"],
                  "custo": c["custo"], "negativo": c["negativo"]}
            for cod, c in p["lojas"].items() if c["saldo"] or c["negativo"] or c["vendeu"] or c["venda"]
        }
        if not por_loja:
            continue  # cadastro que nunca teve estoque nem venda
        lista_produtos.append({
            "codigo": chave, "nome": nomes[chave].most_common(1)[0][0], "grupo": p["grupo"],
            "marca": p["marca"], "custo": sum(c["custo"] for c in p["lojas"].values()),
            "unidades": sum(c["saldo"] for c in p["lojas"].values()), "lojas": por_loja})
    lista_produtos.sort(key=lambda p: (-p["unidades"], p["nome"]))
    lojas.sort(key=lambda l: -l["unidades"])

    grupos = [{"grupo": g,
               "unidades": sum(p["unidades"] for p in lista_produtos if p["grupo"] == g),
               "custo": sum(p["custo"] for p in lista_produtos if p["grupo"] == g)}
              for g in ORDEM_GRUPOS]
    return {
        # A mais ANTIGA das fotos: é ela que limita o que a soma das lojas quer dizer.
        "foto": min(l["foto"] for l in lojas),
        "unidades": sum(l["unidades"] for l in lojas),
        "custo": sum(l["custo"] for l in lojas),
        "sem_custo": sum(l["sem_custo"] for l in lojas),
        "grupos": grupos,
        "lojas": lojas,
        # Só quando TODAS as lojas têm: comparar loja com venda e loja sem venda sugeriria
        # tirar peça justamente de quem não informou.
        "periodo_venda": (
            {"de": min(p[0] for p in periodos).isoformat(), "ate": max(p[1] for p in periodos).isoformat()}
            if periodos and len(periodos) == len(lojas) else None),
        "produtos": lista_produtos,
        "a_conferir": sorted(a_conferir, key=lambda x: -x["saldo"]),
    }
