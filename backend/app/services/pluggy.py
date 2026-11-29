"""Integração com a Pluggy (Open Finance) para contas, cartões e faturas.

Fluxo pensado para uso pessoal com o conector MeuPluggy (gratuito):
1. Você conecta seus bancos em https://meu.pluggy.ai (eles atualizam sozinhos a cada 24h).
2. No app, o botão "Conectar Pluggy" abre o Pluggy Connect; escolha o conector "MeuPluggy"
   e autorize. O app guarda o itemId devolvido.
3. "Sincronizar" lê contas, transações e faturas da Pluggy e grava em FinanceAccount/FinanceRecord,
   usando a mesma deduplicação da importação de PDF (external_id + ligação com lançamentos manuais).

Docs: https://docs.pluggy.ai
"""
import http.client
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.config import settings
from app.models import FinanceAccount, FinanceRecord

ITEM_IDS_KEY = "pluggy_item_ids"
LAST_SYNC_KEY = "pluggy_last_sync"
FIRST_SYNC_DAYS = 120  # quanto histórico buscar na primeira sincronização
RESYNC_OVERLAP_DAYS = 10  # nas próximas, volta alguns dias para pegar lançamentos que mudaram

# Categoria da Pluggy (inglês) -> categoria do app. O resto cai no palpite por descrição.
CATEGORY_MAP: list[tuple[str, str]] = [
    ("salary", "salario"),
    ("food", "alimentacao"), ("groceries", "alimentacao"), ("restaurant", "alimentacao"), ("eating out", "alimentacao"),
    ("transport", "transporte"), ("taxi", "transporte"), ("ride", "transporte"), ("gas station", "transporte"),
    ("parking", "transporte"), ("tolls", "transporte"),
    ("streaming", "assinaturas & lazer"), ("leisure", "assinaturas & lazer"), ("entertainment", "assinaturas & lazer"),
    ("digital services", "assinaturas & lazer"), ("gaming", "assinaturas & lazer"),
    ("education", "faculdade"), ("bookstore", "faculdade"),
    ("housing", "moradia"), ("rent", "moradia"), ("utilities", "moradia"), ("electricity", "moradia"),
    ("water", "moradia"), ("internet", "moradia"), ("telecommunication", "moradia"), ("mobile", "moradia"),
    ("health", "saude"), ("pharmacy", "saude"), ("gyms", "saude"), ("wellness", "saude"),
]


class PluggyError(RuntimeError):
    pass


