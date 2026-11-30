"""Rotas da Pluggy (Open Finance): connect token, itens conectados e sincronização."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.services.app_settings_store import get_setting
from app.services.pluggy import (
    LAST_SYNC_KEY,
    PluggyError,
    get_client,
    remove_item_id,
    save_item_id,
    saved_item_ids,
    sync_pluggy,
)

router = APIRouter(prefix="/api/finances/pluggy", tags=["Pluggy (Open Finance)"])


class ConnectTokenRequest(BaseModel):
    item_id: Optional[str] = None  # informe para reconectar/atualizar um item existente


class ItemRequest(BaseModel):
    item_id: str


def _configured(db: Session) -> bool:
    from app.services.secrets_store import pluggy_credentials

    return bool(pluggy_credentials(db)[2])


@router.get("/status")
def pluggy_status(db: Session = Depends(get_db)):
    return {
        "configured": _configured(db),
        "include_sandbox": settings.PLUGGY_INCLUDE_SANDBOX,
        "item_ids": saved_item_ids(db),
        "last_sync": get_setting(db, LAST_SYNC_KEY),
    }


@router.post("/connect-token")
def create_connect_token(payload: ConnectTokenRequest, db: Session = Depends(get_db)):
    try:
        token = get_client(db).create_connect_token(item_id=payload.item_id, client_user_id="second-brain")
    except PluggyError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return {"accessToken": token}


@router.post("/items")
def register_item(payload: ItemRequest, db: Session = Depends(get_db)):
    """Chamado pelo frontend no onSuccess do Pluggy Connect: guarda o item e já sincroniza."""
    save_item_id(db, payload.item_id)
    try:
        result = sync_pluggy(db)
    except PluggyError as exc:
        # O item fica salvo; a sincronização pode ser refeita quando a Pluggy terminar de atualizar
        return {"status": "saved", "sync_error": str(exc)}
    return {"status": "saved", "sync_result": result}


@router.delete("/items/{item_id}")
def forget_item(item_id: str, db: Session = Depends(get_db)):
    """Para de sincronizar o item neste app (não apaga a conexão na Pluggy nem os lançamentos já importados)."""
    remove_item_id(db, item_id)
    return {"status": "removed"}


@router.post("/sync")
def sync_endpoint(db: Session = Depends(get_db)):
    try:
        result = sync_pluggy(db)
    except PluggyError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    from app.routers.finances import get_finance_summary

    return {"status": "ok", "sync_result": result, "summary": get_finance_summary(db)}
