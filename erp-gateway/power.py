"""
Estoque da Power (Microbit) — lido das planilhas que o robô salva nesta máquina.

POR QUE PLANILHA E NÃO BANCO: o Microbit é um FoxPro local, sem acesso de rede nem
consulta direta. O que sai dele é o Excel que o próprio sistema gera
(`Dados_Power_Microbit\\robo\\*.ps1` opera as telas e copia o arquivo). O gateway já
roda nesta máquina, então ler a pasta aqui dispensa upload, tabela e sincronização:
o robô salva o arquivo, a próxima consulta já enxerga.

Os três relatórios (decisão de 07/12/2026, ver `ANOTACOES_POWER.md` na pasta):

  ESTOQUE_AAAA-MM-DD.XLSX      saldo por grau (E → 4 → E). Foto, não fluxo.
  MOV_ENTRADAS_*.XLSX          entradas por item com custo (F → 4 → Data, "+").
  MOV_SAIDAS_AAAA-MM.XLSX      saídas por item e grau (F → 4 → Data, "-").

E o cadastro, que só muda quando criam produto novo:

  PRODUTOS_AAAA-MM-DD.XLSX     cadastro de produtos (D → 4 → N → 0 a 9999).

A AVALIACAO_AAAA-MM.XLSX não serve para contar lente: ela soma serviço (montagem,
surfaçagem) com lente, e serviço é quase dois terços das unidades vendidas.

O QUE NÃO SE ESCONDE (pedido do Erick): grau com saldo negativo, unidade sem custo e
mês sem entrada lançada. O resumo devolve os três; a tela decide como mostrar, mas
nada é filtrado aqui.
"""

import os
import re
import threading
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from math import ceil
from pathlib import Path

from openpyxl import load_workbook

PASTA = Path(os.getenv("POWER_DADOS", r"C:\Users\User\Documents\Dados_Power_Microbit"))

# Colunas, conferidas nos arquivos de dez/2026. O cabeçalho do Microbit tem 4 linhas
# (data, empresa, título, vazia) antes da linha de nomes — por isso a busca pela
# linha de nomes em vez de um número fixo.
_EST = {"codigo": 0, "produto": 1, "grau": 2, "descricao": 3, "estoque": 4}
_MOV = {"registro": 0, "codigo": 1, "grupo": 4, "produto": 6, "data": 10, "documento": 11, "quant": 12,
        "quant_saida": 13, "tipo": 14, "custo_total": 16}

# Grupos do Microbit que são trabalho de laboratório, não mercadoria: SV = montagem e
# surfaçagem, SX = coloração. Saem no mesmo relatório de saídas que as lentes.
_SERVICOS = {"SV", "SX"}

_RE_PRODUTOS = re.compile(r"^PRODUTOS_(\d{4}-\d{2}-\d{2})\.XLSX$", re.I)
_RE_ESTOQUE = re.compile(r"^ESTOQUE_(\d{4}-\d{2}-\d{2})\.XLSX$", re.I)
# MOV_ENTRADAS_2026-11.XLSX, MOV_ENTRADAS_2026-01_a_11.XLSX, ..._tirado_2026-12-07.XLSX
# e o marcador MOV_ENTRADAS_2026-12.VAZIO (mês em que o Microbit respondeu "não
# existem lançamentos" — sem ele, mês vazio e mês não extraído seriam iguais).
_RE_MOV = re.compile(r"^MOV_ENTRADAS_(\d{4})-(\d{2})(?:_a_(\d{2}))?.*\.(XLSX|VAZIO)$", re.I)

_RE_SAIDAS = re.compile(r"^MOV_SAIDAS_(\d{4}-\d{2})\.XLSX$", re.I)

# Grupo pela primeira palavra da descrição. É o vocabulário do próprio Microbit:
# "LT VS ..."/"VS ..."/"BL VS ..." = visão simples, "MF ..." = multifocal,
# "BF ..." = bifocal. Qualquer outra sigla cai em visão simples, que é o grosso.
_GRUPOS = {"MF": "Multifocal", "BF": "Bifocal"}
_GRUPO_PADRAO = "Visão simples"
ORDEM_GRUPOS = ["Visão simples", "Multifocal", "Bifocal"]

