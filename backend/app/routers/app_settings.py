from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import AppSettingsOut, AppSettingsUpdate
from app.services.app_settings_store import (
    available_agent_models,
    get_agent_model,
    set_agent_model,
)

router = APIRouter(prefix="/api/settings", tags=["Configurações"])


def _settings_out(db: Session) -> AppSettingsOut:
    from app.services import ai_providers

    external = ai_providers.active_external(db)
    return AppSettingsOut(
        agent_model=get_agent_model(db),
        available_models=available_agent_models(db),
        provider=external.id if external else "gemini",
        provider_label=external.label if external else ai_providers.PROVIDERS["gemini"]["label"],
    )


@router.get("", response_model=AppSettingsOut)
def read_settings(db: Session = Depends(get_db)):
    return _settings_out(db)


@router.put("", response_model=AppSettingsOut)
def update_settings(payload: AppSettingsUpdate, db: Session = Depends(get_db)):
    set_agent_model(db, payload.agent_model.strip())
    return _settings_out(db)
