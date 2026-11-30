"""Duplicidades nas finanças.

Nada é apagado: um lançamento duplicado recebe `excluded_reason` e sai dos cálculos,
podendo ser restaurado. A lista daqui é sugestão; quem confirma é o usuário.
"""
import json
import re
from datetime import datetime
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models import FinanceRecord

COVERAGE_KEY = "pluggy_coverage"  # {conta: {type, from, to | bill_months, open_month}}
DISMISSED_KEY = "finance_not_duplicate_ids"  # o usuário disse que não é duplicado

_STOP = {
    "pix", "enviado", "enviados", "recebido", "recebidos", "com", "saldo", "cartao", "conta", "compra", "pagamento",
    "para", "por", "dos", "das", "ltda", "sa", "brasil", "servicos", "comercio", "distribuidora", "distribuicao",
    "previsao", "mensalidade", "mensal", "assinatura", "parte", "fatura", "parcela", "picpay", "card", "debito",
    "jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez", "novembro", "outubro",
    "setembro", "agosto", "dezembro", "janeiro", "silva", "gomes", "santos", "souza", "oliveira",
}


def _words(text: Optional[str]) -> set[str]:
    from app.services.statement_import import _plain

    return {w for w in re.findall(r"[a-z]{3,}", _plain(text or "")) if w not in _STOP}


def _date(iso: Optional[str]) -> Optional[datetime]:
    try:
        return datetime.strptime((iso or "")[:10], "%Y-%m-%d")
    except ValueError:
        return None


def _days(a: FinanceRecord, b: FinanceRecord) -> int:
    da, db_ = _date(a.due_date), _date(b.due_date)
    return abs((da - db_).days) if da and db_ else 999


def load_coverage(db: Session) -> dict[str, dict]:
    from app.services.app_settings_store import get_setting

    try:
        return json.loads(get_setting(db, COVERAGE_KEY) or "{}")
    except ValueError:
        return {}


def _dismissed(db: Session) -> set[int]:
    from app.services.app_settings_store import get_setting

    try:
        return set(json.loads(get_setting(db, DISMISSED_KEY) or "[]"))
    except ValueError:
        return set()


def is_covered(db: Session, account_name: str, date_iso: Optional[str]) -> bool:
    """A Pluggy já traz os movimentos desta conta nesta data? (evita importar o mesmo do PDF)"""
    info = load_coverage(db).get(account_name)
    day = (date_iso or "")[:10]
    if not info or not day or day < (info.get("from") or "9999"):
        return False
    return info.get("type") == "credit_card" or day <= (info.get("to") or "")


def is_connected(db: Session, account_name: str) -> bool:
    return account_name in load_coverage(db)


def _is_plg(r: FinanceRecord) -> bool:
    return (r.external_id or "").startswith("plg:")


