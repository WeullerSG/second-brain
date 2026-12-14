"""
Progresso em períodos: calendário de treinos, relatório do mês ou do ano (com comparação com
o período anterior e os recordes batidos) e recordes por número de repetições de um exercício.
Funções puras sobre as sessões gravadas.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, timedelta
from typing import Any, Iterable, Optional

from app.services.workout_progress import epley_1rm, history_by_exercise, working_sets

MONTHS_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto",
             "setembro", "outubro", "novembro", "dezembro"]
REP_TARGETS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20]


def _day(value: Any) -> Optional[date]:
    try:
        return date.fromisoformat(str(value)[:10])
    except (TypeError, ValueError):
        return None


def _week(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _sets_of(s: Any) -> int:
    return sum(len(working_sets(ex)) for ex in (s.exercises_performed or []))


# ---------------------------------------------------------------- recordes

def pr_events(sessions: Iterable[Any]) -> list[dict[str, Any]]:
    """
    Cada vez que um exercício superou o histórico anterior (maior carga ou 1RM estimado).
    A primeira vez de um exercício não conta como recorde.
    """
    events = []
    for items in history_by_exercise(sessions).values():
        best_w = best_1rm = None
        for it in items:
            w, rm = it["max_weight_kg"], it["est_1rm_kg"]
            if best_w is not None and w > best_w and w > 0:
                events.append({"date": it["date"], "exercise_name": it["exercise_name"], "kind": "carga",
                               "value": w, "previous": best_w, "session_id": it["session_id"]})
            elif best_1rm is not None and rm > best_1rm and rm > 0:
                events.append({"date": it["date"], "exercise_name": it["exercise_name"], "kind": "1rm",
                               "value": rm, "previous": best_1rm, "session_id": it["session_id"]})
            best_w = w if best_w is None else max(best_w, w)
            best_1rm = rm if best_1rm is None else max(best_1rm, rm)
    return sorted(events, key=lambda e: e["date"])


def rep_records(items: list[dict[str, Any]]) -> dict[str, Any]:
    """
    Recordes de um exercício (lista cronológica de history_by_exercise):
    maior carga feita com pelo menos N repetições, além dos melhores números gerais.
    """
    by_reps: dict[int, dict] = {}
    best = {"heaviest": None, "best_1rm": None, "best_set_volume": None, "most_reps": None, "best_session_volume": None}
    for it in items:
        session_volume = it["volume_kg"]
        if not best["best_session_volume"] or session_volume > best["best_session_volume"]["value"]:
            best["best_session_volume"] = {"value": round(session_volume, 1), "date": it["date"]}
        for s in it["sets"]:
            w, r = float(s.get("weight_kg") or 0), int(s.get("reps") or 0)
            if r <= 0:
                continue
            set_info = {"weight_kg": w, "reps": r, "date": it["date"]}
            if w > 0 and (not best["heaviest"] or (w, r) > (best["heaviest"]["weight_kg"], best["heaviest"]["reps"])):
                best["heaviest"] = set_info
            rm = epley_1rm(w, r)
            if rm > 0 and (not best["best_1rm"] or rm > best["best_1rm"]["value"]):
                best["best_1rm"] = {"value": rm, **set_info}
            if w * r > 0 and (not best["best_set_volume"] or w * r > best["best_set_volume"]["value"]):
                best["best_set_volume"] = {"value": round(w * r, 1), **set_info}
            if not best["most_reps"] or (r, w) > (best["most_reps"]["reps"], best["most_reps"]["weight_kg"]):
                best["most_reps"] = set_info
            for target in REP_TARGETS:
                if r >= target and w > 0:
                    cur = by_reps.get(target)
                    if not cur or w > cur["weight_kg"] or (w == cur["weight_kg"] and it["date"] < cur["date"]):
                        by_reps[target] = {"reps": target, "weight_kg": w, "actual_reps": r, "date": it["date"]}
    # Só mostra a meta de reps quando ela traz uma carga diferente da meta seguinte
    table = [by_reps[t] for t in REP_TARGETS if t in by_reps]
    table = [row for i, row in enumerate(table) if i == len(table) - 1 or row["weight_kg"] != table[i + 1]["weight_kg"] or row["actual_reps"] == row["reps"]]
    return {"by_reps": table, **best}


# ---------------------------------------------------------------- calendário

def calendar(sessions: list[Any], year: int, today: Optional[date] = None) -> dict[str, Any]:
    today = today or date.today()
    days: dict[str, list[dict]] = defaultdict(list)
    weeks: set[date] = set()
    for s in sessions:
        d = _day(s.session_date)
        if not d:
            continue
        weeks.add(_week(d))
        if d.year == year:
            days[d.isoformat()].append({
                "id": s.id, "title": s.title, "sets": _sets_of(s),
                "volume_kg": round(float(s.total_volume_kg or 0), 1), "duration_minutes": int(s.duration_minutes or 0),
            })

    # Sequência atual (semana corrente conta se já treinou) e a maior de todas
    cur = 0
    wk = _week(today) if _week(today) in weeks else _week(today) - timedelta(weeks=1)
    while wk in weeks:
        cur += 1
        wk -= timedelta(weeks=1)
    best, run, prev = 0, 0, None
    for wk in sorted(weeks):
        run = run + 1 if prev and wk - prev == timedelta(weeks=1) else 1
        best, prev = max(best, run), wk

    per_month = Counter(k[:7] for k in days)
    return {
        "year": year,
        "days": dict(days),
        "months": [{"month": f"{year}-{m:02d}", "label": MONTHS_PT[m - 1], "active_days": per_month.get(f"{year}-{m:02d}", 0)} for m in range(1, 13)],
        "active_days": len(days),
        "week_streak": cur,
        "best_week_streak": best,
        "years": sorted({d.year for d in (_day(s.session_date) for s in sessions) if d} | {today.year}),
    }


# ---------------------------------------------------------------- relatório

def _bounds(period: str, key: str) -> tuple[date, date, date, date, str]:
    """Início e fim do período, do período anterior e o rótulo. key: AAAA-MM ou AAAA."""
    if period == "year":
        y = int(key[:4])
        return date(y, 1, 1), date(y, 12, 31), date(y - 1, 1, 1), date(y - 1, 12, 31), str(y)
    y, m = int(key[:4]), int(key[5:7])
    start = date(y, m, 1)
    end = (date(y + (m == 12), m % 12 + 1, 1)) - timedelta(days=1)
    pend = start - timedelta(days=1)
    return start, end, pend.replace(day=1), pend, f"{MONTHS_PT[m - 1]} de {y}"


def _totals(sessions: list[Any]) -> dict[str, Any]:
    return {
        "workouts": len(sessions),
        "active_days": len({s.session_date[:10] for s in sessions}),
        "duration_min": sum(int(s.duration_minutes or 0) for s in sessions),
        "volume_kg": round(sum(float(s.total_volume_kg or 0) for s in sessions), 1),
        "sets": sum(_sets_of(s) for s in sessions),
        "reps": sum(int(s.total_reps or 0) for s in sessions),
    }


def report(sessions: list[Any], period: str, key: str, today: Optional[date] = None) -> dict[str, Any]:
    today = today or date.today()
    start, end, pstart, pend, label = _bounds(period, key)
    inside = lambda s, a, b: (d := _day(s.session_date)) is not None and a <= d <= b  # noqa: E731
    cur = [s for s in sessions if inside(s, start, end)]
    prev = [s for s in sessions if inside(s, pstart, pend)]
    totals, before = _totals(cur), _totals(prev)

    prs = [e for e in pr_events(sessions) if start.isoformat() <= e["date"] <= end.isoformat()]

    ex_sets: Counter = Counter()
    ex_volume: Counter = Counter()
    muscles: Counter = Counter()
    for s in cur:
        for ex in s.exercises_performed or []:
            n = len(working_sets(ex))
            name = ex.get("exercise_name") or "Exercício"
            ex_sets[name] += n
            ex_volume[name] += float(ex.get("volume_kg") or 0)
            if (ex.get("muscle_group") or "") != "Cardio":
                muscles[ex.get("muscle_group") or "Geral"] += n

    # Série dentro do período: por semana (mês) ou por mês (ano)
    series: dict[str, dict[str, float]] = {}
    if period == "year":
        for m in range(1, 13):
            series[f"{start.year}-{m:02d}"] = {"workouts": 0, "volume_kg": 0.0}
    else:
        wk = _week(start)
        while wk <= end:
            series[wk.isoformat()] = {"workouts": 0, "volume_kg": 0.0}
            wk += timedelta(weeks=1)
    for s in cur:
        d = _day(s.session_date)
        k = d.isoformat()[:7] if period == "year" else _week(d).isoformat()
        series[k]["workouts"] += 1
        series[k]["volume_kg"] = round(series[k]["volume_kg"] + float(s.total_volume_kg or 0), 1)

    # Semanas seguidas treinando até o fim do período
    weeks = {_week(d) for d in (_day(s.session_date) for s in sessions) if d and d <= end}
    streak, wk = 0, _week(min(end, today))
    if wk not in weeks:
        wk -= timedelta(weeks=1)
    while wk in weeks:
        streak += 1
        wk -= timedelta(weeks=1)

    best_session = max(cur, key=lambda s: float(s.total_volume_kg or 0), default=None)
    out = {
        "period": period,
        "key": key,
        "label": label,
        "from": start.isoformat(),
        "to": end.isoformat(),
        "in_progress": start <= today <= end,
        **totals,
        "previous": before,
        "week_streak": streak,
        "prs": prs,
        "pr_count": len(prs),
        "top_exercises": [{"exercise_name": n, "sets": c, "volume_kg": round(ex_volume[n], 1)} for n, c in ex_sets.most_common(5)],
        "muscle_sets": dict(muscles.most_common()),
        "series": [{"key": k, **v} for k, v in series.items()],
        "best_session": {"id": best_session.id, "title": best_session.title, "date": best_session.session_date,
                         "volume_kg": round(float(best_session.total_volume_kg or 0), 1)} if best_session else None,
    }
    if period == "year":
        busiest = max(out["series"], key=lambda r: r["workouts"]) if cur else None
        out["best_month"] = {"month": busiest["key"], "label": MONTHS_PT[int(busiest["key"][5:7]) - 1], "workouts": busiest["workouts"]} if busiest else None
        out["favorite_exercise"] = out["top_exercises"][0] if out["top_exercises"] else None
    return out