_cache: dict[Path, tuple[float, list[tuple]]] = {}
_trava = threading.Lock()


def _linhas(arquivo: Path) -> list[tuple]:
    """Lê a planilha uma vez por versão do arquivo.

    O ESTOQUE tem 25 mil linhas e leva alguns segundos no openpyxl; a chave do cache
    é a data de modificação, então o robô sobrescrever o arquivo já invalida.
    """
    mtime = arquivo.stat().st_mtime
    with _trava:
        guardado = _cache.get(arquivo)
        if guardado and guardado[0] == mtime:
            return guardado[1]
    wb = load_workbook(arquivo, read_only=True, data_only=True)
    try:
        planilha = wb.active
        if planilha is None:
            raise ValueError(f"'{arquivo.name}' não tem planilha ativa")
        linhas = list(planilha.iter_rows(values_only=True))
    finally:
        wb.close()
    with _trava:
        _cache[arquivo] = (mtime, linhas)
    return linhas


def _gerado_em(linhas: list[tuple]) -> str | None:
    """Data e hora em que o Microbit gerou o arquivo: A1 (data) e a última coluna (hora)."""
    if not linhas or not isinstance(linhas[0][0], datetime):
        return None
    dia = linhas[0][0].date()
    hora = next((c for c in reversed(linhas[0]) if isinstance(c, time)), time(0))
    return datetime.combine(dia, hora).isoformat(timespec="minutes")


def _num(v) -> float | None:
    # Célula vazia do Microbit vem como texto de espaços, não como None.
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _grupo(descricao) -> str:
    palavras = str(descricao or "").split()
    return _GRUPOS.get(palavras[0].upper(), _GRUPO_PADRAO) if palavras else _GRUPO_PADRAO


# O "código do grau" é a chave de tudo: o que vem ANTES do primeiro sinal identifica a
# lente, o resto é o grau. O PRODUTO do Microbit não serve de lente, porque parte a mesma
# lente em até três produtos por faixa de cilíndrico ("02" = produtos 2, 3 e 4).
#   "02+275-375"    visão simples: esférico +2,75 e cilíndrico −3,75
#   "07+100+175E"   multifocal/bifocal: base (ou longe) 1,00, adição 1,75, olho esquerdo
#   "22/400"        bloco: só a base, 4,00
_RE_GRAU = re.compile(r"^([A-Z0-9]+)([+-]\d+)([+-]\d+)?([DE])?$")
_RE_BASE = re.compile(r"^([A-Z0-9]+)/(\d+)$")

_MATERIAIS = [("1.74", "1.74"), ("1.67", "1.67"), ("1.61", "1.61"), ("1.59", "Policarbonato 1.59"),
              ("POLI", "Policarbonato 1.59"), ("CR-39", "CR-39"), ("1.56", "1.56"),
              ("ORMA", "Orma"), ("1.50", "1.50")]


def _codigo(v) -> str:
    # Número nos códigos só de dígitos, texto com espaços nos demais ("AX0260       ").
    return str(v if v is not None else "").strip()


def _ler_grau(codigo_grau) -> tuple[str, float, float | None, str | None, bool] | None:
    """(lente, a, b, olho, é bloco). None se o Microbit inventar um formato novo."""
    g = _codigo(codigo_grau)
    if m := _RE_GRAU.match(g):
        b = int(m.group(3)) / 100 if m.group(3) else None
        return m.group(1), int(m.group(2)) / 100, b, m.group(4), False
    if m := _RE_BASE.match(g):
        return m.group(1), int(m.group(2)) / 100, None, None, True
    return None


def _nome_da_lente(descricao) -> str:
    """A descrição sem o grau, o diâmetro e a sigla de tipo (que a tela mostra à parte)."""
    nome = re.split(r"\s+\d+\s*mm|\s+BASE\b|\s+LG[+-]", str(descricao or "").strip())[0]
    return re.sub(r"^(?:(?:LT|BL|VS|MF|BF)\s+)+", "", nome)


