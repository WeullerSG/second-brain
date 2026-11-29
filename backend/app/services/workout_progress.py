"""
Progresso de treino: histórico por exercício, recordes (PRs), sugestão de carga
(progressão dupla) e estatísticas (heatmap, volume semanal, recuperação muscular).

Funções puras sobre as sessões já gravadas: não acessam o banco diretamente.
"""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta
from typing import Any, Iterable

# Incremento de carga sugerido quando o usuário bate o topo da faixa de repetições
LOAD_INCREMENT_BY_EQUIPMENT: dict[str, float] = {
    "barra": 2.5,
    "barra w": 2.5,
    "smith": 2.5,
    "máquina": 2.5,
    "polia / cabo": 2.5,
    "halteres": 2.0,
    "kettlebell": 2.0,
    "peso corporal": 0.0,
}

# Horas para considerar um grupo muscular recuperado
RECOVERY_HOURS = 72


def epley_1rm(weight: float, reps: int) -> float:
    """1RM estimado (Epley), com as repetições limitadas a 15 como no resumo."""
    if weight <= 0:
        return 0.0
    return round(weight * (1.0 + min(max(reps, 1), 15) / 30.0), 1)


def parse_rep_range(reps: Any, default: int = 10) -> tuple[int, int]:
    """'8-12' -> (8, 12); '10' -> (10, 10); '30 min' -> (30, 30)."""
    nums = [int(n) for n in re.findall(r"\d+", str(reps or ""))]
    if not nums:
        return default, default
    lo = max(1, nums[0])
    hi = max(lo, nums[1]) if len(nums) > 1 else lo
    return lo, hi


def _parse_date(value: str | None) -> date | None:
    try:
        return date.fromisoformat(str(value)[:10])
    except (TypeError, ValueError):
        return None


def working_sets(ex: dict[str, Any], include_drops: bool = False) -> list[dict[str, Any]]:
    """
    Séries válidas de um exercício gravado: sem aquecimento e, por padrão, sem as
    reduções de drop set (que fazem parte da série principal).
    """
    details = ex.get("set_details") or []
    sets = [
        s for s in details
        if not s.get("is_warmup") and (include_drops or s.get("drop_of") is None)
    ]
    if details:
        return sets
    # Registro antigo sem detalhes: usa séries x reps x carga
    lo, _ = parse_rep_range(ex.get("reps"))
    return [
        {"set_number": i + 1, "reps": lo, "weight_kg": float(ex.get("weight_kg") or 0.0)}
        for i in range(int(ex.get("sets_count") or 0))
    ]


def _exercise_snapshot(ex: dict[str, Any]) -> dict[str, Any]:
    sets = working_sets(ex)
    # Volume conta também as reduções do drop set
    volume = sum(
        float(s.get("weight_kg") or 0.0) * int(s.get("reps") or 0)
        for s in working_sets(ex, include_drops=True)
    )
    max_w = 0.0
    best_1rm = 0.0
    best_set = None
    for s in sets:
        w = float(s.get("weight_kg") or 0.0)
        r = int(s.get("reps") or 0)
        if w > max_w or (w == max_w and best_set and r > best_set[1]):
            max_w = w
            best_set = (w, r)
        best_1rm = max(best_1rm, epley_1rm(w, r))
    return {
        "sets": sets,
        "max_weight_kg": round(max_w, 2),
        "est_1rm_kg": best_1rm,
        "volume_kg": round(volume, 1),
        "best_set": f"{best_set[0]:g} kg × {best_set[1]}" if best_set else None,
    }


def history_by_exercise(sessions: Iterable[Any]) -> dict[str, list[dict[str, Any]]]:
    """nome do exercício (minúsculo) -> lista cronológica de aparições com o resumo de cada uma."""
    out: dict[str, list[dict[str, Any]]] = {}
    ordered = sorted(sessions, key=lambda s: (s.session_date or "", s.id or 0))
    for sess in ordered:
        for ex in sess.exercises_performed or []:
            name = str(ex.get("exercise_name") or "").strip()
            if not name:
                continue
            snap = _exercise_snapshot(ex)
            snap.update(
                {
                    "date": sess.session_date,
                    "session_id": sess.id,
                    "exercise_name": name,
                    "muscle_group": ex.get("muscle_group") or "Geral",
                    "equipment": ex.get("equipment") or "",
                }
            )
            out.setdefault(name.lower(), []).append(snap)
    return out


