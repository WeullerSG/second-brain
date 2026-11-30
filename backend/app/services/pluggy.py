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
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.config import settings
from app.database import account_of
from app.models import FinanceAccount, FinanceRecord

ITEM_IDS_KEY = "pluggy_item_ids"
LAST_SYNC_KEY = "pluggy_last_sync"
RULES_VERSION_KEY = "pluggy_rules_version"
RULES_VERSION = "3"  # mudou a regra de cálculo: a próxima sync recalcula o histórico
_SYNC_LOCKS: dict[str, threading.Lock] = {}  # um por conta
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
            raise PluggyError("Preencha as chaves da Pluggy em Configurações (dashboard.pluggy.ai).")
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


def get_client(db: Session) -> PluggyClient:
    from app.services.secrets_store import pluggy_credentials

    client_id, client_secret, _ = pluggy_credentials(db)
    return PluggyClient(client_id, client_secret)


# ---------------------------------------------------------------- itens salvos

def saved_item_ids(db: Session) -> list[str]:
    from app.services.app_settings_store import get_setting

    try:
        stored = json.loads(get_setting(db, ITEM_IDS_KEY) or "[]")
    except ValueError:
        stored = []
    # As conexões do .env são da conta principal, e só valem com as chaves do .env
    from app.services.secrets_store import pluggy_credentials

    from_env = []
    if pluggy_credentials(db)[2] == "server":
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


def clear_item_ids(db: Session) -> None:
    from app.services.app_settings_store import set_setting

    set_setting(db, ITEM_IDS_KEY, "[]")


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


def _plain(text: str) -> str:
    from app.services.statement_import import _plain as plain

    return plain(text or "")


def _local_dt(tx: dict) -> Optional[datetime]:
    """Data/hora no Brasil. No extrato da conta a Pluggy manda a hora em UTC."""
    raw = (tx.get("date") or "")[:19]
    try:
        dt = datetime.strptime(raw, "%Y-%m-%dT%H:%M:%S")
    except ValueError:
        return _to_date(raw)
    if (dt.hour, dt.minute, dt.second) == (0, 0, 0):
        return dt  # só a data, sem hora: não desloca
    return dt - timedelta(hours=3)


def _is_card_recharge(tx: dict) -> bool:
    return tx.get("type") == "CREDIT" and "recarga em carteira via cart" in _plain(tx.get("description"))


def _is_own_transfer(tx: dict) -> bool:
    """Dinheiro que só mudou de lugar: entre contas suas, cofrinho ou recarga com o cartão."""
    cat = _plain(tx.get("category"))
    desc = _plain(tx.get("description"))
    return (
        "same person transfer" in cat
        or "recarga em carteira via cart" in desc
        or "retirada de saldo por lastro" in desc
        or "carteira cofrinho" in desc
    )


def _is_bill_payment(tx: dict) -> bool:
    return "pagamento de fatura" in _plain(tx.get("description")) or "credit card payment" in _plain(tx.get("category"))


def _cash_parts(txs: list[dict]) -> dict[str, float]:
    """Quanto de cada PIX "com cartão" saiu mesmo do saldo da conta.

    No mesmo minuto do PIX aparece uma recarga com o valor exato pago no cartão.
    Essa parte já vem na fatura; só o resto é gasto da conta.
    """
    recharges = [[_local_dt(t), abs(float(t.get("amount") or 0))] for t in txs if _is_card_recharge(t)]
    parts: dict[str, float] = {}
    for tx in txs:
        if tx.get("type") != "DEBIT" or not re.search(r"com cartao\s*$", _plain(tx.get("description"))):
            continue
        amount, when = abs(float(tx.get("amount") or 0)), _local_dt(tx)
        near = [r for r in recharges if r[0] and when and abs((r[0] - when).total_seconds()) <= 180 and r[1] <= amount + 0.01]
        if near:
            best = min(near, key=lambda r: abs((r[0] - when).total_seconds()))
            recharges.remove(best)
            parts[tx["id"]] = round(max(0.0, amount - best[1]), 2)
        else:
            parts[tx["id"]] = 0.0  # tudo no cartão
    return parts


