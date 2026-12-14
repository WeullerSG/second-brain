"""
Busca de gastos e entradas por data ou período, para o agente responder perguntas como
"quanto gastei dia 5?" ou "o que gastei entre 1 e 10 de dezembro no iFood?".

Fonte principal: a Pluggy (Open Finance), consultada na hora para o período pedido. É ela que
tem cada compra do cartão; no banco do app as compras do cartão ficam agrupadas na fatura.
As mesmas regras da sincronização decidem o que é gasto: transferência entre contas suas,
cofrinho, recarga e pagamento de fatura (com o cartão conectado) ficam de fora, e o PIX pago
com cartão conta só a parte que saiu do saldo.

Sem Pluggy (não configurada ou fora do ar), usa os lançamentos já salvos no app.
"""
from __future__ import annotations

import re
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models import FinanceRecord

MAX_DAYS = 366
MAX_ITEMS = 60

CATEGORY_LABELS = {
    "alimentacao": "Alimentação",
    "transporte": "Transporte",
    "moradia": "Moradia",
    "saude": "Saúde",
    "faculdade": "Faculdade",
    "assinaturas & lazer": "Assinaturas e lazer",
    "lazer": "Lazer",
    "cartao": "Cartão",
    "parcelado": "Parcelado",
    "salario": "Salário",
    "outros": "Outros",
}


def _plain(text: Any) -> str:
    from app.services.statement_import import _plain as plain

    return plain(str(text or ""))


def _parse_day(value: Any) -> Optional[date]:
    raw = str(value or "").strip()[:10]
    for fmt in ("%Y-%m-%d", "%d/%m/%Y"):
        try:
            return datetime.strptime(raw, fmt).date()
        except ValueError:
            continue
    return None


def _matches(text: str, query: Optional[str]) -> bool:
    """Todas as palavras da busca precisam aparecer (sem acento, sem maiúscula)."""
    words = [w for w in re.split(r"\s+", _plain(query)) if w]
    hay = _plain(text)
    return all(w in hay for w in words)


def _label(cat: str) -> str:
    return CATEGORY_LABELS.get(cat, (cat or "Outros").capitalize())


# ---------------------------------------------------------------- Pluggy

def _from_pluggy(db: Session, start: date, end: date) -> tuple[list[dict], list[str]]:
    """Transações do período, já no formato do resultado. Levanta PluggyError se não der."""
    from app.services.pluggy import (
        PluggyError,
        _bank_label,
        _cash_parts,
        _category,
        _is_bill_payment,
        _is_card_recharge,
        _is_own_transfer,
        _local_dt,
        get_client,
        saved_item_ids,
    )

    item_ids = saved_item_ids(db)
    if not item_ids:
        raise PluggyError("nenhum banco conectado")
    client = get_client(db)

    # A Pluggy filtra pela data em UTC: busca um dia a mais de cada lado e filtra pela data local
    q_from = (start - timedelta(days=1)).isoformat()
    q_to = (end + timedelta(days=1)).isoformat()
    batches, warnings, seen = [], [], set()
    for item_id in item_ids:
        try:
            item = client.get_item(item_id)
            for account in client.list_accounts(item_id):
                key = (account.get("type"), re.sub(r"\D", "", str(account.get("number") or "")), account.get("name"))
                if key[1] and key in seen:
                    continue  # mesma conta conectada duas vezes
                seen.add(key)
                batches.append({
                    "account": account,
                    "bank": _bank_label(item, account),
                    "txs": client.list_transactions(account["id"], q_from, q_to),
                })
        except PluggyError as exc:
            warnings.append(f"Não consegui ler uma das conexões da Pluggy: {exc}")
    if not batches:
        raise PluggyError(warnings[0] if warnings else "nenhuma conta encontrada")

    card_connected = any(b["account"].get("type") == "CREDIT" for b in batches)
    out: list[dict] = []
    for b in batches:
        is_card = b["account"].get("type") == "CREDIT"
        where = f"Cartão {b['bank']}" if is_card else b["bank"]
        cash = {} if is_card else _cash_parts(b["txs"])
        for tx in b["txs"]:
            when = _local_dt(tx)
            if not when or not (start <= when.date() <= end):
                continue
            amount = abs(float(tx.get("amount") or 0))
            if amount <= 0:
                continue
            desc = (tx.get("description") or "Lançamento").strip()
            merchant = ((tx.get("merchant") or {}).get("name") or "").strip()
            entry = {
                "date": when.date().isoformat(),
                "description": desc,
                "merchant": merchant or None,
                "account": where,
                "category": _label(_category(tx)),
                "pending": tx.get("status") == "PENDING",
            }
            meta = tx.get("creditCardMetadata") or {}
            if meta.get("installmentNumber") and meta.get("totalInstallments"):
                entry["installment"] = f"{meta['installmentNumber']}/{meta['totalInstallments']}"

            if is_card:
                if tx.get("type") == "CREDIT":
                    if "pagamento" in _plain(desc) or "payment" in _plain(desc):
                        continue  # pagamento da fatura não é gasto
                    entry.update(kind="estorno", amount=-amount)
                else:
                    entry.update(kind="gasto", amount=amount)
                out.append(entry)
                continue

            if _is_own_transfer(tx) or _is_card_recharge(tx):
                continue  # dinheiro que só mudou de lugar
            if tx.get("type") == "CREDIT":
                entry.update(kind="entrada", amount=amount)
            else:
                if _is_bill_payment(tx):
                    if card_connected:
                        continue  # as compras do cartão já aparecem uma a uma
                    entry["category"] = _label("cartao")
                if tx.get("id") in cash:
                    if cash[tx["id"]] <= 0.01:
                        continue  # PIX pago todo no cartão: já está nas compras do cartão
                    amount = cash[tx["id"]]
                entry.update(kind="gasto", amount=round(amount, 2))
            out.append(entry)
    return out, warnings


