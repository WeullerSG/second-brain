"""Conexão com o banco. Cada conta tem o próprio espaço:

- a conta principal usa o banco de sempre (schema "public" no PostgreSQL);
- as outras usam um schema próprio (PostgreSQL) ou um arquivo próprio (SQLite).

Login, convites e registro de acessos ficam só no banco principal. As rotas recebem a sessão
por `get_db`, que abre o espaço da conta identificada no login e recusa se não houver nenhuma.
"""
import re
import threading
from contextvars import ContextVar
from pathlib import Path

from fastapi import HTTPException, Request
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, declarative_base, sessionmaker

from app.config import settings

IS_POSTGRES = settings.DATABASE_URL.startswith("postgresql")
MAIN_ACCOUNT = "main"
_ACCOUNT_KEY = re.compile(r"conta_[0-9a-f]{12}")

connect_args = {"check_same_thread": False} if settings.DATABASE_URL.startswith("sqlite") else {}

engine = create_engine(
    settings.DATABASE_URL,
    connect_args=connect_args,
    pool_pre_ping=True,
)

# Banco principal: login, convites e os dados da conta principal
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, info={"account": MAIN_ACCOUNT})
Base = declarative_base()

# Conta do pedido em andamento (para o que não recebe a sessão do banco, como o cliente do Gemini)
current_account: ContextVar[str] = ContextVar("current_account", default=MAIN_ACCOUNT)

# Só existem no banco principal
CENTRAL_TABLES = {"users", "auth_sessions", "account_invites", "account_access_logs"}

_factories: dict[str, sessionmaker] = {MAIN_ACCOUNT: SessionLocal}
_factories_lock = threading.Lock()


def _account_engine(key: str) -> Engine:
    if not _ACCOUNT_KEY.fullmatch(key):
        raise ValueError("conta inválida")
    if IS_POSTGRES:
        # search_path só com o schema da conta: uma consulta não alcança as tabelas das outras
        return create_engine(
            settings.DATABASE_URL,
            connect_args={"options": f"-csearch_path={key}"},
            pool_pre_ping=True, pool_size=2, max_overflow=3,
        )
    main_file = Path(engine.url.database or "second_brain.db")
    return create_engine(
        f"sqlite:///{main_file.with_name(f'{main_file.stem}_{key}.db').as_posix()}",
        connect_args={"check_same_thread": False}, pool_pre_ping=True,
    )


def session_factory(key: str) -> sessionmaker:
    with _factories_lock:
        if key not in _factories:
            _factories[key] = sessionmaker(autocommit=False, autoflush=False, bind=_account_engine(key), info={"account": key})
        return _factories[key]


def account_of(db: Session) -> str:
    """Conta a que a sessão pertence."""
    return db.info["account"]


def init_db() -> None:
    """Inicializa as tabelas da conta principal e garante a extensão pgvector no PostgreSQL."""
    if IS_POSTGRES:
        try:
            with engine.begin() as conn:
                conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector;"))
        except Exception as exc:
            print(f"[DB Warning] Não foi possível criar extensão vector automaticamente: {exc}")

    from app import models  # noqa: F401
    Base.metadata.create_all(bind=engine)
    _add_missing_columns(engine)


def init_account(key: str) -> None:
    """Cria (ou atualiza) o espaço de uma conta."""
    from app import models  # noqa: F401

    if not _ACCOUNT_KEY.fullmatch(key):
        raise ValueError("conta inválida")
    if IS_POSTGRES:
        with engine.begin() as conn:
            conn.execute(text(f"CREATE SCHEMA IF NOT EXISTS {key}"))
    bind = session_factory(key).kw["bind"]
    Base.metadata.create_all(bind=bind, tables=[t for t in Base.metadata.sorted_tables if t.name not in CENTRAL_TABLES])
    _add_missing_columns(bind)


# Colunas criadas depois da primeira versão do banco (create_all não altera tabelas existentes)
NEW_COLUMNS = [
    ("schedule_notifications", "reminder_offsets", "JSON"),
    ("workout_exercises", "image_urls", "JSON"),
    ("workout_exercises", "youtube_url", "VARCHAR(300)"),
    ("finance_records", "external_id", "VARCHAR(64)"),
    ("finance_records", "excluded_reason", "VARCHAR(160)"),
    ("conversations", "agent_id", "INTEGER"),
    ("users", "account_key", "VARCHAR(40)"),
    ("users", "display_name", "VARCHAR(60)"),
    ("workout_plans", "folder", "VARCHAR(60)"),
    ("workout_sessions", "source_ref", "VARCHAR(80)"),
]


def _add_missing_columns(bind: Engine) -> None:
    insp = inspect(bind)
    for table, column, col_type in NEW_COLUMNS:
        if not insp.has_table(table):
            continue
        existing = {c["name"] for c in insp.get_columns(table)}
        if column not in existing:
            with bind.begin() as conn:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {col_type}"))


def get_central_db():
    """Login e contas: sempre o banco principal."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def get_db(request: Request):
    """Dados do usuário: o espaço da conta que o login identificou. Sem conta, recusa."""
    key = getattr(request.state, "account_key", None)
    if not key:
        raise HTTPException(status_code=401, detail="Login necessário.")
    db = session_factory(key)()
    db.info["name"] = getattr(request.state, "account_name", "") or ""
    try:
        yield db
    finally:
        db.close()
