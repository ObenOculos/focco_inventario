"""
Movimento mensal do estoque das Óticas: unidades que entraram (compra) e saíram (venda) de
cada loja em cada mês. Pedido do Fábio para o ChatGPT (21/12/2026).

A fonte é a mesma exportação da tela "Posição atual" que dá o saldo (ver `oticas.py`),
baixada com o período de UM mês pela tarefa `Cobranca_Estoque_SSOtica`
(PROJETO_COBRANCA/scripts/ssotica/estoque_ssotica.py):

  <pasta do estoque>/mensal/<loja>/AAAA-MM.xlsx   (+ AAAA-MM.parcial no mês corrente)

O que estes números NÃO são, e por que o conector tem de dizer isso:

  - O "Estoque Atual" desses arquivos é o do dia do download, não o do fim do mês: não há
    saldo de abertura nem de fechamento aqui, só o fluxo.
  - A tela lista só produto ATIVO que controla estoque: venda de cadastro inativado some.
  - Transferência entre lojas e acerto de inventário não aparecem como compra nem venda,
    então entrou − saiu não fecha com a variação do saldo.
  - Custo = unidades × preço de custo de HOJE no cadastro (o arquivo não tem o da época).
    Custo de digitação absurda (acima de `oticas._CUSTO_ABSURDO`) fica fora da soma em R$ e é
    contado em `sem_custo`.
  - Quantidade de digitação absurda (um produto com `oticas._SALDO_ABSURDO` unidades ou mais
    num mês) fica fora da soma e vai listada em `fora_da_soma`. Caso real: Messejana, 07/2026,
    3.929 "Armação Oben Acetato Masculino" compradas de uma vez — o mesmo erro de cadastro
    que infla o saldo dela; sozinho seria 95% de tudo o que entrou nas lojas no ano.
"""
from collections import defaultdict
from datetime import date

import oticas

PASTA = oticas.PASTA / "mensal"
# Sem venda nem estoque: também fica fora da tela das Óticas.
_FORA = {"Amontada"}


def _vazio() -> dict:
    return {"entrou": 0.0, "saiu": 0.0, "custo_entrou": 0.0, "custo_saiu": 0.0}


def _somar(alvo: dict, entrou: float, saiu: float, custo: float | None) -> None:
    alvo["entrou"] += entrou
    alvo["saiu"] += saiu
    if custo is not None:
        alvo["custo_entrou"] += entrou * custo
        alvo["custo_saiu"] += saiu * custo


def _fechar(d: dict) -> dict:
    return {"entrou": round(d["entrou"]), "saiu": round(d["saiu"]),
            "custo_entrou": round(d["custo_entrou"], 2), "custo_saiu": round(d["custo_saiu"], 2)}


def movimento() -> dict | None:
    """Meses (mais antigo primeiro) com o fluxo de cada loja, por grupo e por marca."""
    if not PASTA.is_dir():
        return None
    # mes -> loja -> {"total", "grupos", "marcas", "sem_custo", "ate"}
    meses: dict[str, dict[str, dict]] = defaultdict(dict)
    for dir_loja in PASTA.iterdir():
        loja = oticas._NOMES.get(dir_loja.name.lower()) if dir_loja.is_dir() else None
        if not loja or loja in _FORA:
            continue
        for arquivo in dir_loja.glob("????-??.xlsx"):
            mes = arquivo.stem
            lido = oticas._ler(arquivo)
            total, grupos, marcas = _vazio(), defaultdict(_vazio), defaultdict(_vazio)
            sem_custo, fora = 0, []
            for it in lido["itens"]:
                entrou, saiu = it["comprou"], it["vendeu"]
                if not entrou and not saiu:
                    continue
                if max(entrou, saiu) >= oticas._SALDO_ABSURDO:
                    fora.append({"produto": it["nome"], "entrou": round(entrou), "saiu": round(saiu)})
                    continue
                custo = it["custo"] if 0 < it["custo"] <= oticas._CUSTO_ABSURDO else None
                if custo is None:
                    sem_custo += 1
                for alvo in (total, grupos[it["grupo"]], marcas[it["marca"]]):
                    _somar(alvo, entrou, saiu, custo)
            periodo = lido["periodo"]
            meses[mes][loja] = {
                "loja": loja,
                "ate": periodo[1].isoformat() if periodo else None,
                **_fechar(total),
                "grupos": [{"grupo": g, **_fechar(grupos[g])}
                           for g in oticas.ORDEM_GRUPOS if g in grupos],
                "marcas": sorted(({"marca": m, **_fechar(v)} for m, v in marcas.items()),
                                 key=lambda x: -(x["entrou"] + x["saiu"])),
                "sem_custo": sem_custo,
                "fora_da_soma": fora,
            }
    if not meses:
        return None

    hoje = date.today()
    saida = []
    for mes in sorted(meses):
        lojas = sorted(meses[mes].values(), key=lambda x: x["loja"])
        corrente = mes == f"{hoje:%Y-%m}"
        saida.append({
            "mes": mes,
            "parcial": corrente,
            "ate": max((l["ate"] for l in lojas if l["ate"]), default=None),
            "lojas": lojas,
            **_fechar({k: sum(l[k] for l in lojas)
                       for k in ("entrou", "saiu", "custo_entrou", "custo_saiu")}),
        })
    return {"meses": saida, "lojas": sorted({l["loja"] for m in saida for l in m["lojas"]})}


def lancamentos_absurdos() -> dict[tuple[str, str], list[dict]]:
    """(loja, produto) -> meses com lançamento absurdo, para "Cadastros a conferir" dizer
    QUANDO o erro entrou. Mesma regra que tira o lançamento do movimento mensal."""
    dados = movimento()
    saida: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for m in (dados or {}).get("meses", []):
        for l in m["lojas"]:
            for x in l["fora_da_soma"]:
                saida[(l["loja"], x["produto"])].append(
                    {"mes": m["mes"], "entrou": x["entrou"], "saiu": x["saiu"]})
    return saida


def ultima_venda() -> dict[str, dict[str, str]]:
    """Mês ('AAAA-MM') da última venda de cada produto em cada loja: {loja: {chave: mês}}.

    Para o estoque parado (Fábio, 22/12/2026, ponto 6): o SSótica não dá a data da venda por
    produto, mas a exportação mensal dá quanto cada produto vendeu em cada mês. A precisão é o
    MÊS, e só alcança os meses já baixados — antes disso a venda é "desconhecida", não "nunca".
    A chave da loja é a mesma do `/oticas/estoque` (o nome da pasta).
    """
    saida: dict[str, dict[str, str]] = {}
    if not PASTA.is_dir():
        return saida
    for dir_loja in PASTA.iterdir():
        codigo = dir_loja.name.lower()
        if not dir_loja.is_dir() or codigo not in oticas._NOMES:
            continue
        ultimas = saida.setdefault(codigo, {})
        for arquivo in sorted(dir_loja.glob("????-??.xlsx")):
            mes = arquivo.stem
            for it in oticas._ler(arquivo)["itens"]:
                if it["vendeu"] > 0 and mes > ultimas.get(it["chave"], ""):
                    ultimas[it["chave"]] = mes
    return saida


def primeiro_mes() -> str | None:
    """O mês mais antigo baixado: antes dele, 'sem venda' quer dizer 'não sabemos'."""
    if not PASTA.is_dir():
        return None
    meses = [a.stem for d in PASTA.iterdir() if d.is_dir() for a in d.glob("????-??.xlsx")]
    return min(meses) if meses else None
