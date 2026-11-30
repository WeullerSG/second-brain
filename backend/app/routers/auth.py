from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_central_db
from app.models import User
from app.services import accounts, auth

router = APIRouter(prefix="/api/auth", tags=["Login"])


class Credentials(BaseModel):
    username: str = Field(..., min_length=3, max_length=60)
    password: str = Field(..., min_length=8, max_length=200)


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(..., min_length=8, max_length=200)


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    return forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "?")


@router.get("/status")
def auth_status(authorization: str | None = Header(default=None), db: Session = Depends(get_central_db)):
    """Diz se já existe usuário cadastrado e se o token enviado é válido."""
    user = auth.get_user_by_token(db, auth.token_from_header(authorization))
    return {
        "has_user": db.query(User).count() > 0,
        "authenticated": user is not None,
        "username": user.username if user else None,
        "account_id": user.id if user else None,
        "display_name": accounts.name_of(user) if user else None,
        "is_owner": accounts.is_owner(user) if user else False,
    }


@router.post("/setup")
def setup_first_user(payload: Credentials, db: Session = Depends(get_central_db)):
    """Cria o primeiro usuário (administrador). Depois disso, só por convite."""
    if db.query(User).count() > 0:
        raise HTTPException(status_code=403, detail="O usuário já foi criado. Faça login.")
    user = User(username=payload.username.strip().lower(), password_hash=auth.hash_password(payload.password))
    db.add(user)
    db.commit()
    db.refresh(user)
    return {"token": auth.create_session(db, user), "username": user.username}


@router.post("/login")
def login(payload: Credentials, request: Request, db: Session = Depends(get_central_db)):
    ip = _client_ip(request)
    if auth.too_many_failures(ip):
        raise HTTPException(status_code=429, detail="Muitas tentativas. Aguarde alguns minutos.")
    user = db.query(User).filter(User.username == payload.username.strip().lower()).first()
    if not user or not auth.verify_password(payload.password, user.password_hash):
        auth.register_failure(ip)
        raise HTTPException(status_code=401, detail="Usuário ou senha incorretos.")
    auth.clear_failures(ip)
    return {"token": auth.create_session(db, user), "username": user.username}


class InviteCode(BaseModel):
    token: str = Field(..., min_length=10, max_length=100)


class InviteAccept(Credentials):
    token: str = Field(..., min_length=10, max_length=100)
    display_name: str = Field(default="", max_length=60)


def _invite_or_fail(db: Session, request: Request, token: str):
    ip = _client_ip(request)
    if auth.too_many_failures(ip):
        raise HTTPException(status_code=429, detail="Muitas tentativas. Aguarde alguns minutos.")
    inv = accounts.find_invite(db, token)
    if not inv:
        auth.register_failure(ip)
        raise HTTPException(status_code=404, detail="Convite inválido, usado ou vencido. Peça um novo.")
    return inv


@router.post("/invite/check")
def check_invite(payload: InviteCode, request: Request, db: Session = Depends(get_central_db)):
    return {"name": _invite_or_fail(db, request, payload.token).name}


@router.post("/invite/accept")
def accept_invite(payload: InviteAccept, request: Request, db: Session = Depends(get_central_db)):
    inv = _invite_or_fail(db, request, payload.token)
    username = payload.username.strip().lower()
    if len(username) < 3:
        raise HTTPException(status_code=400, detail="Usuário muito curto.")
    if db.query(User).filter(User.username == username).first():
        raise HTTPException(status_code=409, detail="Esse usuário já existe. Escolha outro.")
    try:
        user = accounts.accept_invite(db, inv, username, payload.password, payload.display_name.strip())
    except (ValueError, IntegrityError) as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=str(exc) if isinstance(exc, ValueError) else "Esse usuário já existe. Escolha outro.")
    return {"token": auth.create_session(db, user), "username": user.username}


@router.post("/logout")
def logout(authorization: str | None = Header(default=None), db: Session = Depends(get_central_db)):
    token = auth.token_from_header(authorization)
    if token:
        user = auth.get_user_by_token(db, token)
        if user and accounts.is_owner(user):
            accounts.leave_accounts(db, user)
        auth.delete_session(db, token)
    return {"status": "ok"}


@router.post("/change-password")
def change_password(
    payload: PasswordChange,
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_central_db),
):
    token = auth.token_from_header(authorization)
    user = auth.get_user_by_token(db, token)
    if not user:
        raise HTTPException(status_code=401, detail="Sessão expirada. Faça login novamente.")
    if not auth.verify_password(payload.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Senha atual incorreta.")
    user.password_hash = auth.hash_password(payload.new_password)
    db.commit()
    # Encerra as outras sessões (outros aparelhos), mantendo a atual
    auth.delete_user_sessions(db, user.id, keep_token=token)
    return {"status": "ok"}