class PluggyClient:
    BASE_URL = "https://api.pluggy.ai"

    def __init__(self, client_id: str, client_secret: str):
        if not client_id or not client_secret:
            raise PluggyError("Defina PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env (dashboard.pluggy.ai).")
        self.client_id = client_id
        self.client_secret = client_secret
        self._api_key: Optional[str] = None
        self._api_key_at = 0.0

    # ------------------------------------------------------------ HTTP

    def _http(self, method: str, path: str, *, params: Optional[dict] = None, body: Optional[dict] = None,
              auth: bool = True) -> Any:
        url = self.BASE_URL + path
        if params:
            url += ("&" if "?" in url else "?") + urllib.parse.urlencode({k: v for k, v in params.items() if v is not None})
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if auth:
            headers["X-API-KEY"] = self.api_key()
        data = json.dumps(body).encode() if body is not None else None
        attempts = 3
        for attempt in range(1, attempts + 1):
            req = urllib.request.Request(url, data=data, method=method, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=30) as resp:
                    raw = resp.read()
                return json.loads(raw) if raw else None
            except urllib.error.HTTPError as exc:
                # 502/503/504 da Pluggy costumam ser instabilidade passageira: tenta de novo
                if exc.code in (502, 503, 504) and attempt < attempts:
                    time.sleep(1.5 * attempt)
                    continue
                detail = exc.read().decode(errors="replace")[:400]
                if exc.code == 401 and auth:
                    self._api_key = None  # chave expirou: a próxima chamada autentica de novo
                if exc.code in (502, 503, 504):
                    detail = "a Pluggy está instável no momento, tente de novo em instantes"
                raise PluggyError(f"Pluggy {method} {path} -> HTTP {exc.code}: {detail}") from exc
            except (urllib.error.URLError, http.client.HTTPException, ConnectionError, TimeoutError) as exc:
                # Conexão caiu/demorou: tenta de novo antes de desistir
                if attempt < attempts:
                    time.sleep(1.5 * attempt)
                    continue
                reason = getattr(exc, "reason", None) or exc.__class__.__name__
                raise PluggyError(f"Não foi possível falar com a Pluggy: {reason}") from exc

    def api_key(self) -> str:
        # A apiKey vale 2h; renova com folga
        if not self._api_key or time.time() - self._api_key_at > 100 * 60:
            res = self._http("POST", "/auth", body={"clientId": self.client_id, "clientSecret": self.client_secret}, auth=False)
            self._api_key = res["apiKey"]
            self._api_key_at = time.time()
        return self._api_key

    # ------------------------------------------------------------ recursos

    def create_connect_token(self, item_id: Optional[str] = None, client_user_id: Optional[str] = None) -> str:
        body: dict[str, Any] = {}
        if item_id:
            body["itemId"] = item_id
        options = {"clientUserId": client_user_id} if client_user_id else {}
        if settings.PLUGGY_WEBHOOK_URL:
            options["webhookUrl"] = settings.PLUGGY_WEBHOOK_URL
        if options:
            body["options"] = options
        return self._http("POST", "/connect_token", body=body)["accessToken"]

    def get_item(self, item_id: str) -> dict:
        return self._http("GET", f"/items/{item_id}")

    def list_accounts(self, item_id: str) -> list[dict]:
        return self._http("GET", "/accounts", params={"itemId": item_id})["results"]

    def list_bills(self, account_id: str) -> list[dict]:
        return self._http("GET", "/bills", params={"accountId": account_id})["results"]

    def list_transactions(self, account_id: str, date_from: str, date_to: Optional[str] = None) -> list[dict]:
        """GET /v2/transactions (paginação por cursor: segue "next" até acabar)."""
        out: list[dict] = []
        page = self._http("GET", "/v2/transactions", params={"accountId": account_id, "dateFrom": date_from, "dateTo": date_to})
        while True:
            out.extend(page.get("results") or [])
            nxt = page.get("next")
            if not nxt:
                return out
            page = self._http("GET", "/v2/transactions" + nxt)


def get_client() -> PluggyClient:
    return PluggyClient(settings.PLUGGY_CLIENT_ID, settings.PLUGGY_CLIENT_SECRET)


# ---------------------------------------------------------------- itens salvos

def saved_item_ids(db: Session) -> list[str]:
    from app.services.app_settings_store import get_setting

    try:
        stored = json.loads(get_setting(db, ITEM_IDS_KEY) or "[]")
    except ValueError:
        stored = []
    from_env = [i.strip() for i in settings.PLUGGY_ITEM_IDS.split(",") if i.strip()]
    return list(dict.fromkeys([*from_env, *stored]))


def save_item_id(db: Session, item_id: str) -> None:
    from app.services.app_settings_store import get_setting, set_setting

    try:
        ids = json.loads(get_setting(db, ITEM_IDS_KEY) or "[]")
    except ValueError:
        ids = []
    if item_id not in ids:
        ids.append(item_id)
    set_setting(db, ITEM_IDS_KEY, json.dumps(ids))


def remove_item_id(db: Session, item_id: str) -> None:
    from app.services.app_settings_store import get_setting, set_setting

    try:
        ids = [i for i in json.loads(get_setting(db, ITEM_IDS_KEY) or "[]") if i != item_id]
    except ValueError:
        ids = []
    set_setting(db, ITEM_IDS_KEY, json.dumps(ids))


# ---------------------------------------------------------------- helpers

def _day(iso: Optional[str]) -> Optional[int]:
    try:
        return int((iso or "")[8:10]) or None
    except ValueError:
        return None


def _category(tx: dict) -> str:
    from app.routers.finances import _guess_category

    pluggy_cat = (tx.get("category") or "").lower()
    for key, cat in CATEGORY_MAP:
        if key in pluggy_cat:
            return cat
    return _guess_category(tx.get("description") or "")


