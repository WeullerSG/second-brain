"""Chaves de cada conta (Pluggy, Gemini), criptografadas no banco da própria conta.

A chave-mestra fica só no .env do servidor (APP_SECRET_KEY). Os valores nunca voltam para a tela.
"""
import base64
import hashlib
from typing import Optional

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy.orm import Session

from app.config import settings
from app.database import MAIN_ACCOUNT, account_of, current_account, session_factory
from app.services.app_settings_store import get_setting, set_setting

PREFIX = "enc:v1:"
PLUGGY_ID = "secret:pluggy_client_id"
PLUGGY_SECRET = "secret:pluggy_client_secret"
GEMINI_KEY = "secret:gemini_api_key"


def can_store() -> bool:
    return len(settings.APP_SECRET_KEY) >= 32


def _fernet() -> Fernet:
    if not can_store():
        raise RuntimeError("Defina APP_SECRET_KEY (32 caracteres ou mais) no .env do servidor.")
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(settings.APP_SECRET_KEY.encode()).digest()))


def set_secret(db: Session, key: str, value: str) -> None:
    set_setting(db, key, PREFIX + _fernet().encrypt(value.encode()).decode())


def clear_secret(db: Session, key: str) -> None:
    set_setting(db, key, "")


def get_secret(db: Session, key: str) -> Optional[str]:
    raw = get_setting(db, key) or ""
    if not raw.startswith(PREFIX) or not can_store():
        return None
    try:
        return _fernet().decrypt(raw[len(PREFIX):].encode()).decode()
    except InvalidToken:
        return None  # chave-mestra trocada: precisa digitar de novo


def is_unreadable(db: Session, key: str) -> bool:
    return bool(get_setting(db, key)) and get_secret(db, key) is None


def pluggy_credentials(db: Session) -> tuple[str, str, str]:
    """(client_id, client_secret, origem). As chaves do .env servem só à conta principal."""
    cid, sec = get_secret(db, PLUGGY_ID), get_secret(db, PLUGGY_SECRET)
    if cid and sec:
        return cid, sec, "own"
    if account_of(db) == MAIN_ACCOUNT and settings.PLUGGY_CLIENT_ID and settings.PLUGGY_CLIENT_SECRET:
        return settings.PLUGGY_CLIENT_ID, settings.PLUGGY_CLIENT_SECRET, "server"
    return "", "", ""


def gemini_key_for_current_account() -> str:
    """Chave própria da conta do pedido ou, se não houver, a do servidor."""
    db = session_factory(current_account.get())()
    try:
        return get_secret(db, GEMINI_KEY) or settings.GEMINI_API_KEY
    finally:
        db.close()
