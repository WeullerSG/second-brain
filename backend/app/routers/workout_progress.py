"""
Rotas de progresso da área de Treinos: corpo (peso e medidas), estatísticas,
evolução por exercício e pré-preenchimento do treino ao vivo.
"""
import json
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import BodyMetric, WorkoutSession
from app.schemas import BodyGoal, BodyMetricIn, BodyMetricOut, PrefillRequest
from app.services.app_settings_store import get_setting, set_setting
from app.services.workout_progress import compute_stats, history_by_exercise, suggest_next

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
    }


# ==================== TREINO AO VIVO ====================
@router.post("/prefill")
def prefill_live_workout(payload: PrefillRequest, db: Session = Depends(get_db)):
    """Para cada exercício: o que foi feito da última vez, o recorde e a carga sugerida para hoje."""
    history = history_by_exercise(_all_sessions(db))
    return [
        suggest_next(item.model_dump(), history.get(item.exercise_name.strip().lower()))
        for item in payload.exercises
    ]
