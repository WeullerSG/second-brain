"""Contas: convite, criação do espaço e acesso do administrador.

A conta principal é a do administrador (a primeira criada). Ele pode entrar em outra conta para
configurar: a entrada dura 2 horas, aparece numa faixa na tela e fica registrada para o dono ver.
"""
import secrets
from datetime import timedelta
from typing import Optional

from sqlalchemy.orm import Session

from app.database import MAIN_ACCOUNT, SessionLocal, init_account, session_factory
from app.models import AccountAccessLog, AccountInvite, User
from app.services.auth import _as_utc, _hash_token, _now, hash_password

INVITE_DAYS = 7
ACCESS_HOURS = 2


def account_key_of(user: User) -> str:
    return user.account_key or MAIN_ACCOUNT


def is_owner(user: User) -> bool:
    return account_key_of(user) == MAIN_ACCOUNT


def name_of(user: User) -> str:
    return (user.display_name or user.username or "").strip()


def seed_account(key: str) -> None:
    """Biblioteca de exercícios e agentes padrão da conta."""
    from app.routers.agents import ensure_default_agents_seeded
    from app.routers.workouts import ensure_exercise_library_seeded
    from app.services.exercise_media import backfill_exercise_images
    from app.services.workout_agent import ensure_free_weights_seeded
    from app.services.workout_builder import ensure_cardio_seeded

    db = session_factory(key)()
    try:
        ensure_exercise_library_seeded(db)
        ensure_default_agents_seeded(db)
        ensure_cardio_seeded(db)
        ensure_free_weights_seeded(db)
        backfill_exercise_images(db)
    finally:
        db.close()


def prepare_all_accounts() -> None:
    """Na inicialização: atualiza o espaço de cada conta. Uma com problema não derruba as outras."""
    db = SessionLocal()
    try:
        keys = [u.account_key for u in db.query(User).all() if u.account_key and u.account_key != MAIN_ACCOUNT]
    finally:
        db.close()
    for key in keys:
        try:
            init_account(key)
            seed_account(key)
        except Exception as exc:
            print(f"[Contas] falha ao preparar {key}: {exc}")


# ---------------------------------------------------------------- convites

def create_invite(db: Session, name: str) -> tuple[AccountInvite, str]:
    token = secrets.token_urlsafe(24)
    inv = AccountInvite(token_hash=_hash_token(token), name=name.strip()[:60], expires_at=_now() + timedelta(days=INVITE_DAYS))
    db.add(inv)
    db.commit()
    db.refresh(inv)
    return inv, token


def find_invite(db: Session, token: str) -> Optional[AccountInvite]:
    inv = db.query(AccountInvite).filter(AccountInvite.token_hash == _hash_token(token or "")).first()
    if not inv or inv.used_at is not None or _as_utc(inv.expires_at) < _now():
        return None
    return inv


def accept_invite(db: Session, inv: AccountInvite, username: str, password: str, display_name: str) -> User:
    # Reserva o convite primeiro: dois envios ao mesmo tempo não criam duas contas
    claimed = (
        db.query(AccountInvite)
        .filter(AccountInvite.id == inv.id, AccountInvite.used_at.is_(None))
        .update({AccountInvite.used_at: _now()}, synchronize_session=False)
    )
    if not claimed:
        db.rollback()
        raise ValueError("Este convite já foi usado.")
    key = f"conta_{secrets.token_hex(6)}"
    user = User(username=username, password_hash=hash_password(password), display_name=(display_name or inv.name)[:60], account_key=key)
    db.add(user)
    db.flush()  # usuário repetido falha aqui, antes de criar o espaço
    init_account(key)
    db.commit()
    db.refresh(user)
    seed_account(key)
    return user


# ---------------------------------------------------------------- administrador em outra conta

def enter_account(db: Session, admin: User, target: User) -> None:
    leave_accounts(db, admin)
    db.add(AccountAccessLog(admin_id=admin.id, user_id=target.id, entered_at=_now()))
    db.commit()


def leave_accounts(db: Session, admin: User) -> None:
    for row in db.query(AccountAccessLog).filter(AccountAccessLog.admin_id == admin.id, AccountAccessLog.left_at.is_(None)).all():
        row.left_at = _now()
    db.commit()


def viewed_account(db: Session, admin: User, header: str) -> Optional[User]:
    """Conta em que o administrador entrou (só com entrada ativa e registrada)."""
    if not is_owner(admin) or not header.isdigit() or len(header) > 9:
        return None
    target = db.get(User, int(header))
    if not target or is_owner(target):
        return None
    row = (
        db.query(AccountAccessLog)
        .filter(AccountAccessLog.admin_id == admin.id, AccountAccessLog.user_id == target.id, AccountAccessLog.left_at.is_(None))
        .order_by(AccountAccessLog.id.desc())
        .first()
    )
    if not row or _as_utc(row.entered_at) + timedelta(hours=ACCESS_HOURS) < _now():
        return None
    return target