def detect_new_prs(previous_sessions: Iterable[Any], new_exercises: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    Compara o treino novo com tudo o que veio antes. Só conta como recorde quando
    o exercício já tinha histórico (a primeira vez não é PR).
    """
    history = history_by_exercise(previous_sessions)
    prs: list[dict[str, Any]] = []
    for ex in new_exercises:
        name = str(ex.get("exercise_name") or "").strip()
        past = history.get(name.lower())
        if not name or not past:
            continue
        snap = _exercise_snapshot(ex)
        prev_w = max(p["max_weight_kg"] for p in past)
        prev_1rm = max(p["est_1rm_kg"] for p in past)
        if snap["max_weight_kg"] > prev_w > 0 or (prev_w == 0 and snap["max_weight_kg"] > 0):
            prs.append(
                {
                    "exercise_name": name,
                    "kind": "carga",
                    "previous": prev_w,
                    "value": snap["max_weight_kg"],
                    "label": f"Maior carga: {snap['max_weight_kg']:g} kg (antes {prev_w:g} kg)",
                }
            )
        elif snap["est_1rm_kg"] > prev_1rm > 0:
            prs.append(
                {
                    "exercise_name": name,
                    "kind": "1rm",
                    "previous": prev_1rm,
                    "value": snap["est_1rm_kg"],
                    "label": f"1RM estimado: {snap['est_1rm_kg']:g} kg (antes {prev_1rm:g} kg)",
                }
            )
    return prs


def _increment_for(equipment: str) -> float:
    return LOAD_INCREMENT_BY_EQUIPMENT.get((equipment or "").strip().lower(), 2.5)


def suggest_next(item: dict[str, Any], past: list[dict[str, Any]] | None) -> dict[str, Any]:
    """
    Progressão dupla: se na última vez todas as séries com a carga de trabalho chegaram
    ao topo da faixa de reps, sobe a carga e volta para o início da faixa. Senão,
    mantém a carga e busca uma repetição a mais.
    """
    lo, hi = parse_rep_range(item.get("reps"))
    n_sets = max(1, int(item.get("sets") or 3))
    base = {
        "exercise_id": item.get("exercise_id"),
        "exercise_name": item.get("exercise_name"),
        "last_date": None,
        "last_sets": [],
        "pr_kg": 0.0,
        "best_1rm_kg": 0.0,
        "suggested_weight_kg": 0.0,
        "suggested_reps": lo,
        "sets": n_sets,
        "progression": "nova",
        "reason": "Primeira vez: escolha uma carga em que sobrem 1–2 repetições.",
    }
    if not past:
        return base

    last = past[-1]
    sets = [s for s in last["sets"] if float(s.get("weight_kg") or 0) >= 0]
    base["last_date"] = last["date"]
    base["last_sets"] = [
        {"reps": int(s.get("reps") or 0), "weight_kg": float(s.get("weight_kg") or 0)} for s in sets
    ]
    base["pr_kg"] = max(p["max_weight_kg"] for p in past)
    base["best_1rm_kg"] = max(p["est_1rm_kg"] for p in past)
    if not sets:
        return base

    top_w = max(float(s.get("weight_kg") or 0) for s in sets)
    top_sets = [s for s in sets if float(s.get("weight_kg") or 0) == top_w]
    best_reps = max(int(s.get("reps") or 0) for s in top_sets)
    inc = _increment_for(item.get("equipment") or last.get("equipment") or "")

    if all(int(s.get("reps") or 0) >= hi for s in top_sets) and len(top_sets) >= min(n_sets, len(sets)):
        if inc > 0:
            base.update(
                suggested_weight_kg=round(top_w + inc, 2),
                suggested_reps=lo,
                progression="subir",
                reason=f"Você fez {hi}+ reps em todas as séries com {top_w:g} kg: suba para {top_w + inc:g} kg.",
            )
        else:
            base.update(
                suggested_weight_kg=top_w,
                suggested_reps=hi + 1,
                progression="subir",
                reason=f"Bateu {hi} reps em todas as séries: tente {hi + 1} hoje.",
            )
    else:
        target = min(hi, best_reps + 1) if best_reps >= lo else lo
        base.update(
            suggested_weight_kg=top_w,
            suggested_reps=target,
            progression="manter",
            reason=f"Mantenha {top_w:g} kg e busque {target} reps em cada série.",
        )
    return base


def _week_start(d: date) -> date:
    return d - timedelta(days=d.weekday())


def compute_stats(sessions: list[Any], today: date | None = None) -> dict[str, Any]:
    today = today or datetime.now().date()
    heat_start = today - timedelta(days=181)
    heatmap: dict[str, int] = {}
    weekly: dict[date, dict[str, Any]] = {}
    muscles_7: dict[str, int] = {}
    muscles_28: dict[str, int] = {}
    last_trained: dict[str, date] = {}
    total_minutes = 0
    lifetime_volume = 0.0

    for s in sessions:
        d = _parse_date(s.session_date)
        if not d:
            continue
        total_minutes += int(s.duration_minutes or 0)
        lifetime_volume += float(s.total_volume_kg or 0.0)
        n_sets = 0
        for ex in s.exercises_performed or []:
            ws = len(working_sets(ex))
            n_sets += ws
            mg = str(ex.get("muscle_group") or "Geral")
            if mg == "Cardio":
                continue
            age = (today - d).days
            if 0 <= age < 7:
                muscles_7[mg] = muscles_7.get(mg, 0) + ws
            if 0 <= age < 28:
                muscles_28[mg] = muscles_28.get(mg, 0) + ws
            if d <= today and (mg not in last_trained or d > last_trained[mg]):
                last_trained[mg] = d
        if heat_start <= d <= today:
            heatmap[d.isoformat()] = heatmap.get(d.isoformat(), 0) + max(n_sets, 1)
        wk = _week_start(d)
        w = weekly.setdefault(wk, {"sessions": 0, "sets": 0, "volume_kg": 0.0, "minutes": 0})
        w["sessions"] += 1
        w["sets"] += n_sets
        w["volume_kg"] += float(s.total_volume_kg or 0.0)
        w["minutes"] += int(s.duration_minutes or 0)

    current_week = _week_start(today)
    weeks = []
    for i in range(11, -1, -1):
        wk = current_week - timedelta(weeks=i)
        w = weekly.get(wk, {"sessions": 0, "sets": 0, "volume_kg": 0.0, "minutes": 0})
        weeks.append({"week_start": wk.isoformat(), **w, "volume_kg": round(w["volume_kg"], 1)})

    # Sequência de semanas seguidas com pelo menos um treino (a semana atual conta se já treinou)
    streak = 0
    wk = current_week if weekly.get(current_week) else current_week - timedelta(weeks=1)
    while weekly.get(wk):
        streak += 1
        wk -= timedelta(weeks=1)

    recovery = []
    for mg, d in last_trained.items():
        hours = (today - d).days * 24 + 12  # sem horário gravado: assume meio do dia
        pct = min(100, round(hours / RECOVERY_HOURS * 100))
        status = "recuperado" if pct >= 100 else ("recuperando" if pct >= 50 else "fadigado")
        recovery.append(
            {"muscle_group": mg, "last_trained": d.isoformat(), "days_since": (today - d).days, "recovery_pct": pct, "status": status}
        )
    recovery.sort(key=lambda r: r["recovery_pct"])

    history = history_by_exercise(sessions)
    exercise_options = sorted(
        (
            {
                "exercise_name": items[-1]["exercise_name"],
                "muscle_group": items[-1]["muscle_group"],
                "times_trained": len(items),
                "pr_kg": max(p["max_weight_kg"] for p in items),
            }
            for items in history.values()
            if items[-1]["muscle_group"] != "Cardio"
        ),
        key=lambda x: (-x["times_trained"], x["exercise_name"]),
    )

    n = len([s for s in sessions if _parse_date(s.session_date)])
    return {
        "heatmap": heatmap,
        "heatmap_start": heat_start.isoformat(),
        "weekly": weeks,
        "week_streak": streak,
        "muscle_sets_7d": dict(sorted(muscles_7.items(), key=lambda x: -x[1])),
        "muscle_sets_28d": dict(sorted(muscles_28.items(), key=lambda x: -x[1])),
        "recovery": recovery,
        "exercise_options": exercise_options,
        "lifetime_volume_kg": round(lifetime_volume, 1),
        "total_sessions": n,
        "avg_duration_min": round(total_minutes / n) if n else 0,
    }