def _bank_label(item: dict, account: dict) -> str:
    """Nome do banco para achar/criar a conta no app (ex.: "PicPay")."""
    from app.services.statement_import import detect_bank

    connector = (item.get("connector") or {}).get("name") or ""
    if connector and "meupluggy" not in connector.lower().replace(" ", ""):
        return connector
    # Pelo MeuPluggy o conector é "MeuPluggy"; o banco real vem no nome da conta
    raw = " ".join(filter(None, [account.get("marketingName"), account.get("name")]))
    return detect_bank(raw) or detect_bank(raw.replace(" ", "")) or (account.get("name") or "Banco").title()


def _ensure_account(db: Session, name: str, account_type: str) -> FinanceAccount:
    acc = db.query(FinanceAccount).filter(FinanceAccount.name == name).first()
    if not acc:
        acc = FinanceAccount(name=name, account_type=account_type, balance=0.0, credit_limit=0.0)
        db.add(acc)
        db.flush()
    return acc


def _ext(prefix: str, pluggy_id: str) -> str:
    return f"plg:{prefix}:{pluggy_id}"[:64]


def _to_date(iso: str) -> Optional[datetime]:
    try:
        return datetime.strptime((iso or "")[:10], "%Y-%m-%d")
    except ValueError:
        return None


_INSTALLMENT_SUFFIX = re.compile(r"\s*(?:PARC(?:ELA)?\.?\s*)?\d{1,2}\s*/\s*\d{1,2}\s*$", re.IGNORECASE)


def _clean_installment_title(desc: str) -> str:
    return re.sub(r"\s{2,}", " ", _INSTALLMENT_SUFFIX.sub("", desc or "")).strip() or (desc or "Compra")


def _is_own_transfer(tx: dict) -> bool:
    """Transferência entre contas suas ou recarga via cartão (o gasto real já está no cartão)."""
    cat = (tx.get("category") or "").lower()
    desc = (tx.get("description") or "").lower()
    return (
        "same person transfer" in cat
        or "via cartão" in desc
        or "via cartao" in desc
        or "retirada de saldo por lastro" in desc
    )


class _Importer:
    """Grava lançamentos da Pluggy sem duplicar.

    - external_id = id da Pluggy: ressincronizar não duplica.
    - Se o mesmo valor já existe (lançado à mão ou importado de PDF), liga ao da Pluggy
      em vez de criar outro. O id antigo do PDF vai para a lista de ignorados, então
      reenviar o PDF também não recria o lançamento.
    - Lançamentos da Pluggy que você excluir não voltam.
    """

    def __init__(self, db: Session, stats: dict):
        from app.services.statement_import import _ignored

        self.db = db
        self.stats = stats
        self.ignored = _ignored(db)
        self.used: set[int] = set()

    def __call__(self, ext_id: str, *, title: str, amount: float, date_iso: str, record_type: str, category: str,
                 account_name: str, status: str, notes: str, match_types: tuple[str, ...],
                 match_category: Optional[str] = None, same_month: bool = False, window_days: int = 3) -> str:
        from app.services.statement_import import remember_deleted

        db = self.db
        if ext_id in self.ignored:
            return self._count("skipped")
        existing = db.query(FinanceRecord).filter(FinanceRecord.external_id == ext_id).first()
        if existing:
            self.used.add(existing.id)
            if status == "paid" and existing.status != "paid":
                existing.status = "paid"
                if record_type == "card_bill":
                    self.stats["bills_marked_paid"] += 1
            return self._count("skipped")

        amount = round(amount, 2)
        q = db.query(FinanceRecord).filter(
            FinanceRecord.record_type.in_(match_types),
            FinanceRecord.amount.between(amount - 0.01, amount + 0.01),
            (FinanceRecord.external_id.is_(None)) | (~FinanceRecord.external_id.like("plg:%")),
        )
        if match_category:
            q = q.filter(FinanceRecord.category == match_category)
        target = _to_date(date_iso) or datetime.now()
        if same_month:
            q = q.filter(FinanceRecord.due_date.like(date_iso[:7] + "%"))
        else:
            q = q.filter(
                FinanceRecord.due_date >= (target - timedelta(days=window_days)).strftime("%Y-%m-%d"),
                FinanceRecord.due_date <= (target + timedelta(days=window_days)).strftime("%Y-%m-%d") + "~",
            )
        candidates = [r for r in q.all() if r.id not in self.used]
        if candidates:
            match = min(candidates, key=lambda r: abs(((_to_date(r.due_date) or target) - target).days))
            if match.external_id:
                remember_deleted(db, match.external_id)  # reenviar o PDF não recria esse lançamento
            match.external_id = ext_id
            if status == "paid":
                match.status = "paid"
            match.notes = ((match.notes or "") + " • Confirmado pela Pluggy").strip(" •")
            self.used.add(match.id)
            db.flush()
            return self._count("linked")

        rec = FinanceRecord(title=title[:160], category=category, record_type=record_type, amount=amount,
                            account_name=account_name, due_date=date_iso, status=status, notes=notes,
                            external_id=ext_id)
        db.add(rec)
        db.flush()
        self.used.add(rec.id)
        return self._count("created")

    def _count(self, result: str) -> str:
        self.stats[result] += 1
        return result