class _Importer:
    """Grava lançamentos da Pluggy sem duplicar.

    - external_id = id da Pluggy: ressincronizar não duplica.
    - Se o mesmo valor já existe na mesma conta (lançado à mão ou importado de PDF), liga ao
      da Pluggy em vez de criar outro.
    - Se você reconectar o banco, os ids mudam: o lançamento antigo é religado ao id novo.
    - Lançamentos da Pluggy que você excluir não voltam.
    """

    def __init__(self, db: Session, stats: dict, refresh: bool):
        from app.services.statement_import import _ignored

        self.db = db
        self.stats = stats
        self.refresh = refresh  # recalcula também os lançamentos já importados (regra nova)
        self.ignored = _ignored(db)
        self.used: set[int] = set()
        self.live: set[str] = set()  # external_ids que a Pluggy devolveu agora

    def get(self, ext_id: str) -> Optional[FinanceRecord]:
        return self.db.query(FinanceRecord).filter(FinanceRecord.external_id == ext_id).first()

    def drop(self, ext_id: str, reason: str) -> None:
        """Tira do cálculo algo importado antes que não é gasto nem receita."""
        rec = self.get(ext_id)
        if not rec:
            return
        if (rec.notes or "").startswith(("Pluggy •", "Fatura via Pluggy")) and "Confirmado pela Pluggy" not in (rec.notes or ""):
            self.db.delete(rec)
        elif not rec.excluded_reason:
            rec.excluded_reason = reason
        self.db.flush()
        self.stats["removed"] += 1

    def __call__(self, ext_id: str, *, title: str, amount: float, date_iso: str, record_type: str, category: str,
                 account_name: str, status: str, notes: str, match_category: Optional[str] = None,
                 same_month: bool = False, always_update: bool = False, relink_from: Optional[str] = None,
                 window_days: int = 3) -> str:
        from app.services.statement_import import remember_deleted

        db = self.db
        amount = round(amount, 2)
        if ext_id in self.ignored:
            return self._count("skipped")
        existing = self.get(ext_id)
        if existing:
            self.used.add(existing.id)
            if always_update:
                existing.amount, existing.due_date, existing.status = amount, date_iso, status
                existing.account_name, existing.notes = account_name, notes
            elif self.refresh and (existing.notes or "").startswith("Pluggy •"):
                existing.amount, existing.due_date = amount, date_iso
            return self._count("skipped")

        target = _to_date(date_iso) or datetime.now()

        def in_window(q, days: int):
            if same_month:
                return q.filter(FinanceRecord.due_date.like(date_iso[:7] + "%"))
            return q.filter(
                FinanceRecord.due_date >= (target - timedelta(days=days)).strftime("%Y-%m-%d"),
                FinanceRecord.due_date <= (target + timedelta(days=days)).strftime("%Y-%m-%d") + "~",
            )

        base = db.query(FinanceRecord).filter(
            FinanceRecord.record_type == record_type,
            FinanceRecord.account_name == account_name,
            FinanceRecord.excluded_reason.is_(None),
            FinanceRecord.amount.between(amount - 0.01, amount + 0.01),
        )
        if match_category:
            base = base.filter(FinanceRecord.category == match_category)

        own = in_window(base.filter((FinanceRecord.external_id.is_(None)) | (~FinanceRecord.external_id.like("plg:%"))), window_days)
        candidates = [r for r in own.all() if r.id not in self.used]
        if not candidates and relink_from:
            # Banco reconectado: mesmo lançamento, mas a Pluggy trocou o id
            prefix = ext_id.rsplit(":", 1)[0]
            old = in_window(base.filter(FinanceRecord.external_id.like(prefix + ":%"), FinanceRecord.due_date >= relink_from), 1)
            candidates = [r for r in old.all() if r.id not in self.used and r.external_id not in self.live]
        if candidates:
            match = min(candidates, key=lambda r: abs(((_to_date(r.due_date) or target) - target).days))
            if match.external_id and not match.external_id.startswith("plg:"):
                remember_deleted(db, match.external_id)  # reenviar o PDF não recria esse lançamento
                self.ignored.add(match.external_id)
            match.external_id = ext_id
            if always_update or status == "paid":
                match.status = status
            if not (match.notes or "").startswith(("Pluggy •", "Fatura via Pluggy")):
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
    # Um clique duplo não pode rodar duas sincronizações ao mesmo tempo (duplicaria lançamentos)
    lock = _SYNC_LOCKS.setdefault(account_of(db), threading.Lock())
    if not lock.acquire(blocking=False):
        raise PluggyError("Já existe uma sincronização em andamento; aguarde ela terminar.")
    try:
        return _sync(db, client or get_client(db))
    except Exception:
        db.rollback()
        raise
    finally:
        lock.release()


