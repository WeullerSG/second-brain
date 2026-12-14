"""
Entende períodos escritos em português ("ontem", "entre dia 3 e dia 10", "de 01/11 a 15/11",
"semana passada", "em novembro", "últimos 7 dias"). Usado quando o agente roda sem o Gemini.
"""
from __future__ import annotations

import re
from calendar import monthrange
from datetime import date, timedelta
from typing import Optional

MONTHS = {
    "janeiro": 1, "fevereiro": 2, "marco": 3, "abril": 4, "maio": 5, "junho": 6, "julho": 7,
    "agosto": 8, "setembro": 9, "outubro": 10, "novembro": 11, "dezembro": 12,
}


def _plain(text: str) -> str:
    import unicodedata

    return "".join(c for c in unicodedata.normalize("NFD", text.lower()) if unicodedata.category(c) != "Mn")


def _safe(y: int, m: int, d: int) -> Optional[date]:
    try:
        return date(y, m, d)
    except ValueError:
        return None


def _month_of(day: int, month: Optional[int], today: date) -> tuple[int, int]:
    """Sem mês: o mês atual, ou o anterior se o dia ainda não chegou."""
    if month:
        year = today.year if month <= today.month else today.year - 1
        return year, month
    if day > today.day:
        prev = today.replace(day=1) - timedelta(days=1)
        return prev.year, prev.month
    return today.year, today.month


def parse_period(text: str, today: Optional[date] = None) -> Optional[tuple[date, date]]:
    t = _plain(text)
    today = today or date.today()
    month_word = next((n for name, n in MONTHS.items() if re.search(rf"\b{name}\b", t)), None)

    # dd/mm(/aaaa): uma data ou duas
    dates = []
    for d, m, y in re.findall(r"\b(\d{1,2})/(\d{1,2})(?:/(\d{2,4}))?\b", t):
        year = int(y) + (2000 if len(y) == 2 else 0) if y else _month_of(int(d), int(m), today)[0]
        got = _safe(year, int(m), int(d))
        if got:
            dates.append(got)
    if dates:
        return (min(dates), max(dates)) if len(dates) > 1 else (dates[0], dates[0])

    # "entre (o) dia 3 e (o dia) 10", "do dia 3 ao dia 10", "de 3 a 10 de dezembro"
    m = re.search(r"(?:entre|do|de)\s+(?:o\s+)?(?:dia\s+)?(\d{1,2})\s+(?:e|a|ao|ate)\s+(?:o\s+)?(?:dia\s+)?(\d{1,2})\b", t)
    if m:
        a, b = int(m.group(1)), int(m.group(2))
        y, mo = _month_of(max(a, b), month_word, today)
        start, end = _safe(y, mo, min(a, b)), _safe(y, mo, max(a, b))
        if start and end:
            return start, end

    if re.search(r"\banteontem\b", t):
        d = today - timedelta(days=2)
        return d, d
    if re.search(r"\bontem\b", t):
        d = today - timedelta(days=1)
        return d, d
    if re.search(r"\bhoje\b", t):
        return today, today
    m = re.search(r"\bultim[oa]s\s+(\d{1,3})\s+dias\b", t)
    if m:
        return today - timedelta(days=int(m.group(1)) - 1), today
    monday = today - timedelta(days=today.weekday())
    if re.search(r"\bsemana passada\b", t):
        return monday - timedelta(days=7), monday - timedelta(days=1)
    if re.search(r"\b(esta|essa|nesta|nessa) semana\b", t):
        return monday, today
    if re.search(r"\bmes passado\b", t):
        last = today.replace(day=1) - timedelta(days=1)
        return last.replace(day=1), last
    if re.search(r"\b(este|esse|neste|nesse) mes\b", t):
        return today.replace(day=1), today

    # "dia 5" (de dezembro)
    m = re.search(r"\bdia\s+(\d{1,2})\b", t)
    if m:
        y, mo = _month_of(int(m.group(1)), month_word, today)
        d = _safe(y, mo, int(m.group(1)))
        if d:
            return d, d
    if month_word:
        y, mo = _month_of(1, month_word, today)
        return date(y, mo, 1), min(date(y, mo, monthrange(y, mo)[1]), today)
    return None