# ---------------------------------------------------------------- sincronização

def sync_pluggy(db: Session, client: Optional[PluggyClient] = None) -> dict[str, Any]:
    from app.services.app_settings_store import get_setting, set_setting

    client = client or get_client()
    item_ids = saved_item_ids(db)
    if not item_ids:
        return {"synced": False, "reason": "no_items"}

    today = datetime.now().strftime("%Y-%m-%d")
    last = get_setting(db, LAST_SYNC_KEY)
    if last:
        date_from = (datetime.strptime(last[:10], "%Y-%m-%d") - timedelta(days=RESYNC_OVERLAP_DAYS)).strftime("%Y-%m-%d")
    else:
        date_from = (datetime.now() - timedelta(days=FIRST_SYNC_DAYS)).strftime("%Y-%m-%d")

    stats = {"created": 0, "linked": 0, "skipped": 0, "bills": 0, "accounts": 0,
             "bills_marked_paid": 0, "own_transfers_ignored": 0}
    importer = _Importer(db, stats)
    items_status: list[dict] = []

    for item_id in item_ids:
        try:
            item = client.get_item(item_id)
        except PluggyError as exc:
            items_status.append({"item_id": item_id, "error": str(exc)})
            continue
        items_status.append({
            "item_id": item_id,
            "connector": (item.get("connector") or {}).get("name"),
            "status": item.get("status"),
            "execution_status": item.get("executionStatus"),
            "last_updated_at": item.get("lastUpdatedAt"),
        })

        accounts = client.list_accounts(item_id)
        # Cartões primeiro: as faturas precisam existir antes de ler os pagamentos no extrato
        accounts.sort(key=lambda a: 0 if a.get("type") == "CREDIT" else 1)
        for account in accounts:
            bank = _bank_label(item, account)
            if account.get("type") == "CREDIT":
                _sync_card(db, client, account, bank, stats, importer)
            else:
                _sync_checking(db, client, account, bank, date_from, today, stats, importer)
            stats["accounts"] += 1

    set_setting(db, LAST_SYNC_KEY, today)
    db.commit()
    return {"synced": True, "date_from": date_from, "items": items_status, **stats}