# ---------------------------------------------------------------- lançamentos salvos

def _from_records(db: Session, start: date, end: date) -> list[dict]:
    today = date.today().isoformat()
    rows = (
        db.query(FinanceRecord)
        .filter(
            FinanceRecord.excluded_reason.is_(None),
            FinanceRecord.due_date >= start.isoformat(),
            FinanceRecord.due_date <= end.isoformat() + "~",
            FinanceRecord.due_date <= today + "~",  # parcelas futuras são previsão, não gasto
        )
        .all()
    )
    out = []
    for r in rows:
        kind = "entrada" if r.record_type == "income" else "gasto"
        entry = {
            "date": (r.due_date or "")[:10],
            "description": r.title,
            "merchant": None,
            "account": r.account_name,
            "category": _label(r.category),
            "pending": r.status != "paid",
            "kind": kind,
            "amount": round(float(r.amount or 0), 2),
        }
        if r.record_type == "card_bill":
            entry["is_card_bill"] = True  # fatura inteira, não uma compra
        out.append(entry)
    return out


# ---------------------------------------------------------------- busca

def search_spending(
    db: Session,
    date_from: Any,
    date_to: Any = None,
    query: Optional[str] = None,
    category: Optional[str] = None,
    account: Optional[str] = None,
    kind: str = "gastos",
    limit: int = 40,
) -> dict[str, Any]:
    """
    kind: "gastos" (padrão), "entradas" ou "tudo".
    Uma data só (sem date_to) vale para aquele dia.
    """
    start = _parse_day(date_from)
    if not start:
        return {"error": "Informe a data inicial no formato AAAA-MM-DD."}
    end = _parse_day(date_to) or start
    if end < start:
        start, end = end, start
    if (end - start).days > MAX_DAYS:
        return {"error": f"Período longo demais: no máximo {MAX_DAYS} dias por busca."}
    limit = max(1, min(int(limit or 40), MAX_ITEMS))

    from app.services.pluggy import PluggyError

    notes: list[str] = []
    try:
        items, warnings = _from_pluggy(db, start, end)
        source = "pluggy"
        notes += warnings
    except PluggyError as exc:
        items = _from_records(db, start, end)
        source = "lancamentos_salvos"
        notes.append(
            f"Pluggy indisponível ({exc}); usei os lançamentos salvos no app. "
            "Neles as compras do cartão aparecem agrupadas na fatura, não uma a uma."
        )
    except Exception as exc:  # rede, resposta inesperada: não derruba o agente
        items = _from_records(db, start, end)
        source = "lancamentos_salvos"
        notes.append(f"Falha ao consultar a Pluggy ({type(exc).__name__}); usei os lançamentos salvos no app.")

    wanted = {"gastos": {"gasto", "estorno"}, "entradas": {"entrada"}}.get(kind, {"gasto", "estorno", "entrada"})
    picked = [
        t for t in items
        if t["kind"] in wanted
        and _matches(" ".join(filter(None, [t["description"], t.get("merchant"), t["category"]])), query)
        and (not category or _matches(t["category"], category))
        and (not account or _matches(t["account"], account))
    ]
    picked.sort(key=lambda t: (t["date"], t["description"]), reverse=True)

    spent = round(sum(t["amount"] for t in picked if t["kind"] in ("gasto", "estorno")), 2)
    received = round(sum(t["amount"] for t in picked if t["kind"] == "entrada"), 2)

    by_cat: dict[str, float] = defaultdict(float)
    by_acc: dict[str, float] = defaultdict(float)
    by_day: dict[str, float] = defaultdict(float)
    places: Counter = Counter()
    for t in picked:
        if t["kind"] == "entrada":
            continue
        by_cat[t["category"]] += t["amount"]
        by_acc[t["account"]] += t["amount"]
        by_day[t["date"]] += t["amount"]
        places[t.get("merchant") or re.sub(r"\s*\d{1,2}/\d{1,2}\s*$", "", t["description"])] += t["amount"]

    def top(d: dict, n: Optional[int] = None) -> list[dict]:
        rows = sorted(((k, round(v, 2)) for k, v in d.items() if abs(v) > 0.004), key=lambda kv: -kv[1])
        return [{"name": k, "total": v} for k, v in rows[:n]]

    result: dict[str, Any] = {
        "period": {"from": start.isoformat(), "to": end.isoformat(), "days": (end - start).days + 1},
        "source": source,
        "filters": {k: v for k, v in {"query": query, "category": category, "account": account, "kind": kind}.items() if v},
        "total_spent": spent,
        "total_received": received,
        "count": len(picked),
        "by_category": top(by_cat),
        "by_account": top(by_acc),
        "top_places": top(places, 5),
        "transactions": picked[:limit],
        "truncated": len(picked) > limit,
    }
    if (end - start).days <= 62 and len(by_day) > 1:
        result["by_day"] = [{"date": k, "total": round(v, 2)} for k, v in sorted(by_day.items())]
    if any(t.get("pending") for t in picked):
        notes.append("Há lançamentos pendentes (ainda podem mudar de valor).")
    if notes:
        result["notes"] = notes
    return result


def summarize(result: dict[str, Any]) -> str:
    """Resumo curto para o rastro de ferramentas no chat."""
    if result.get("error"):
        return result["error"]
    p = result["period"]
    when = p["from"] if p["from"] == p["to"] else f"{p['from']} a {p['to']}"
    brl = f"R$ {result['total_spent']:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    src = "Pluggy" if result["source"] == "pluggy" else "lançamentos salvos"
    return f"{result['count']} lançamentos em {when}: {brl} em gastos ({src})"
