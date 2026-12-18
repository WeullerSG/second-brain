"""Contas (administrador), registro de acessos e chaves da conta."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import settings
from app.database import account_of, get_central_db, get_db
from app.models import AccountAccessLog, AccountInvite, User
from app.services import accounts, secrets_store
from app.services.auth import _as_utc, _now

router = APIRouter(prefix="/api/accounts", tags=["Contas"])
connections_router = APIRouter(prefix="/api/settings/connections", tags=["Chaves da conta"])


def _me(request: Request, db: Session) -> User:
    user = db.get(User, request.state.user_id)
    if not user:
        raise HTTPException(status_code=401, detail="Login necessário.")
    return user


def _owner(request: Request, db: Session = Depends(get_central_db)) -> User:
    user = _me(request, db)
    if not accounts.is_owner(user):
        raise HTTPException(status_code=403, detail="Só o administrador pode fazer isso.")
    return user


class InviteCreate(BaseModel):
    name: str = Field(min_length=1, max_length=60)


@router.get("")
def list_accounts(db: Session = Depends(get_central_db), owner: User = Depends(_owner)):
    members = [u for u in db.query(User).order_by(User.id).all() if not accounts.is_owner(u)]
    pending = [i for i in db.query(AccountInvite).filter(AccountInvite.used_at.is_(None)).order_by(AccountInvite.id).all() if _as_utc(i.expires_at) > _now()]
    return {
        "members": [{"id": u.id, "username": u.username, "name": accounts.name_of(u), "created_at": u.created_at} for u in members],
        "invites": [{"id": i.id, "name": i.name, "expires_at": i.expires_at} for i in pending],
    }


@router.post("/invites")
def invite(payload: InviteCreate, db: Session = Depends(get_central_db), owner: User = Depends(_owner)):
    inv, token = accounts.create_invite(db, payload.name)
    # O código aparece só agora; no banco fica apenas o hash
    return {"id": inv.id, "name": inv.name, "token": token, "expires_at": inv.expires_at}


@router.delete("/invites/{invite_id}")
def cancel_invite(invite_id: int, db: Session = Depends(get_central_db), owner: User = Depends(_owner)):
    inv = db.get(AccountInvite, invite_id)
    if not inv or inv.used_at is not None:
        raise HTTPException(status_code=404, detail="Convite não encontrado.")
    db.delete(inv)
    db.commit()
    return {"status": "canceled"}


@router.post("/{user_id}/enter")
def enter(user_id: int, db: Session = Depends(get_central_db), owner: User = Depends(_owner)):
    target = db.get(User, user_id)
    if not target or accounts.is_owner(target):
        raise HTTPException(status_code=404, detail="Conta não encontrada.")
    accounts.enter_account(db, owner, target)
    return {"id": target.id, "name": accounts.name_of(target), "hours": accounts.ACCESS_HOURS}


@router.post("/leave")
def leave(db: Session = Depends(get_central_db), owner: User = Depends(_owner)):
    accounts.leave_accounts(db, owner)
    return {"status": "ok"}


@router.get("/access-log")
def access_log(request: Request, db: Session = Depends(get_central_db)):
    """Quando o administrador entrou na minha conta."""
    me = _me(request, db)
    rows = db.query(AccountAccessLog).filter(AccountAccessLog.user_id == me.id).order_by(AccountAccessLog.id.desc()).limit(20).all()
    admins = {u.id: accounts.name_of(u) for u in db.query(User).all()}
    return [{"by": admins.get(r.admin_id, "Administrador"), "entered_at": _as_utc(r.entered_at), "left_at": _as_utc(r.left_at) if r.left_at else None} for r in rows]


# ---------------------------------------------------------------- chaves da conta

class PluggyKeys(BaseModel):
    client_id: str = Field(min_length=10, max_length=200)
    client_secret: str = Field(min_length=10, max_length=300)
    item_ids: list[str] = Field(default_factory=list, max_length=20)


class GeminiKey(BaseModel):
    api_key: str = Field(min_length=10, max_length=300)


def _require_storage() -> None:
    if not secrets_store.can_store():
        raise HTTPException(status_code=503, detail="O servidor ainda não tem APP_SECRET_KEY no .env; as chaves não podem ser guardadas com segurança.")


def _status(db: Session) -> dict:
    _, _, source = secrets_store.pluggy_credentials(db)
    own_gemini = secrets_store.get_secret(db, secrets_store.GEMINI_KEY)
    server = settings.GEMINI_API_KEY not in ("", "sua_chave_gemini_aqui")
    return {
        "can_store": secrets_store.can_store(),
        "pluggy": {"source": source or None, "needs_retype": secrets_store.is_unreadable(db, secrets_store.PLUGGY_SECRET)},
        "gemini": {"source": "own" if own_gemini else ("server" if server else None), "needs_retype": secrets_store.is_unreadable(db, secrets_store.GEMINI_KEY)},
    }


@connections_router.get("")
def connections(db: Session = Depends(get_db)):
    return _status(db)


@connections_router.put("/pluggy")
def save_pluggy(payload: PluggyKeys, db: Session = Depends(get_db)):
    from app.services.pluggy import PluggyClient, PluggyError, clear_item_ids, save_item_id

    _require_storage()
    cid, sec = payload.client_id.strip(), payload.client_secret.strip()
    items = list(dict.fromkeys(i.strip() for i in payload.item_ids if i.strip()))
    client = PluggyClient(cid, sec)
    try:
        client.api_key()
    except PluggyError as exc:
        raise HTTPException(status_code=400, detail="A Pluggy recusou essas chaves. Confira se as duas são do mesmo aplicativo." if "401" in str(exc) or "403" in str(exc) or "400" in str(exc) else str(exc))
    for item in items:
        try:
            client.get_item(item)
        except PluggyError:
            raise HTTPException(status_code=400, detail=f"A conexão {item[:8]}... não foi encontrada com essas chaves.")
    # Trocou de aplicativo da Pluggy: as conexões antigas não valem para o novo
    if secrets_store.get_secret(db, secrets_store.PLUGGY_ID) not in (None, cid):
        clear_item_ids(db)
    secrets_store.set_secret(db, secrets_store.PLUGGY_ID, cid)
    secrets_store.set_secret(db, secrets_store.PLUGGY_SECRET, sec)
    for item in items:
        save_item_id(db, item)
    return _status(db)


@connections_router.delete("/pluggy")
def delete_pluggy(db: Session = Depends(get_db)):
    from app.services.pluggy import clear_item_ids

    if secrets_store.get_secret(db, secrets_store.PLUGGY_ID):
        clear_item_ids(db)
    secrets_store.clear_secret(db, secrets_store.PLUGGY_ID)
    secrets_store.clear_secret(db, secrets_store.PLUGGY_SECRET)
    return _status(db)


@connections_router.put("/gemini")
def save_gemini(payload: GeminiKey, db: Session = Depends(get_db)):
    _require_storage()
    key = payload.api_key.strip()
    error = _test_gemini(key)
    if error:
        raise HTTPException(status_code=400, detail=error)
    secrets_store.set_secret(db, secrets_store.GEMINI_KEY, key)
    return _status(db)


@connections_router.delete("/gemini")
def delete_gemini(db: Session = Depends(get_db)):
    secrets_store.clear_secret(db, secrets_store.GEMINI_KEY)
    return _status(db)


# ==================== PROVEDORES DE IA ====================
class AIKey(BaseModel):
    api_key: Optional[str] = Field(default=None, max_length=400)
    base_url: Optional[str] = Field(default=None, max_length=300)
    model: Optional[str] = Field(default=None, max_length=120)


class AIActive(BaseModel):
    provider: str
    model: Optional[str] = Field(default=None, max_length=120)


def _provider_or_404(pid: str) -> dict:
    from app.services import ai_providers

    if pid not in ai_providers.PROVIDERS:
        raise HTTPException(status_code=404, detail="Provedor de IA desconhecido.")
    return ai_providers.PROVIDERS[pid]


@connections_router.get("/ai")
def ai_status(db: Session = Depends(get_db)):
    from app.services import ai_providers

    return ai_providers.status(db)


@connections_router.put("/ai/active")
def ai_set_active(payload: AIActive, db: Session = Depends(get_db)):
    """Troca a IA em uso. Precisa já ter chave (e modelo) para o provedor escolhido."""
    from app.services import ai_providers
    from app.services.app_settings_store import set_setting

    info = _provider_or_404(payload.provider)
    if payload.model and payload.model.strip():
        ai_providers.set_model(db, payload.provider, payload.model)
    if not ai_providers.key_of(db, payload.provider):
        raise HTTPException(status_code=400, detail=f"Adicione a chave de {info['label']} antes de ativar.")
    if not ai_providers.model_of(db, payload.provider):
        raise HTTPException(status_code=400, detail="Escolha um modelo antes de ativar.")
    set_setting(db, ai_providers.ACTIVE_KEY, payload.provider)
    return ai_providers.status(db)


@connections_router.put("/ai/{pid}")
def ai_save(pid: str, payload: AIKey, db: Session = Depends(get_db)):
    """Testa a chave listando os modelos (não gasta geração) e guarda criptografada."""
    import json as _json

    from app.services import ai_providers
    from app.services.app_settings_store import set_setting

    info = _provider_or_404(pid)
    new_key = (payload.api_key or "").strip()
    if new_key:
        _require_storage()
    key = new_key or ai_providers.key_of(db, pid)
    if len(key) < 10:
        raise HTTPException(status_code=400, detail="Informe a chave da API.")
    try:
        base = ai_providers.base_url_of(db, pid)
        if pid == "custom" and payload.base_url is not None:
            base = ai_providers.check_base_url(payload.base_url)
        if not base and info["kind"] != "gemini":
            raise ai_providers.AIError("Informe o endereço da API (ex: https://api.exemplo.com/v1).")
        models = ai_providers.list_models(ai_providers.Provider(pid, info["label"], info["kind"], base, key, ""))
    except ai_providers.AIError as exc:
        raise HTTPException(status_code=400, detail=ai_providers.friendly_error(exc, info["label"]) if exc.status else str(exc))

    if new_key:
        secrets_store.set_secret(db, ai_providers._secret_key(pid), new_key)
    if pid == "custom":
        set_setting(db, "ai_base_url:custom", base)
    set_setting(db, f"ai_models:{pid}", _json.dumps(models[:400]))
    model = (payload.model or "").strip() or ai_providers.model_of(db, pid)
    if not model and models:
        model = (info.get("models") or models)[0] if info["kind"] == "anthropic" else ""
    if model:
        ai_providers.set_model(db, pid, model)
    return ai_providers.status(db)


@connections_router.delete("/ai/{pid}")
def ai_delete(pid: str, db: Session = Depends(get_db)):
    from app.services import ai_providers
    from app.services.app_settings_store import set_setting

    _provider_or_404(pid)
    secrets_store.clear_secret(db, ai_providers._secret_key(pid))
    if ai_providers.active_id(db) == pid and pid != "gemini":
        set_setting(db, ai_providers.ACTIVE_KEY, "gemini")
    return ai_providers.status(db)


def _test_gemini(key: str) -> Optional[str]:
    """Só lista os modelos: não gasta cota de geração."""
    from google import genai

    try:
        next(iter(genai.Client(api_key=key, http_options={"timeout": 15000}).models.list()), None)
        return None
    except Exception as exc:
        text = str(exc)
        if "API key" in text or "API_KEY" in text or "401" in text or "403" in text or "400" in text:
            return "O Gemini recusou essa chave."
        return "Não consegui testar a chave no Gemini agora. Tente de novo."
