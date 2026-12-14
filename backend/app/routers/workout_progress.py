"""
Rotas de progresso da área de Treinos: corpo (peso e medidas), estatísticas,
evolução por exercício e pré-preenchimento do treino ao vivo.
"""
import json
from datetime import date

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import BodyMetric, WorkoutSession
from app.schemas import BodyGoal, BodyMetricIn, BodyMetricOut, PrefillRequest
from app.services.app_settings_store import get_setting, set_setting
from app.services.hevy_import import HevyImportError, export_csv, import_hevy
from app.services.workout_progress import compute_stats, history_by_exercise, suggest_next
from app.services.workout_reports import calendar, rep_records, report

router = APIRouter(prefix="/api/workouts", tags=["Treinos: progresso e corpo"])

BODY_GOAL_KEY = "body_goal"


def _all_sessions(db: Session) -> list[WorkoutSession]:
    return db.query(WorkoutSession).order_by(WorkoutSession.session_date, WorkoutSession.id).all()


def _check_date(value: str) -> str:
    try:
        return date.fromisoformat(value[:10]).isoformat()
    except ValueError:
        raise HTTPException(status_code=422, detail="Data inválida (use AAAA-MM-DD)")


# ==================== CORPO ====================
@router.get("/body", response_model=list[BodyMetricOut])
def list_body_metrics(db: Session = Depends(get_db)):
    return db.query(BodyMetric).order_by(BodyMetric.measured_on).all()


@router.post("/body", response_model=BodyMetricOut)
def save_body_metric(payload: BodyMetricIn, db: Session = Depends(get_db)):
    """Um check-in por dia: se já existe registro na data, atualiza os campos enviados."""
    data = payload.model_dump()
    data["measured_on"] = _check_date(data["measured_on"])
    values = {k: v for k, v in data.items() if k != "measured_on"}
    if all(v in (None, "") for v in values.values()):
        raise HTTPException(status_code=422, detail="Informe pelo menos o peso ou uma medida")

    row = db.query(BodyMetric).filter(BodyMetric.measured_on == data["measured_on"]).first()
    if row:
        for k, v in values.items():
            if v is not None:
                setattr(row, k, v)
    else:
        row = BodyMetric(**data)
        db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.delete("/body/{metric_id}")
def delete_body_metric(metric_id: int, db: Session = Depends(get_db)):
    row = db.get(BodyMetric, metric_id)
    if not row:
        raise HTTPException(status_code=404, detail="Registro não encontrado")
    db.delete(row)
    db.commit()
    return {"status": "deleted", "id": metric_id}


@router.get("/body/goal", response_model=BodyGoal)
def get_body_goal(db: Session = Depends(get_db)):
    raw = get_setting(db, BODY_GOAL_KEY)
    try:
        return BodyGoal(**json.loads(raw)) if raw else BodyGoal()
    except (ValueError, TypeError):
        return BodyGoal()


@router.put("/body/goal", response_model=BodyGoal)
def set_body_goal(payload: BodyGoal, db: Session = Depends(get_db)):
    set_setting(db, BODY_GOAL_KEY, payload.model_dump_json())
    return payload


# ==================== ESTATÍSTICAS ====================
@router.get("/stats")
def get_workout_stats(db: Session = Depends(get_db)):
    return compute_stats(_all_sessions(db))


@router.get("/progress")
def get_exercise_progress(exercise: str = Query(..., min_length=1), db: Session = Depends(get_db)):
    """Evolução de um exercício: maior carga, 1RM estimado e volume em cada treino."""
    items = history_by_exercise(_all_sessions(db)).get(exercise.strip().lower(), [])
    return {
        "exercise_name": items[-1]["exercise_name"] if items else exercise,
        "points": [
            {
                "date": it["date"],
                "max_weight_kg": it["max_weight_kg"],
                "est_1rm_kg": it["est_1rm_kg"],
                "volume_kg": it["volume_kg"],
                "best_set": it["best_set"],
                "sets": len(it["sets"]),
            }
            for it in items
        ],
        "pr_kg": max((it["max_weight_kg"] for it in items), default=0.0),
        "best_1rm_kg": max((it["est_1rm_kg"] for it in items), default=0.0),
        "records": rep_records(items),
    }


# ==================== CALENDÁRIO E RELATÓRIOS ====================
@router.get("/calendar")
def get_workout_calendar(year: int = Query(default=None, ge=2000, le=2100), db: Session = Depends(get_db)):
    """Dias treinados no ano, com os treinos de cada dia e as sequências de semanas."""
    return calendar(_all_sessions(db), year or date.today().year)


@router.get("/report")
def get_workout_report(
    period: str = Query("month", pattern="^(month|year)$"),
    key: str = Query(default=None, description="AAAA-MM (mês) ou AAAA (ano)"),
    db: Session = Depends(get_db),
):
    """Relatório do mês ou do ano: totais, comparação com o período anterior, recordes e destaques."""
    today = date.today()
    key = key or (today.strftime("%Y-%m") if period == "month" else str(today.year))
    try:
        date.fromisoformat(f"{key}-01" if period == "month" else f"{key}-01-01")
    except ValueError:
        raise HTTPException(status_code=422, detail="Período inválido (use AAAA-MM para mês ou AAAA para ano)")
    return report(_all_sessions(db), period, key)


# ==================== IMPORTAR E EXPORTAR ====================
MAX_IMPORT_BYTES = 15 * 1024 * 1024


@router.post("/import/hevy")
async def import_from_hevy(
    file: UploadFile = File(...),
    dry_run: bool = Query(False, description="Só mostra o que seria importado"),
    db: Session = Depends(get_db),
):
    """Importa o CSV exportado pelo Hevy. Treinos já importados são pulados."""
    raw = await file.read(MAX_IMPORT_BYTES + 1)
    if len(raw) > MAX_IMPORT_BYTES:
        raise HTTPException(status_code=413, detail="Arquivo grande demais (máximo 15 MB).")
    try:
        return import_hevy(db, raw, dry_run=dry_run)
    except HevyImportError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.get("/export.csv")
def export_workouts_csv(db: Session = Depends(get_db)):
    """Todos os treinos em CSV (mesmo formato do Hevy, uma linha por série)."""
    body = "\ufeff" + export_csv(_all_sessions(db))  # BOM: o Excel abre com acentos certos
    name = f"treinos-{date.today().isoformat()}.csv"
    return Response(content=body, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


# ==================== TREINO AO VIVO ====================
@router.post("/prefill")
def prefill_live_workout(payload: PrefillRequest, db: Session = Depends(get_db)):
    """Para cada exercício: o que foi feito da última vez, o recorde e a carga sugerida para hoje."""
    history = history_by_exercise(_all_sessions(db))
    return [
        suggest_next(item.model_dump(), history.get(item.exercise_name.strip().lower()))
        for item in payload.exercises
    ]