def _sync_checking(db, client, account, bank, date_from, today, stats, importer: _Importer) -> None:
    from app.routers.finances import _add_months, _get_monthly_salary
    from app.services.statement_import import resolve_checking_account

    acc_name, _ = resolve_checking_account(db, bank)
    acc = _ensure_account(db, acc_name, "checking")
    if account.get("balance") is not None:
        acc.balance = round(float(account["balance"]), 2)  # saldo vem atualizado da Pluggy

    monthly_salary = _get_monthly_salary(db, db.query(FinanceRecord).all())

    for tx in client.list_transactions(account["id"], date_from, today):
        amount = abs(float(tx.get("amount") or 0))
        if amount <= 0:
            continue
        if _is_own_transfer(tx):
            stats["own_transfers_ignored"] += 1
            continue
        date_iso = (tx.get("date") or "")[:10]
        desc = (tx.get("description") or "Lançamento").strip()
        ext_id = _ext("tx", tx["id"])
        note = f"Pluggy • {bank} • {tx.get('category') or 'sem categoria'}"

        if tx.get("type") == "CREDIT":
            cat = _category(tx)
            if monthly_salary > 0 and abs(amount - monthly_salary) < 0.01:
                cat = "salario"
            importer(ext_id, title=("Salário" if cat == "salario" else f"Recebido: {desc}"), amount=amount,
                     date_iso=date_iso, record_type="income", category=cat, account_name=acc_name,
                     status="paid", notes=note, match_types=("income",))
            continue

        low = desc.lower()
        if "fatura" in low or "credit card payment" in (tx.get("category") or "").lower():
            # Pagamento de fatura: marca a fatura como paga em vez de criar outro gasto
            bill = (
                db.query(FinanceRecord)
                .filter(
                    FinanceRecord.record_type == "card_bill",
                    FinanceRecord.category == "cartao",
                    FinanceRecord.amount.between(amount - 0.01, amount + 0.01),
                    FinanceRecord.due_date >= _add_months(date_iso, -1),
                    FinanceRecord.due_date <= _add_months(date_iso, 1),
                )
                .order_by(FinanceRecord.status.desc())
                .first()
            )
            if bill and bill.status != "paid":
                bill.status = "paid"
                stats["bills_marked_paid"] += 1
            # Nunca vira gasto: o valor já está contado na fatura do cartão (pagamento parcial inclusive)
            stats["own_transfers_ignored"] += 1
            continue

        importer(ext_id, title=desc, amount=amount, date_iso=date_iso, record_type="expense",
                 category=_category(tx), account_name=acc_name, status="paid", notes=note,
                 match_types=("expense", "card_bill"))