def _material(nome: str) -> str | None:
    return next((rotulo for chave, rotulo in _MATERIAIS if chave in nome), None)


def _tratamento(nome: str) -> str | None:
    """Só o que o nome diz. Sem palavra conhecida devolve None: "não informado" é mais
    honesto do que chamar de incolor."""
    palavras = set(nome.split())
    achados = []
    if palavras & {"FOTO", "TRANSITIONS", "TRANS", "TRANSITIO", "G8", "ACLIMATES"}:
        achados.append("Foto")
    if "BLUE" in palavras:
        achados.append("Blue")
    if palavras & {"AR", "ANTIRREFLEXO"}:
        achados.append("Antirreflexo")
    if not achados and "INCOLOR" in palavras:
        achados.append("Incolor")
    return " + ".join(achados) or None


def _mais_recente(formato: re.Pattern) -> Path | None:
    achados = [(m.group(1), p) for p in PASTA.glob("*.XLSX") if (m := formato.match(p.name))]
    return max(achados)[1] if achados else None


def _estoque_mais_recente() -> Path | None:
    return _mais_recente(_RE_ESTOQUE)


def _descricoes_do_cadastro() -> dict[str, str]:
    """Produto → descrição do cadastro, que diz o material quando o nome do estoque não diz
    ("MULTIFOCAL FOTO" é "CR-39 Fotossensivel" lá). Vazio se a planilha não foi tirada."""
    arq = _mais_recente(_RE_PRODUTOS)
    if arq is None:
        return {}
    return {_codigo(r[0]): _codigo(r[2]).upper() for r in _linhas(arq)
            if len(r) > 2 and isinstance(r[0], int)}


def _entradas() -> tuple[dict[int, tuple], set[str]]:
    """Todas as linhas de entrada, sem repetição, e os meses que os arquivos cobrem.

    Os arquivos se sobrepõem (o do ano e o de novembro tirado de novo trazem as mesmas
    notas): REGISTRO é o número do lançamento no Microbit e serve de chave única.
    """
    registros: dict[int, tuple] = {}
    meses: set[str] = set()
    for arq in PASTA.glob("MOV_ENTRADAS_*"):
        m = _RE_MOV.match(arq.name)
        if not m:
            continue
        ano, de, ate = int(m.group(1)), int(m.group(2)), int(m.group(3) or m.group(2))
        meses.update(f"{ano}-{mes:02d}" for mes in range(de, ate + 1))
        if m.group(4).upper() == "VAZIO":
            continue
        for r in _linhas(arq):
            if len(r) > _MOV["custo_total"] and isinstance(r[_MOV["registro"]], int) \
                    and _num(r[_MOV["quant"]]) is not None:
                registros[r[_MOV["registro"]]] = r
    return registros, meses


def _saidas() -> tuple[dict[int, tuple], set[str]]:
    """Todas as linhas de saída (venda, quebra, acerto; lente e serviço) e os meses cobertos."""
    registros: dict[int, tuple] = {}
    meses: set[str] = set()
    for arq in PASTA.glob("MOV_SAIDAS_*.XLSX"):
        m = _RE_SAIDAS.match(arq.name)
        if not m:
            continue
        meses.add(m.group(1))
        for r in _linhas(arq):
            if len(r) > _MOV["custo_total"] and isinstance(r[_MOV["registro"]], int) \
                    and _num(r[_MOV["quant_saida"]]) is not None:
                registros[r[_MOV["registro"]]] = r
    return registros, meses


def _e_venda_de_lente(r: tuple) -> bool:
    return r[_MOV["tipo"]] == "V" and _codigo(r[_MOV["grupo"]]) not in _SERVICOS \
        and isinstance(r[_MOV["data"]], datetime)


def _mes_de(r: tuple) -> str:
    return r[_MOV["data"]].strftime("%Y-%m")