def _sync(db: Session, client: PluggyClient) -> dict[str, Any]:
    from app.services.app_settings_store import get_setting, set_setting
    from app.services.finance_dedupe import COVERAGE_KEY, find_duplicates, load_coverage

    item_ids = saved_item_ids(db)
    if not item_ids:
        return {"synced": False, "reason": "no_items"}

    today = datetime.now().strftime("%Y-%m-%d")
    last = get_setting(db, LAST_SYNC_KEY)
    refresh = get_setting(db, RULES_VERSION_KEY) != RULES_VERSION
    if last and not refresh:
        date_from = (datetime.strptime(last[:10], "%Y-%m-%d") - timedelta(days=RESYNC_OVERLAP_DAYS)).strftime("%Y-%m-%d")
    else:
        date_from = (datetime.now() - timedelta(days=FIRST_SYNC_DAYS)).strftime("%Y-%m-%d")
        oldest = (
            db.query(FinanceRecord.due_date)
            .filter(FinanceRecord.external_id.like("plg:tx:%"))
            .order_by(FinanceRecord.due_date.asc())
            .first()
        )
        if refresh and oldest and oldest[0]:
            date_from = min(date_from, oldest[0][:10])

    stats = {"created": 0, "linked": 0, "skipped": 0, "removed": 0, "bills": 0, "accounts": 0,
             "bills_marked_paid": 0, "own_transfers_ignored": 0, "repeated_accounts": 0}
    items_status: list[dict] = []
    failed = False

    # 1) Baixa tudo antes de gravar: se a Pluggy cair no meio, nada fica pela metade
    batches: list[dict] = []
    seen: set[tuple] = set()
    for item_id in item_ids:
        try:
            item = client.get_item(item_id)
            fetched = []
            for account in client.list_accounts(item_id):
                # A mesma conta em duas conexões (ex.: MeuPluggy conectado duas vezes) entra uma vez só
                key = (account.get("type"), re.sub(r"\D", "", str(account.get("number") or "")), account.get("name"))
                if key[1] and key in seen:
                    stats["repeated_accounts"] += 1
                    continue
                is_card = account.get("type") == "CREDIT"
                since = (datetime.now() - timedelta(days=100)).strftime("%Y-%m-%d") if is_card else date_from
                fetched.append({
                    "account": account,
                    "bank": _bank_label(item, account),
                    "txs": client.list_transactions(account["id"], since, None if is_card else today),
                    "bills": client.list_bills(account["id"]) if is_card else [],
                })
                seen.add(key)
            batches.extend(fetched)
        except PluggyError as exc:
            failed = True
            items_status.append({"item_id": item_id, "error": str(exc)})
            continue
        items_status.append({
            "item_id": item_id,
            "connector": (item.get("connector") or {}).get("name"),
            "status": item.get("status"),
            "execution_status": item.get("executionStatus"),
            "last_updated_at": item.get("lastUpdatedAt"),
        })

    # 2) Grava
    importer = _Importer(db, stats, refresh)
    coverage = load_coverage(db)
    connected_cards = {b["bank"] for b in batches if b["account"].get("type") == "CREDIT"}
    for b in batches:
        prefix = "bill" if b["account"].get("type") == "CREDIT" else "tx"
        importer.live |= {_ext(prefix, x["id"]) for x in (b["bills"] if prefix == "bill" else b["txs"])}
    for b in sorted(batches, key=lambda b: 0 if b["account"].get("type") == "CREDIT" else 1):
        if b["account"].get("type") == "CREDIT":
            name, info = _sync_card(db, b, stats, importer)
        else:
            name, info = _sync_checking(db, b, date_from, today, stats, importer, b["bank"] in connected_cards)
            if name in coverage:
                info["from"] = min(info["from"], coverage[name].get("from") or info["from"])
        coverage[name] = info
        stats["accounts"] += 1

    if not failed:
        set_setting(db, LAST_SYNC_KEY, today)
        set_setting(db, RULES_VERSION_KEY, RULES_VERSION)
    set_setting(db, COVERAGE_KEY, json.dumps(coverage))
    db.commit()
    return {"synced": True, "date_from": date_from, "items": items_status,
            "possible_duplicates": len(find_duplicates(db)), **stats}


