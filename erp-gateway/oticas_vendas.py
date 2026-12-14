"""
Venda das Óticas por loja, mês e forma de pagamento — lida das bases BD_VENDA_<ano>_<LOJA>
que o robô do DRE (PROJETO_COBRANCA/scripts/ssotica/dre_ssotica.py) grava toda noite na
pasta do Power BI. Pedido do Fábio de 12/12/2026 (PDF "Faturamento e conferência de
estoque": faturamento por loja e composição por forma de pagamento).

A base é o "Relatório de vendas" do SSótica e traz nome, documento, endereço e telefone do
cliente. Daqui só saem SOMAS: lê-se a data, o valor líquido e a forma de pagamento da linha
de cabeçalho de cada venda; as linhas de item (sem número de venda) e todo dado pessoal
ficam de fora e não são guardados nem no cache.
"""
import logging
import os
import re
import threading
import time
import unicodedata
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path

from openpyxl import load_workbook

PASTA = Path(os.getenv("OTICAS_VENDAS", r"\\ciclone\Power BI - FoccoBrasil\Oticas Luana\DRE"))
_RE_ARQUIVO = re.compile(r"^BD_VENDA_(\d{4})_(.+)\.xlsx$", re.I)
# "Transferência Bancária: 40,00|Boleto Fácil 4x: 400,00" — uma forma por parte.
_RE_FORMA = re.compile(r"([^:|]+?):\s*([\d.]+,\d{2})")

# O nome no arquivo, sem acento e às vezes com "LOJA".
_NOMES = {
    "crateus": "Crateús",
    "crateus ext": "Crateús Ext",
    "eusebio": "Eusébio",
    "independencia": "Independência",
    "itapipoca": "Itapipoca",
    "messejana": "Messejana",
    "novo oriente": "Novo Oriente",
    "poranga": "Poranga",
    "quiterianopolis": "Quiterianópolis",
}

log = logging.getLogger(__name__)

_cache: dict[Path, tuple[float, dict]] = {}
_trava = threading.Lock()
# A pasta é um compartilhamento de rede: só listar e checar datas custa ~2 s. A base muda
# uma vez por noite, então a resposta inteira vale por 10 minutos.
_VALIDADE = 600
_resposta: tuple[float, dict | None] | None = None


def _sem_acento(v) -> str:
    t = unicodedata.normalize("NFKD", str(v or "")).encode("ascii", "ignore").decode()
    return " ".join(t.lower().split())


def _loja(sufixo: str) -> str:
    chave = _sem_acento(sufixo).removeprefix("loja ").strip()
    return _NOMES.get(chave, sufixo.title())


def _grupo(forma: str) -> str:
    """O agrupamento do PDF do Fábio. Boleto e crediário são a mesma coisa para ele."""
    f = _sem_acento(forma)
    if "boleto" in f or "crediario" in f or "carne" in f:
        return "Boleto / crediário"
    if "cartao" in f:
        return "Cartão"
    if "dinheiro" in f or "transferencia" in f or "pix" in f:
        return "Dinheiro ou transferência"
    if "crefaz" in f:
        return "Crefaz"
    if "varilux" in f:
        return "Campanha Varilux"
    return "Outras"


def _real(texto: str) -> float:
    return float(texto.replace(".", "").replace(",", "."))


def _ler(arquivo: Path) -> dict:
    """Somas de um arquivo por mês: valor, vendas e valor por grupo de forma."""
    mtime = arquivo.stat().st_mtime
    with _trava:
        guardado = _cache.get(arquivo)
        if guardado and guardado[0] == mtime:
            return guardado[1]
    wb = load_workbook(arquivo, read_only=True, data_only=True)
    try:
        linhas = wb.worksheets[0].iter_rows(values_only=True)
        cab = {_sem_acento(c): i for i, c in enumerate(next(linhas, ()) or ())}
        # "Nº Venda" sai "n venda" ou "no venda" sem acento, conforme o arquivo.
        for nome in list(cab):
            if re.fullmatch(r"no?\.? venda", nome):
                cab["n venda"] = cab[nome]
        precisa = ("n venda", "data da venda", "valor liquido", "forma de pagamento")
        falta = [c for c in precisa if c not in cab]
        if falta:
            raise ValueError(f"'{arquivo.name}' não tem a coluna {', '.join(falta)}")
        i_venda, i_data = cab["n venda"], cab["data da venda"]
        i_valor, i_forma = cab["valor liquido"], cab["forma de pagamento"]
        meses: dict[str, dict] = defaultdict(lambda: {"valor": 0.0, "vendas": 0,
                                                      "formas": defaultdict(float)})
        for l in linhas:
            # Linha de item: sem número de venda. Só o cabeçalho da venda tem o total.
            dia = l[i_data]
            if l[i_venda] is None or not isinstance(dia, (date, datetime)):
                continue
            bruto = l[i_valor]
            valor = float(bruto) if isinstance(bruto, (int, float)) else 0.0
            m = meses[dia.strftime("%Y-%m-01")]
            m["valor"] += valor
            m["vendas"] += 1
            partes = _RE_FORMA.findall(str(l[i_forma] or ""))
            if not partes:
                m["formas"]["Outras"] += valor
            for forma, quanto in partes:
                m["formas"][_grupo(forma)] += _real(quanto)
    finally:
        wb.close()
    lido = {k: {"valor": round(v["valor"], 2), "vendas": v["vendas"],
                "formas": {g: round(x, 2) for g, x in v["formas"].items()}}
            for k, v in meses.items()}
    with _trava:
        _cache[arquivo] = (mtime, lido)
    return lido


def vendas(anos: int = 2) -> dict | None:
    """Venda por mês e loja dos últimos `anos` anos (o deste e o anterior). `None` sem base."""
    global _resposta
    guardada = _resposta
    if guardada and time.monotonic() - guardada[0] < _VALIDADE:
        return guardada[1]
    r = _montar(anos)
    _resposta = (time.monotonic(), r)
    return r


def _montar(anos: int) -> dict | None:
    hoje = date.today()
    arquivos = []
    for ano in range(hoje.year - anos + 1, hoje.year + 1):
        pasta = PASTA / str(ano)
        if pasta.is_dir():
            arquivos += [(m[2], p) for p in pasta.iterdir() if (m := _RE_ARQUIVO.match(p.name))]
    if not arquivos:
        return None
    por_mes: dict[str, dict[str, dict]] = defaultdict(dict)
    atualizado = 0.0
    falhou = []
    for sufixo, p in arquivos:
        try:
            lido = _ler(p)
        except Exception:
            # Os BD_VENDA_2025 têm estilo que o openpyxl recusa: um arquivo ruim não pode
            # derrubar a resposta inteira. A tela diz qual ficou de fora.
            log.exception("Falha lendo %s", p.name)
            falhou.append(p.name)
            continue
        atualizado = max(atualizado, p.stat().st_mtime)
        for mes, v in lido.items():
            por_mes[mes][_loja(sufixo)] = v
    return {
        "atualizado": date.fromtimestamp(atualizado).isoformat() if atualizado else None,
        "falhou": falhou,
        "meses": [{"mes": mes, "lojas": lojas} for mes, lojas in sorted(por_mes.items())],
    }