# Respostas do Fábio em 10/12/2026: quer 15 dias de venda em estoque, e a lente leva uma
# semana para chegar depois do pedido. A MÉDIA continua medida em 30 dias, porque em 15 a
# maioria dos graus vende uma vez ou nenhuma e o alvo viraria sorteio.
DIAS_DE_VENDA = 30
DIAS_DE_ESTOQUE = 15
DIAS_PARA_CHEGAR = 7


def _alvo(venda30: float) -> int:
    """Quantas lentes do grau cobrem os dias de estoque. Arredonda para cima."""
    return ceil(venda30 * DIAS_DE_ESTOQUE / DIAS_DE_VENDA)


def _repor_em_pares(graus: list[list]) -> None:
    """Acrescenta a cada grau quantas lentes repor, sempre fechando pares (Fábio, 10/12/2026).

    Sem olho, o par são duas lentes do mesmo grau: arredonda para número par. Com olho, o
    par é um direito e um esquerdo da mesma base e adição: os dois repõem a necessidade do
    que está pior, mesmo que o outro ainda tenha saldo.
    """
    falta = {id(g): max(g[7] - max(g[4], 0), 0) for g in graus}
    pior: dict[tuple, int] = defaultdict(int)
    for g in graus:
        pior[(g[1], g[2])] = max(pior[(g[1], g[2])], falta[id(g)])
    for g in graus:
        n = falta[id(g)]
        g.append(int(pior[(g[1], g[2])] if g[3] else n + n % 2))


def _por_lente(linhas_estoque: list[tuple], saidas: dict[int, tuple], ate: date) -> dict:
    """Saldo, venda e reposição por lente e por grau.

    O Microbit não tem mínimo cadastrado (todos zerados), então o mínimo sai da venda: ver
    `_alvo`. Saldo negativo conta como zero na
    reposição: somá-lo pediria de novo a lente que provavelmente só não teve entrada lançada.
    """
    de = ate - timedelta(days=DIAS_DE_VENDA - 1)
    venda30: dict[str, float] = defaultdict(float)
    venda_ano: dict[str, float] = defaultdict(float)
    for r in saidas.values():
        if not _e_venda_de_lente(r):
            continue
        dia = r[_MOV["data"]].date()
        if dia.year == ate.year:
            venda_ano[_codigo(r[_MOV["codigo"]])] += r[_MOV["quant_saida"]]
        if de <= dia <= ate:
            venda30[_codigo(r[_MOV["codigo"]])] += r[_MOV["quant_saida"]]

    lentes: dict[str, dict] = {}
    parados: dict[tuple, list] = {}
    produtos: dict[str, Counter] = defaultdict(Counter)
    ilegiveis = 0
    for r in linhas_estoque:
        saldo = _num(r[_EST["estoque"]]) if len(r) > _EST["estoque"] else None
        if saldo is None or r[_EST["produto"]] in (None, ""):
            continue
        grau = _ler_grau(r[_EST["grau"]])
        if grau is None:
            ilegiveis += 1
            continue
        chave, a, b, olho, bloco = grau
        lente = lentes.get(chave)
        if lente is None:
            nome = _nome_da_lente(r[_EST["descricao"]])
            lente = lentes[chave] = {
                "codigo": chave, "nome": nome, "grupo": _grupo(r[_EST["descricao"]]),
                "bloco": bloco, "material": _material(nome),
                "tratamento": _tratamento(nome),
                "unidades": 0, "vendeu30": 0, "vendeu_ano": 0, "negativos": 0,
                "zerados": 0, "acabando": 0, "repor": 0, "graus": [],
            }
        produtos[chave][_codigo(r[_EST["produto"]])] += 1
        cod = _codigo(r[_EST["codigo"]])
        v30, ano = venda30.get(cod, 0), venda_ano.get(cod, 0)
        # Quatro em cada cinco graus nunca tiveram saldo nem venda; mandá-los só pesaria.
        if not saldo and not ano and not v30:
            if olho:
                parados[(chave, a, b)] = [cod, a, b, olho, saldo, v30, ano, 0]
            continue
        lente["unidades"] += max(saldo, 0)
        lente["vendeu30"] += v30
        lente["vendeu_ano"] += ano
        lente["negativos"] += saldo < 0
        if v30 > 0:
            lente["zerados"] += saldo <= 0
            lente["acabando"] += 0 < saldo < _alvo(v30)
        lente["graus"].append([cod, a, b, olho, saldo, v30, ano, _alvo(v30)])

    # O outro olho de um grau que vende entra mesmo zerado: sem ele o par ficaria pela metade.
    for (chave, a, b), grau in parados.items():
        if any(g[1] == a and g[2] == b and g[5] > 0 for g in lentes[chave]["graus"]):
            lentes[chave]["graus"].append(grau)
    cadastro = _descricoes_do_cadastro()
    for lente in lentes.values():
        # O produto com mais graus: há grau solto cadastrado no produto errado (um da "01",
        # que é CR-39, está no produto 22, que é 1.67).
        descricao = cadastro.get(produtos[lente["codigo"]].most_common(1)[0][0], "")
        lente["material"] = lente["material"] or _material(descricao)
        lente["tratamento"] = lente["tratamento"] or _tratamento(descricao)
        _repor_em_pares(lente["graus"])
        lente["repor"] = sum(g[8] for g in lente["graus"])

    return {
        "de": de.isoformat(),
        "ate": ate.isoformat(),
        "dias_de_estoque": DIAS_DE_ESTOQUE,
        "dias_para_chegar": DIAS_PARA_CHEGAR,
        "graus_ilegiveis": ilegiveis,
        "lentes": sorted(lentes.values(), key=lambda x: (-x["vendeu30"], -x["unidades"], x["nome"])),
    }