def _sync_checking(db, batch, date_from, today, stats, importer: _Importer, card_connected: bool) -> tuple[str, dict]:
    from app.routers.finances import _add_months, _get_monthly_salary
    from app.services.statement_import import resolve_checking_account

    account, bank, txs = batch["account"], batch["bank"], batch["txs"]
    acc_name, _ = resolve_checking_account(db, bank)
    acc = _ensure_account(db, acc_name, "checking")
    if account.get("balance") is not None:
        acc.balance = round(float(account["balance"]), 2)

    monthly_salary = _get_monthly_salary(db, db.query(FinanceRecord).all())
    cash = _cash_parts(txs)
    relink_from = (_to_date(date_from) + timedelta(days=2)).strftime("%Y-%m-%d")

    for tx in txs:
        amount = abs(float(tx.get("amount") or 0))
        ext_id = _ext("tx", tx["id"])
        if amount <= 0 or tx.get("status") == "PENDING":
            continue  # pendente pode mudar de id/valor; entra quando for confirmado
        if _is_own_transfer(tx):
            importer.drop(ext_id, "Dinheiro que só mudou de lugar (entre contas suas, cofrinho ou recarga)")
            stats["own_transfers_ignored"] += 1
            continue
        when = _local_dt(tx)
        date_iso = when.strftime("%Y-%m-%d") if when else (tx.get("date") or "")[:10]
        desc = (tx.get("description") or "Lançamento").strip()
        note = f"Pluggy • {bank} • {tx.get('category') or 'sem categoria'}"

        if tx.get("type") == "CREDIT":
            cat = _category(tx)
            if monthly_salary > 0 and abs(amount - monthly_salary) < 0.01:
                cat = "salario"
            importer(ext_id, title=("Salário" if cat == "salario" else f"Recebido: {desc}"), amount=amount,
                     date_iso=date_iso, record_type="income", category=cat, account_name=acc_name,
                     status="paid", notes=note, relink_from=relink_from)
            continue

        if _is_bill_payment(tx):
            if card_connected:
                # O cartão está conectado: o pagamento já vem na própria fatura
                importer.drop(ext_id, "Pagamento de fatura: já contado na fatura do cartão")
                stats["own_transfers_ignored"] += 1
                continue
            bill = (
                db.query(FinanceRecord)
                .filter(
                    FinanceRecord.record_type == "card_bill",
                    FinanceRecord.category == "cartao",
                    FinanceRecord.excluded_reason.is_(None),
                    FinanceRecord.amount.between(amount - 0.01, amount + 0.01),
                    FinanceRecord.due_date >= _add_months(date_iso, -1),
                    FinanceRecord.due_date <= _add_months(date_iso, 1),
                )
                .order_by(FinanceRecord.status.desc())
                .first()
            )
            if bill:
                if bill.status != "paid":
                    bill.status = "paid"
                    stats["bills_marked_paid"] += 1
                continue

        if tx["id"] in cash:
            if cash[tx["id"]] <= 0.01:
                importer.drop(ext_id, "PIX pago com o cartão: já contado na fatura")
                stats["own_transfers_ignored"] += 1
                continue
            full, amount = amount, cash[tx["id"]]
            note += f" • PIX de R$ {full:.2f}: R$ {full - amount:.2f} no cartão (na fatura) e R$ {amount:.2f} do saldo"
            linked = importer.get(ext_id)
            if importer.refresh and linked and abs(linked.amount - full) < 0.01:
                linked.amount = amount
        importer(ext_id, title=desc, amount=amount, date_iso=date_iso, record_type="expense",
                 category=_category(tx), account_name=acc_name, status="paid", notes=note, relink_from=relink_from)

    return acc_name, {"type": "checking", "from": date_from, "to": today}