def _sync_card(db, client, account, bank, stats, importer: _Importer) -> None:
    from collections import Counter

    from app.routers.finances import _add_months, _format_month_label
    from app.services.statement_import import fingerprint, resolve_card_account

    credit = account.get("creditData") or {}
    card_name, _ = resolve_card_account(db, bank, f"Cartão {bank}")
    acc = _ensure_account(db, card_name, "credit_card")
    acc.account_type = "credit_card"
    if account.get("balance") is not None:
        acc.balance = round(abs(float(account["balance"])), 2)  # limite utilizado
    if credit.get("creditLimit") is not None:
        acc.credit_limit = round(float(credit["creditLimit"]), 2)

    # 1) Faturas fechadas: um lançamento por fatura (igual à importação de PDF)
    today = datetime.now().strftime("%Y-%m-%d")
    bills = sorted(client.list_bills(account["id"]), key=lambda b: b.get("dueDate") or "")
    billed_ids = {b["id"] for b in bills}
    bill_months: set[str] = set()
    for bill in bills:
        due = (bill.get("dueDate") or "")[:10]
        total = float(bill.get("totalAmount") or 0)
        if not due or total <= 0:
            continue
        bill_months.add(due[:7])
        paid = sum(float(p.get("amount") or 0) for p in (bill.get("payments") or []))
        # Fatura vencida conta como fechada: o que não foi pago já reaparece parcelado/financiado
        # nas faturas seguintes (ex.: "FIN PARC AUTOM"), então não fica como dívida duplicada
        closed = paid >= total - 0.01 or due < today
        importer(
            _ext("bill", bill["id"]), title=f"Fatura {card_name} ({_format_month_label(due[:7])})", amount=total,
            date_iso=due, record_type="card_bill", category="cartao", account_name=card_name,
            status="paid" if closed else "pending",
            notes=(f"Fatura via Pluggy • vence {due} • pago R$ {paid:.2f} de R$ {total:.2f}"
                   f" • mínimo R$ {float(bill.get('minimumPaymentAmount') or 0):.2f}"),
            match_types=("card_bill",), match_category="cartao", same_month=True,
        )
        stats["bills"] += 1

    last_bill = bills[-1] if bills else {}
    if last_bill:
        acc.due_day = _day(last_bill.get("dueDate")) or acc.due_day
        acc.closing_day = _day(last_bill.get("billClosingDate")) or acc.closing_day
    acc.due_day = acc.due_day or _day(credit.get("balanceDueDate"))
    due_day = acc.due_day or 10

    # Fatura aberta de um mês que já fechou vira a fatura fechada: remove a aberta para não somar duas vezes
    open_prefix = _ext("open", account["id"])
    for old in db.query(FinanceRecord).filter(FinanceRecord.external_id.like(open_prefix + "%")).all():
        if (old.due_date or "")[:7] in bill_months:
            db.delete(old)

    # 2) Compras ainda sem fatura (billId vazio): uma "fatura aberta" atualizada a cada sync
    since = (datetime.now() - timedelta(days=100)).strftime("%Y-%m-%d")
    open_txs = []
    for tx in client.list_transactions(account["id"], since):
        meta = tx.get("creditCardMetadata") or {}
        if meta.get("billId") in billed_ids:
            continue
        desc_low = (tx.get("description") or "").lower()
        if tx.get("type") == "CREDIT" and ("pagamento" in desc_low or "payment" in desc_low):
            continue  # pagamento da fatura anterior não abate a fatura aberta
        open_txs.append(tx)

    forecast = Counter(
        (t.get("creditCardMetadata") or {}).get("billForecastDate")
        for t in open_txs
        if (t.get("creditCardMetadata") or {}).get("billForecastDate")
    )
    if forecast:
        due_iso = f"{forecast.most_common(1)[0][0][:7]}-{due_day:02d}"
    elif last_bill.get("dueDate"):
        due_iso = _add_months(last_bill["dueDate"][:10], 1)
    else:
        due_iso = _add_months(datetime.now().strftime("%Y-%m-%d"), 1)

    lines, total_open = [], 0.0
    for tx in open_txs:
        amount = abs(float(tx.get("amount") or 0))
        value = -amount if tx.get("type") == "CREDIT" else amount  # estorno abate
        total_open += value
        lines.append(f"{(tx.get('date') or '')[:10]} {(tx.get('description') or '').strip()} R$ {value:.2f}")

        meta = tx.get("creditCardMetadata") or {}
        n, tot = meta.get("installmentNumber"), meta.get("totalInstallments")
        if not (n and tot) or tx.get("type") == "CREDIT":
            continue
        n, tot = int(n), int(tot)
        base = _clean_installment_title(tx.get("description") or "")

        def inst_ext(k: int, base=base, tot=tot) -> str:
            return _ext("inst", fingerprint(account["id"], base, tot, k))

        # Esta parcela já está na fatura aberta: tira a previsão dela, se existir
        prev = db.query(FinanceRecord).filter(FinanceRecord.external_id == inst_ext(n)).first()
        if prev and prev.status != "paid":
            db.delete(prev)
        # As próximas vencem nos meses seguintes
        for k in range(n + 1, tot + 1):
            importer(
                inst_ext(k), title=f"{base} (Parcela {k} de {tot})", amount=amount,
                date_iso=_add_months(due_iso, k - n), record_type="card_bill", category="parcelado",
                account_name=card_name, status="pending",
                notes=f"[PARCELADO {k}/{tot}] {card_name} • previsão via Pluggy",
                match_types=("card_bill",), match_category="parcelado", same_month=True,
            )

    total_open = round(total_open, 2)
    ext_id = _ext("open", f"{account['id']}:{due_iso[:7]}")
    notes = f"Fatura aberta via Pluggy ({len(open_txs)} lançamentos): " + "; ".join(lines[:80])
    rec = db.query(FinanceRecord).filter(FinanceRecord.external_id == ext_id).first()
    if rec:
        rec.amount, rec.notes, rec.due_date = total_open, notes, due_iso
    elif total_open > 0 and due_iso[:7] not in bill_months:
        importer(ext_id, title=f"Fatura aberta {card_name} ({_format_month_label(due_iso[:7])})",
                 amount=total_open, date_iso=due_iso, record_type="card_bill", category="cartao",
                 account_name=card_name, status="pending", notes=notes,
                 match_types=("card_bill",), match_category="cartao", same_month=True)