def _meses_do_ano(ano: int, entradas: dict, meses_e: set[str], saidas: dict, meses_s: set[str]):
    """Compradas × vendidas, mês a mês. null = mês sem arquivo, que não é o mesmo que zero."""
    compradas: dict[str, float] = defaultdict(float)
    vendidas: dict[str, float] = defaultdict(float)
    for r in entradas.values():
        if r[_MOV["tipo"]] == "C" and isinstance(r[_MOV["data"]], datetime):
            compradas[_mes_de(r)] += r[_MOV["quant"]]
    for r in saidas.values():
        if _e_venda_de_lente(r):
            vendidas[_mes_de(r)] += r[_MOV["quant_saida"]]
    return [{"mes": m,
             "compradas": compradas.get(m, 0) if m in meses_e else None,
             "vendidas": vendidas.get(m, 0) if m in meses_s else None}
            for m in sorted(meses_e | meses_s) if m.startswith(f"{ano}-")]


# Letras da coluna "M" do Microbit. Só as vistas nos arquivos de 2026; outra qualquer
# aparece na tela com a própria letra, em vez de ganhar um nome inventado.
_TIPOS = {"C": "Compra", "V": "Venda", "I": "Acerto de inventário", "Q": "Quebra"}


def extrato(codigo: str) -> dict | None:
    """Movimentos de um grau, do mais novo ao mais antigo, com o saldo depois de cada um.

    O Microbit exporta o saldo de hoje, não o histórico: o saldo de cada linha é refeito
    de trás para frente a partir dele. Por isso a conta SEMPRE fecha no saldo atual, e um
    lançamento que falta aparece como saldo inicial estranho, não como diferença.
    """
    arq = _estoque_mais_recente()
    if arq is None:
        return None
    atual = next((r for r in _linhas(arq)
                  if len(r) > _EST["estoque"] and _codigo(r[_EST["codigo"]]) == codigo
                  and _num(r[_EST["estoque"]]) is not None), None)
    if atual is None:
        return None
    entradas, meses_e = _entradas()
    saidas, meses_s = _saidas()
    movs = []
    for registros, coluna, sinal in ((entradas, "quant", 1), (saidas, "quant_saida", -1)):
        for reg, r in registros.items():
            if _codigo(r[_MOV["codigo"]]) == codigo and isinstance(r[_MOV["data"]], datetime):
                movs.append((r[_MOV["data"]], reg, _codigo(r[_MOV["tipo"]]),
                             _codigo(r[_MOV["documento"]]), sinal * r[_MOV[coluna]]))
    movs.sort(key=lambda m: (m[0], m[1]), reverse=True)

    saldo = _num(atual[_EST["estoque"]]) or 0
    lista = []
    for data, reg, tipo, doc, q in movs:
        lista.append({"registro": reg, "data": data.date().isoformat(),
                      "movimento": _TIPOS.get(tipo, tipo or "Sem tipo"),
                      "documento": doc, "quantidade": q, "saldo": saldo})
        saldo -= q
    cobertos = meses_e & meses_s
    return {"codigo": codigo, "descricao": _codigo(atual[_EST["descricao"]]),
            "saldo_atual": _num(atual[_EST["estoque"]]), "saldo_inicial": saldo,
            "desde": min(cobertos) if cobertos else None, "movimentos": lista}