def _closing_before(due_iso: str, closing_day: Optional[int]) -> str:
    """Fechamento da fatura que vence em due_iso, quando o banco não informa a data."""
    due = _to_date(due_iso)
    if not due:
        return ""
    if not closing_day:
        return (due - timedelta(days=7)).strftime("%Y-%m-%d")
    day = due - timedelta(days=1)
    for _ in range(31):
        if day.day == closing_day:
            break
        day -= timedelta(days=1)
    else:
        day = due - timedelta(days=7)
    return day.strftime("%Y-%m-%d")


def _sync_card(db, batch, stats, importer: _Importer) -> tuple[str, dict]:
    from collections import Counter

    from app.routers.finances import _add_months, _format_month_label
    from app.services.statement_import import fingerprint, resolve_card_account

    account, bank = batch["account"], batch["bank"]
    credit = account.get("creditData") or {}
    card_name, _ = resolve_card_account(db, bank, f"Cartão {bank}")
    acc = _ensure_account(db, card_name, "credit_card")
    acc.account_type = "credit_card"
    if account.get("balance") is not None:
        acc.balance = round(abs(float(account["balance"])), 2)  # limite utilizado
    if credit.get("creditLimit") is not None:
        acc.credit_limit = round(float(credit["creditLimit"]), 2)

    bills = sorted((b for b in batch["bills"] if b.get("dueDate")), key=lambda b: b["dueDate"])
    billed_ids = {b["id"] for b in bills}
    last_bill = bills[-1] if bills else {}
    last_closing = (last_bill.get("billClosingDate") or "")[:10]
    today = datetime.now().strftime("%Y-%m-%d")
    due_day = _day(last_bill.get("dueDate")) or _day(credit.get("balanceDueDate")) or acc.due_day or 10
    if last_bill:
        open_due = _add_months(last_bill["dueDate"][:10], 1)
        last_closing = last_closing or _closing_before(last_bill["dueDate"][:10], acc.closing_day)
    else:
        # Banco sem lista de faturas: usa só o ciclo atual (e não meses de compras)
        closing_day = _day(credit.get("balanceCloseDate")) or acc.closing_day
        open_due = f"{today[:7]}-{due_day:02d}"
        while _closing_before(open_due, closing_day) <= today:
            open_due = _add_months(open_due, 1)
        last_closing = _closing_before(_add_months(open_due, -1), closing_day)
    next_closing = _closing_before(open_due, _day(last_closing))

    open_txs, future_txs, late_payments = [], [], 0.0
    for tx in batch["txs"]:
        meta = tx.get("creditCardMetadata") or {}
        if meta.get("billId") in billed_ids or (last_closing and (tx.get("date") or "")[:10] < last_closing):
            continue
        if tx.get("type") == "CREDIT" and ("pagamento" in _plain(tx.get("description")) or "payment" in _plain(tx.get("description"))):
            late_payments += abs(float(tx.get("amount") or 0))  # paga a última fatura, não abate a aberta
            continue
        # Alguns bancos já mandam as parcelas dos próximos meses: não são da fatura aberta
        forecast_month = str(meta.get("billForecastDate") or "")[:7]
        if forecast_month > open_due[:7] or (not forecast_month and (tx.get("date") or "")[:10] > max(next_closing, today)):
            future_txs.append(tx)
            continue
        open_txs.append(tx)

    # 1) Faturas fechadas: vale o que foi PAGO. O que sobrou de uma fatura antiga já está
    #    dentro da seguinte (rotativo/parcelamento), então contar o total somaria duas vezes.
    bill_months: list[str] = []
    for bill in bills:
        due, total = bill["dueDate"][:10], float(bill.get("totalAmount") or 0)
        if total <= 0:
            continue
        is_last = bill["id"] == last_bill["id"]
        bill_months.append(due[:7])
        paid = sum(float(p.get("amount") or 0) for p in (bill.get("payments") or []))
        if is_last:
            paid = max(paid, late_payments)
        rest = round(max(0.0, total - paid), 2)
        ext_id, rest_id = _ext("bill", bill["id"]), _ext("rest", bill["id"])
        title = f"Fatura {card_name} ({_format_month_label(due[:7])})"
        notes = f"Fatura via Pluggy • vence {due} • total R$ {total:.2f} • pago R$ {paid:.2f}"
        if not is_last and rest > 0.01:
            notes += f" • R$ {rest:.2f} foi para a fatura seguinte"

        if paid <= 0.01 and not is_last:
            importer.drop(ext_id, "Fatura não paga: o valor foi para a fatura seguinte")
        else:
            common = dict(date_iso=due, record_type="card_bill", category="cartao", account_name=card_name, always_update=True)
            current = importer.get(ext_id)
            if not current:
                # Liga a fatura já importada de PDF (mesmo mês, valor total) antes de gravar o valor pago
                pdf = [
                    r for r in db.query(FinanceRecord).filter(
                        FinanceRecord.record_type == "card_bill", FinanceRecord.category == "cartao",
                        FinanceRecord.excluded_reason.is_(None),
                        FinanceRecord.due_date.like(due[:7] + "%"),
                    ).all()
                    # do PDF/à mão (mesmo valor), ou a mesma fatura com id antigo (banco reconectado)
                    if (not (r.external_id or "").startswith("plg:") and abs(r.amount - total) <= 0.01)
                    or ((r.external_id or "").startswith("plg:bill:") and r.account_name == card_name
                        and r.external_id not in importer.live)
                ]
                if pdf and ext_id not in importer.ignored:
                    old = pdf[0].external_id
                    pdf[0].external_id = ext_id
                    if old and not old.startswith("plg:"):
                        from app.services.statement_import import remember_deleted

                        remember_deleted(db, old)
                    db.flush()
            is_paid = paid > 0.01
            importer(ext_id, title=title, amount=paid if is_paid else total,
                     status="paid" if is_paid else "pending", notes=notes, **common)
            if is_last and is_paid and rest > 0.01:
                importer(rest_id, title=f"Restante da {title}", amount=rest, status="pending",
                         notes=f"Fatura via Pluggy • falta pagar R$ {rest:.2f} de R$ {total:.2f}", **common)
        if not (is_last and paid > 0.01 and rest > 0.01):
            importer.drop(rest_id, "Restante já pago ou levado para a fatura seguinte")
        stats["bills"] += 1

    if last_bill:
        acc.due_day = _day(last_bill.get("dueDate")) or acc.due_day
        acc.closing_day = _day(last_bill.get("billClosingDate")) or acc.closing_day
    acc.due_day = acc.due_day or _day(credit.get("balanceDueDate"))

    # 2) Fatura aberta: compras ainda sem fatura, num lançamento só, recalculado a cada sync
    due_iso = open_due

    keep: set[str] = set()
    lines, total_open, seen_inst = [], 0.0, Counter()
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
        # Duas compras iguais (mesma loja e nº de parcelas) não podem virar uma só
        purchase = str(meta.get("purchaseDate") or meta.get("transactionDateTime") or "")[:10]
        seen_inst[(base, tot, n, purchase)] += 1
        dup = seen_inst[(base, tot, n, purchase)]
        for k in range(n + 1, tot + 1):
            ext_id = _ext("inst", fingerprint(card_name, base, tot, purchase, dup, k))
            keep.add(ext_id)
            importer(
                ext_id, title=f"{base} (Parcela {k} de {tot})", amount=amount,
                date_iso=_add_months(due_iso, k - n), record_type="card_bill", category="parcelado",
                account_name=card_name, status="pending", always_update=True,
                notes=f"[PARCELADO {k}/{tot}] {card_name} • previsão via Pluggy",
                match_category="parcelado", same_month=True,
            )

    # Parcelas que o banco já mandou para os próximos meses (mesmo id da previsão: não duplica)
    for tx in sorted(future_txs, key=lambda t: t.get("date") or ""):
        meta = tx.get("creditCardMetadata") or {}
        amount = abs(float(tx.get("amount") or 0))
        if tx.get("type") == "CREDIT" or amount <= 0:
            continue
        month = str(meta.get("billForecastDate") or "")[:7]
        if not month:
            # sem previsão do banco: calcula a fatura pela data da compra
            due_f = open_due
            while (tx.get("date") or "")[:10] > _closing_before(due_f, _day(last_closing)):
                due_f = _add_months(due_f, 1)
            month = due_f[:7]
        n, tot = meta.get("installmentNumber"), meta.get("totalInstallments")
        base = _clean_installment_title(tx.get("description") or "")
        if n and tot:
            purchase = str(meta.get("purchaseDate") or meta.get("transactionDateTime") or "")[:10]
            seen_inst[("f", base, int(tot), int(n), purchase)] += 1
            ext_id = _ext("inst", fingerprint(card_name, base, int(tot), purchase, seen_inst[("f", base, int(tot), int(n), purchase)], int(n)))
            title, notes = f"{base} (Parcela {n} de {tot})", f"[PARCELADO {n}/{tot}] {card_name} • lançada pelo banco"
        else:
            ext_id = _ext("inst", fingerprint(card_name, tx["id"]))
            title, notes = base, f"[FATURA FUTURA] {card_name} • lançada pelo banco"
        if ext_id in keep:
            continue
        keep.add(ext_id)
        importer(ext_id, title=title, amount=amount, date_iso=f"{month}-{due_day:02d}", record_type="card_bill",
                 category="parcelado", account_name=card_name, status="pending", always_update=True, notes=notes,
                 match_category="parcelado", same_month=True)

    total_open = round(total_open, 2)
    open_id = _ext("open", fingerprint(card_name, due_iso[:7]))
    if total_open > 0:
        keep.add(open_id)
        importer(open_id, title=f"Fatura aberta {card_name} ({_format_month_label(due_iso[:7])})",
                 amount=total_open, date_iso=due_iso, record_type="card_bill", category="cartao",
                 account_name=card_name, status="pending", always_update=True,
                 notes=f"Fatura aberta via Pluggy ({len(open_txs)} lançamentos): " + "; ".join(lines[:80]))

    # 3) Previsões antigas (fatura que fechou, parcela que já entrou ou foi antecipada) saem da conta
    stale = db.query(FinanceRecord).filter(
        FinanceRecord.account_name == card_name,
        FinanceRecord.status == "pending",
        (FinanceRecord.external_id.like("plg:inst:%")) | (FinanceRecord.external_id.like("plg:open:%")),
    ).all()
    for rec in stale:
        # Logo após o fechamento ainda não há compras novas: as parcelas futuras continuam valendo
        waiting = not open_txs and rec.external_id.startswith("plg:inst:") and (rec.due_date or "")[:7] not in bill_months
        if rec.external_id not in keep and not waiting:
            db.delete(rec)
            stats["removed"] += 1
    db.flush()

    return card_name, {"type": "credit_card", "from": (bills[0]["dueDate"][:10] if bills else due_iso),
                       "bill_months": bill_months, "open_month": due_iso[:7]}