def find_duplicates(db: Session) -> list[dict[str, Any]]:
    """Sugestões: [{record, reason, confidence: high|medium|low, kept: record|None}]"""
    coverage = load_coverage(db)
    skip = _dismissed(db)
    active = db.query(FinanceRecord).filter(FinanceRecord.excluded_reason.is_(None)).order_by(FinanceRecord.id.asc()).all()
    plg = [r for r in active if _is_plg(r)]
    own = [r for r in active if not _is_plg(r)]
    out: dict[int, dict[str, Any]] = {}

    def add(r: FinanceRecord, reason: str, confidence: str, kept: Optional[FinanceRecord] = None) -> None:
        if r.id not in skip and r.id not in out:
            out[r.id] = {"record": r, "reason": reason, "confidence": confidence, "kept": kept}

    for r in own:
        info = coverage.get(r.account_name)
        month = (r.due_date or "")[:7]
        if not info or not month:
            continue

        if info.get("type") == "credit_card":
            if r.record_type not in ("card_bill", "expense"):
                continue
            same_month = [p for p in plg if p.account_name == r.account_name and (p.due_date or "").startswith(month)]
            bill = next((p for p in same_month if p.external_id.startswith("plg:bill:")), None)
            open_bill = next((p for p in same_month if p.external_id.startswith("plg:open:")), None)
            inst = next((p for p in same_month if p.external_id.startswith("plg:inst:") and abs(p.amount - r.amount) <= 0.5), None)
            if bill and month in info.get("bill_months", []):
                add(r, f"Já está dentro da fatura de {month[5:]}/{month[:4]}", "high", bill)
            elif inst:
                add(r, "Mesma parcela já prevista pela Pluggy", "high", inst)
            elif open_bill:
                add(r, "Provavelmente já está dentro da fatura aberta", "medium", open_bill)
            continue

        if r.record_type not in ("expense", "income"):
            continue
        words = _words(r.title)
        peers = [p for p in plg if p.account_name == r.account_name and p.record_type == r.record_type and p.status == "paid"]
        if r.status == "pending":
            # Previsão de conta fixa que já foi paga de verdade no mesmo mês
            hit = [p for p in peers if (p.due_date or "").startswith(month) and words & _words(p.title)
                   and abs(p.amount - r.amount) <= 0.25 * max(p.amount, r.amount)]
            if hit:
                add(r, "Previsão: a conta real já foi paga neste mês", "high", min(hit, key=lambda p: abs(p.amount - r.amount)))
            continue
        if (info.get("from") or "9999") <= r.due_date[:10] <= (info.get("to") or ""):
            hit = [p for p in peers if _days(p, r) <= 3 and len(words & _words(p.title)) >= 2]
            if hit:
                add(r, "O mesmo movimento já veio do extrato da conta", "high", min(hit, key=lambda p: abs(p.amount - r.amount)))
            else:
                add(r, "Conta conectada: os movimentos desta data já vêm do extrato", "medium")

    # Mesmo lançamento duas vezes entre os seus (ex.: à mão e por PDF)
    for i, r in enumerate(own):
        for other in own[:i]:
            if (other.record_type == r.record_type and other.account_name == r.account_name
                    and abs(other.amount - r.amount) <= 0.01 and _days(r, other) <= 1
                    and _words(r.title) & _words(other.title)):
                add(r, "Lançamento repetido (mesmo valor, data e nome)", "medium", other)
                break

    # Cobrança repetida no próprio extrato: pode ser real, só avisa
    txs = [p for p in plg if p.external_id.startswith("plg:tx:") and p.record_type == "expense"]
    for i, r in enumerate(txs):
        for other in txs[:i]:
            if (other.account_name == r.account_name and abs(other.amount - r.amount) <= 0.001 and r.amount % 5 != 0
                    and other.due_date == r.due_date and _words(r.title) & _words(other.title)):
                add(r, "Dois débitos iguais no mesmo dia no extrato: confira se foi cobrado duas vezes", "low", other)
                break

    order = {"high": 0, "medium": 1, "low": 2}
    return sorted(out.values(), key=lambda d: (order[d["confidence"]], d["record"].due_date or ""))


def exclude(db: Session, ids: list[int], reason: str = "Duplicado") -> int:
    reasons = {d["record"].id: d["reason"] for d in find_duplicates(db)}
    n = 0
    for r in db.query(FinanceRecord).filter(FinanceRecord.id.in_(ids)).all():
        if not r.excluded_reason:
            r.excluded_reason = reasons.get(r.id, reason)[:160]
            n += 1
    db.commit()
    return n


def keep(db: Session, ids: list[int]) -> int:
    """O usuário disse que não é duplicado: volta ao cálculo e não é mais sugerido."""
    from app.services.app_settings_store import set_setting

    recs = db.query(FinanceRecord).filter(FinanceRecord.id.in_(ids)).all()
    for r in recs:
        r.excluded_reason = None
    set_setting(db, DISMISSED_KEY, json.dumps(sorted(_dismissed(db) | {r.id for r in recs})))
    db.commit()
    return len(recs)