def resumo() -> dict | None:
    """Resumo do estoque da Power para a Visão geral. None = não há planilha de estoque."""
    arq = _estoque_mais_recente()
    if arq is None:
        return None
    linhas = _linhas(arq)
    i_nomes = next(i for i, r in enumerate(linhas) if r and r[_EST["produto"]] == "PRODUTO")

    registros, meses_cobertos = _entradas()
    saidas, meses_saidas = _saidas()

    # Custo = custo médio de ENTRADA por produto (soma do custo ÷ soma das unidades).
    # Por produto e não por grau: por grau só 33% do estoque tem entrada; por produto,
    # 94%. O Microbit não guarda custo no cadastro de estoque.
    acum: dict = defaultdict(lambda: [0.0, 0.0])
    for r in registros.values():
        q, c = _num(r[_MOV["quant"]]), _num(r[_MOV["custo_total"]])
        if q and q > 0 and c is not None:
            acum[r[_MOV["produto"]]][0] += q
            acum[r[_MOV["produto"]]][1] += c
    custo_medio = {p: c / q for p, (q, c) in acum.items() if q > 0}

    grupos = {g: {"grupo": g, "unidades": 0, "custo": 0.0, "unidades_sem_custo": 0,
                  "graus_negativos": 0, "unidades_negativas": 0} for g in ORDEM_GRUPOS}
    for r in linhas[i_nomes + 1:]:
        if len(r) <= _EST["estoque"] or r[_EST["produto"]] in (None, ""):
            continue
        q = _num(r[_EST["estoque"]])
        if not q:
            continue
        g = grupos[_grupo(r[_EST["descricao"]])]
        if q < 0:
            g["graus_negativos"] += 1
            g["unidades_negativas"] += q
            continue
        g["unidades"] += q
        cm = custo_medio.get(r[_EST["produto"]])
        if cm is None:
            g["unidades_sem_custo"] += q
        else:
            g["custo"] += q * cm

    lista = list(grupos.values())
    gerado = _gerado_em(linhas)

    hoje = date.fromisoformat(gerado[:10]) if gerado else date.today()
    meses = _meses_do_ano(hoje.year, registros, meses_cobertos, saidas, meses_saidas)
    venda = _por_lente(linhas[i_nomes + 1:], saidas, hoje)
    # A janela de 30 dias pega até dois meses; sem um dos arquivos a venda sairia menor
    # com cara de certa.
    venda["completa"] = {venda["de"][:7], venda["ate"][:7]} <= meses_saidas

    return {
        "arquivo": arq.name,
        "gerado_em": gerado,
        "unidades": sum(g["unidades"] for g in lista),
        "custo": round(sum(g["custo"] for g in lista), 2),
        "unidades_sem_custo": sum(g["unidades_sem_custo"] for g in lista),
        "graus_negativos": sum(g["graus_negativos"] for g in lista),
        "unidades_negativas": sum(g["unidades_negativas"] for g in lista),
        "grupos": [{**g, "custo": round(g["custo"], 2)} for g in lista],
        # null = o arquivo do mês não foi tirado; 0 = tirado e vazio. A tela precisa da
        # diferença: "não comprou nada" é um achado, "não sei" é outro.
        "meses": meses,
        "venda": venda,
    }
