"""
Importa o histórico exportado pelo Hevy (Configurações > Exportar dados > CSV) e exporta os
treinos do app no mesmo formato.

O CSV do Hevy tem uma linha por série:
title, start_time, end_time, description, exercise_title, superset_id, exercise_notes,
set_index, set_type (normal | warmup | failure | dropset), weight_kg (ou weight_lbs), reps,
distance_km (ou distance_miles), duration_seconds, rpe

Os nomes de exercício vêm em inglês ("Bench Press (Barbell)"); os conhecidos são ligados aos
exercícios da biblioteca do app, para os recordes e a evolução continuarem no mesmo lugar.
Os demais entram com o nome original e grupo muscular/equipamento deduzidos do nome.
"""
from __future__ import annotations

import csv
import io
import re
import unicodedata
from datetime import datetime, timedelta
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models import WorkoutExercise, WorkoutSession

LB_TO_KG = 0.45359237
MI_TO_KM = 1.609344

# Nome do Hevy (sem acento, minúsculo) -> slug da biblioteca do app. Vale o primeiro que casar.
NAME_RULES: list[tuple[str, str]] = [
    (r"incline.*(bench )?press.*dumbbell|incline dumbbell press", "supino-inclinado-halteres"),
    (r"chest press.*machine|machine chest press|iso.?lateral chest press", "supino-maquina-articulado"),
    (r"^bench press.*barbell|^barbell bench press|^bench press$", "supino-reto-barra"),
    (r"pec deck|butterfly|chest fly.*machine|machine fly", "crucifixo-maquina-peck-deck"),
    (r"cable (fly )?crossover|cable fly|crossover", "crossover-polia-alta"),
    (r"^push ?up", "flexao-de-bracos"),
    (r"straight arm.*pulldown|straight arm.*pushdown", "pulldown-braco-reto-corda"),
    (r"lat pulldown|pulldown", "puxada-alta-frente-polia"),
    (r"seated (cable )?row|cable row|low row", "remada-baixa-triangulo"),
    (r"(dumbbell|single arm|one arm).*row|row.*dumbbell", "remada-unilateral-halter-serrote"),
    (r"bent over row|barbell row|pendlay row", "remada-curvada-barra"),
    (r"^(pull ?up|chin ?up)", "barra-fixa-pull-up"),
    (r"romanian deadlift|stiff leg|rdl", "stiff-barra-halteres"),
    (r"bulgarian split squat|split squat", "agachamento-bulgaro-halteres"),
    (r"hack squat", "agachamento-hack-machine"),
    (r"^squat.*barbell|^barbell squat|back squat|^squat$", "agachamento-livre-barra"),
    (r"leg press", "leg-press-45"),
    (r"leg extension", "cadeira-extensora"),
    (r"leg curl|hamstring curl", "mesa-flexora"),
    (r"hip thrust|glute bridge", "elevacao-pelvica-barra"),
    (r"hip abduction|abductor", "cadeira-abdutora"),
    (r"calf raise", "panturrilha-em-pe-maquina"),
    (r"lateral raise.*cable|cable lateral raise", "elevacao-lateral-polia"),
    (r"lateral raise", "elevacao-lateral-halteres"),
    (r"rear delt|reverse fly|reverse pec deck", "crucifixo-invertido-maquina"),
    (r"face pull", "face-pull-polia-corda"),
    (r"shrug", "encolhimento-ombros-halteres"),
    (r"(shoulder|overhead) press.*dumbbell|dumbbell (shoulder|overhead) press|arnold press", "desenvolvimento-halteres"),
    (r"incline.*curl", "rosca-inclinada-halteres"),
    (r"preacher curl|scott", "rosca-scott-maquina-barra"),
    (r"hammer curl", "rosca-martelo-halteres"),
    (r"wrist curl|reverse curl", "rosca-punho-antebraco"),
    (r"(bicep|biceps) curl.*dumbbell|dumbbell curl|alternating curl", "rosca-alternada-halteres"),
    (r"(bicep|biceps) curl|ez bar curl|barbell curl", "rosca-direta-barra-w"),
    (r"rope.*pushdown|pushdown.*rope", "triceps-polia-corda"),
    (r"overhead.*triceps|triceps.*overhead|triceps extension.*dumbbell|french press", "triceps-frances-polia-halter"),
    (r"pushdown|triceps extension.*cable", "triceps-polia-barra-reta-w"),
    (r"skull ?crusher|lying triceps", "triceps-testa-barra-w"),
    (r"\bdips?\b", "mergulho-paralelas-dips"),
    (r"hanging (leg|knee) raise|leg raise", "abdominal-infra-barra-paralela"),
    (r"cable crunch|crunch.*machine", "abdominal-crunch-polia-maquina"),
    (r"plank|ab wheel", "prancha-abdominal-isometrica"),
    (r"treadmill|running|^run", "cardio-esteira-corrida"),
    (r"walking|^walk", "cardio-esteira-caminhada"),
    (r"cycling|bike", "cardio-bicicleta-ergometrica"),
    (r"elliptical", "cardio-eliptico"),
    (r"stair", "cardio-escada"),
    (r"rowing machine|^rowing|rower", "cardio-remo-ergometro"),
    (r"jump rope", "cardio-pular-corda"),
    (r"mountain climber", "cardio-escalador"),
]

EQUIPMENT_RULES = [
    ("smith", "Smith"), ("ez bar", "Barra W"), ("barbell", "Barra"), ("dumbbell", "Halteres"), ("kettlebell", "Kettlebell"),
    ("cable", "Polia / Cabo"), ("machine", "Máquina"), ("band", "Peso Corporal"), ("bodyweight", "Peso Corporal"),
]
GROUP_RULES = [
    (r"bench|chest|fly|push ?up|pec", "Peito"),
    (r"row|pulldown|pull ?up|chin ?up|lat |deadlift|back extension", "Costas"),
    (r"hip thrust|glute|abduct", "Glúteos"),
    (r"squat|leg|lunge|calf|hamstring|quad", "Pernas"),
    (r"shoulder|overhead press|lateral raise|delt|shrug|face pull|arnold", "Ombros"),
    (r"triceps|tricep|skull|pushdown|dip", "Tríceps"),
    (r"curl", "Bíceps"),
    (r"wrist|forearm|grip", "Antebraço"),
    (r"crunch|plank|ab |abs|sit ?up|leg raise|oblique|core", "Abdômen"),
    (r"run|walk|cycl|bike|row(ing|er)|ellip|stair|rope|cardio|swim", "Cardio"),
]

# Meses abreviados em inglês e português ("11 Dec 2024, 18:30" / "11 dez 2024, 18:30")
_MONTHS = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}
_MONTHS.update({m: i for i, m in enumerate(["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"], 1)})

EXPORT_COLUMNS = ["title", "start_time", "end_time", "description", "exercise_title", "superset_id", "exercise_notes",
                  "set_index", "set_type", "weight_kg", "reps", "distance_km", "duration_seconds", "rpe"]


class HevyImportError(ValueError):
    pass


def _plain(s: Any) -> str:
    s = unicodedata.normalize("NFD", str(s or "").lower())
    return re.sub(r"\s+", " ", "".join(c for c in s if unicodedata.category(c) != "Mn")).strip()


def parse_time(value: Any) -> Optional[datetime]:
    raw = str(value or "").strip()
    if not raw:
        return None
    m = re.match(r"(\d{1,2})\s+([A-Za-zçÇ]{3})[a-z.]*\s+(\d{4}),?\s+(\d{1,2}):(\d{2})", raw)
    if m and _plain(m.group(2))[:3] in _MONTHS:
        d, mon, y, h, mi = m.groups()
        return datetime(int(y), _MONTHS[_plain(mon)[:3]], int(d), int(h), int(mi))
    for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%d/%m/%Y %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(raw[:19].replace("Z", ""), fmt)
        except ValueError:
            continue
    return None


def _num(value: Any) -> Optional[float]:
    raw = str(value or "").strip().replace(",", ".")
    try:
        return float(raw) if raw else None
    except ValueError:
        return None


def _col(row: dict, *names: str) -> str:
    for n in names:
        if n in row and row[n] not in (None, ""):
            return str(row[n])
    return ""


def map_exercise(name: str, library: dict[str, WorkoutExercise]) -> dict[str, Any]:
    """Exercício do Hevy -> exercício da biblioteca (ou deduzido do nome)."""
    p = _plain(name)
    # Nome igual ao da biblioteca (ex.: CSV exportado pelo próprio app)
    same = next((e for e in library.values() if _plain(e.name) == p), None)
    if same:
        return {"exercise_id": same.id, "exercise_name": same.name, "muscle_group": same.muscle_group,
                "equipment": same.equipment, "mapped": True}
    for pattern, slug in NAME_RULES:
        if re.search(pattern, p) and slug in library:
            ex = library[slug]
            return {"exercise_id": ex.id, "exercise_name": ex.name, "muscle_group": ex.muscle_group,
                    "equipment": ex.equipment, "mapped": True}
    equipment = next((label for key, label in EQUIPMENT_RULES if key in p), "Peso Corporal")
    group = next((g for pattern, g in GROUP_RULES if re.search(pattern, p)), "Geral")
    return {"exercise_id": None, "exercise_name": name.strip() or "Exercício", "muscle_group": group,
            "equipment": equipment, "mapped": False}


def read_rows(raw: bytes) -> list[dict[str, str]]:
    text = raw.decode("utf-8-sig", errors="replace")
    if not text.strip():
        raise HevyImportError("O arquivo está vazio.")
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    rows = list(csv.DictReader(io.StringIO(text), dialect=dialect))
    if not rows:
        raise HevyImportError("Nenhuma linha encontrada no arquivo.")
    cols = {(c or "").strip().lower() for c in rows[0].keys()}
    if not {"exercise_title", "start_time"} <= cols and not {"exercise_name", "start_time"} <= cols:
        raise HevyImportError(
            "Este não parece o CSV de treinos do Hevy (faltam as colunas exercise_title e start_time)."
        )
    return [{(k or "").strip().lower(): (v or "").strip() for k, v in r.items()} for r in rows]


def build_sessions(rows: list[dict[str, str]], library: dict[str, WorkoutExercise]) -> tuple[list[dict], list[str], list[str]]:
    """Agrupa as linhas em treinos no formato do diário. Devolve (treinos, não reconhecidos, avisos)."""
    workouts: dict[tuple, dict] = {}
    unmapped: dict[str, int] = {}
    warnings: list[str] = []
    bad_dates = 0
    for row in rows:
        start = parse_time(_col(row, "start_time"))
        if not start:
            bad_dates += 1
            continue
        title = _col(row, "title", "workout_title") or "Treino importado"
        key = (start.isoformat(timespec="minutes"), title)
        w = workouts.setdefault(key, {
            "start": start, "end": parse_time(_col(row, "end_time")), "title": title,
            "description": _col(row, "description"), "exercises": {}, "rpes": [],
        })
        ex_name = _col(row, "exercise_title", "exercise_name")
        ex = w["exercises"].get(ex_name)
        if ex is None:
            info = map_exercise(ex_name, library)
            if not info["mapped"]:
                unmapped[ex_name] = unmapped.get(ex_name, 0) + 1
            ex = w["exercises"][ex_name] = {**info, "sets": [], "notes": _col(row, "exercise_notes"),
                                            "superset": _col(row, "superset_id")}

        weight = _num(_col(row, "weight_kg", "weight"))
        if weight is None and _col(row, "weight_lbs"):
            weight = (_num(row["weight_lbs"]) or 0) * LB_TO_KG
        reps = _num(_col(row, "reps"))
        seconds = _num(_col(row, "duration_seconds"))
        km = _num(_col(row, "distance_km"))
        if km is None and _col(row, "distance_miles"):
            km = (_num(row["distance_miles"]) or 0) * MI_TO_KM
        rpe = _num(_col(row, "rpe"))
        if rpe:
            w["rpes"].append(rpe)
        if not reps and seconds:
            reps = max(1, round(seconds / 60)) if ex["muscle_group"] == "Cardio" else round(seconds)
            if ex["muscle_group"] != "Cardio" and "por tempo" not in (ex["notes"] or ""):
                ex["notes"] = ((ex["notes"] + " • ") if ex["notes"] else "") + "Séries por tempo (reps = segundos)"
        if not reps:
            continue
        set_type = _plain(_col(row, "set_type")) or "normal"
        ex["sets"].append({
            "type": set_type, "weight_kg": round(weight or 0, 2), "reps": int(reps),
            "rir": max(0, round(10 - rpe)) if rpe else None, "km": km,
        })
    if bad_dates:
        warnings.append(f"{bad_dates} linhas sem data reconhecida foram ignoradas.")

    sessions = []
    for (_, title), w in sorted(workouts.items(), key=lambda kv: kv[1]["start"]):
        letters: dict[str, str] = {}
        exercises = []
        for ex in w["exercises"].values():
            if not ex["sets"]:
                continue
            details, number, last_main = [], 0, None
            for s in ex["sets"]:
                drop = s["type"] in ("dropset", "drop set", "drop") and last_main is not None
                if not drop:
                    number += 1
                    last_main = number
                details.append({
                    "set_number": last_main if drop else number,
                    "reps": s["reps"], "weight_kg": s["weight_kg"], "rir": s["rir"],
                    "is_warmup": s["type"] in ("warmup", "warm up", "warm-up"),
                    "drop_of": last_main if drop else None,
                })
            km = sum(s["km"] or 0 for s in ex["sets"])
            notes = ex["notes"] or ""
            if km:
                notes = ((notes + " • ") if notes else "") + f"{km:.2f} km".replace(".", ",")
            group = None
            if ex["superset"] not in ("", None):
                group = letters.setdefault(ex["superset"], chr(65 + len(letters)))
            first_main = next((d for d in details if not d["is_warmup"] and d["drop_of"] is None), details[0])
            exercises.append({
                "exercise_id": ex["exercise_id"], "exercise_name": ex["exercise_name"], "muscle_group": ex["muscle_group"],
                "equipment": ex["equipment"], "sets_count": len([d for d in details if d["drop_of"] is None]),
                "reps": f"{first_main['reps']} min" if ex["muscle_group"] == "Cardio" else str(first_main["reps"]),
                "weight_kg": max(d["weight_kg"] for d in details), "set_details": details,
                "notes": notes or None, "superset_group": group,
            })
        # Superset com um exercício só não é superset
        counts: dict[str, int] = {}
        for e in exercises:
            if e["superset_group"]:
                counts[e["superset_group"]] = counts.get(e["superset_group"], 0) + 1
        for e in exercises:
            if e["superset_group"] and counts[e["superset_group"]] < 2:
                e["superset_group"] = None
        if not exercises:
            continue
        minutes = round((w["end"] - w["start"]).total_seconds() / 60) if w["end"] and w["end"] > w["start"] else 60
        rpe = round(sum(w["rpes"]) / len(w["rpes"])) if w["rpes"] else 8
        sessions.append({
            "session_date": w["start"].strftime("%Y-%m-%d"),
            "start": w["start"].isoformat(timespec="minutes"),
            "title": title[:160],
            "duration_minutes": max(1, min(minutes, 600)),
            "perceived_effort": max(1, min(10, rpe)),
            "notes": w["description"] or None,
            "exercises_performed": exercises,
            "source_ref": f"hevy:{w['start'].isoformat(timespec='minutes')}:{_plain(title)}"[:80],
        })
    missing = sorted(unmapped, key=lambda n: -unmapped[n])
    return sessions, missing, warnings


def import_hevy(db: Session, raw: bytes, dry_run: bool = False) -> dict[str, Any]:
    from app.routers.workouts import _compute_session_metrics, ensure_exercise_library_seeded
    from app.services.workout_builder import ensure_cardio_seeded

    ensure_exercise_library_seeded(db)
    ensure_cardio_seeded(db)
    library = {e.slug: e for e in db.query(WorkoutExercise).all()}
    sessions, unmapped, warnings = build_sessions(read_rows(raw), library)
    known = {r[0] for r in db.query(WorkoutSession.source_ref).filter(WorkoutSession.source_ref.like("hevy:%")).all()}
    new = [s for s in sessions if s["source_ref"] not in known]

    if not dry_run:
        for s in new:
            count, sets, reps, volume, max_w, norm = _compute_session_metrics(s["exercises_performed"])
            groups = list(dict.fromkeys(e["muscle_group"] for e in norm if e.get("muscle_group")))
            db.add(WorkoutSession(
                session_date=s["session_date"], title=s["title"], muscle_groups=", ".join(groups) or "Treino Geral",
                duration_minutes=s["duration_minutes"], perceived_effort=s["perceived_effort"],
                exercises_count=count, total_sets=sets, total_reps=reps, total_volume_kg=volume, max_weight_kg=max_w,
                exercises_performed=norm, notes=s["notes"], source_ref=s["source_ref"],
            ))
        db.commit()

    dates = [s["session_date"] for s in sessions]
    return {
        "dry_run": dry_run,
        "workouts_in_file": len(sessions),
        "new_workouts": len(new),
        "already_imported": len(sessions) - len(new),
        "first_date": min(dates) if dates else None,
        "last_date": max(dates) if dates else None,
        "sets": sum(len(e["set_details"]) for s in new for e in s["exercises_performed"]),
        "exercises_matched": len({e["exercise_name"] for s in sessions for e in s["exercises_performed"] if e["exercise_id"]}),
        "unmapped_exercises": unmapped,
        "warnings": warnings,
        "preview": [{"date": s["session_date"], "title": s["title"], "exercises": len(s["exercises_performed"])} for s in new[-5:]][::-1],
    }


def export_csv(sessions: list[WorkoutSession]) -> str:
    """Todos os treinos no formato do Hevy (uma linha por série)."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(EXPORT_COLUMNS)
    for s in sorted(sessions, key=lambda x: (x.session_date or "", x.id or 0)):
        # Treino importado do Hevy guarda a hora de início em source_ref ("hevy:AAAA-MM-DDTHH:MM:título")
        ref = s.source_ref or ""
        start = parse_time(ref[5:21]) if ref.startswith("hevy:") else None
        start = start or datetime.strptime((s.session_date or "1970-01-01")[:10], "%Y-%m-%d").replace(hour=12)
        end = start + timedelta(minutes=int(s.duration_minutes or 0))
        fmt = lambda d: d.strftime("%d %b %Y, %H:%M")  # noqa: E731
        groups: dict[str, int] = {}
        for ex in s.exercises_performed or []:
            g = ex.get("superset_group")
            sup = groups.setdefault(g, len(groups)) if g else ""
            index = 0
            for sd in ex.get("set_details") or []:
                kind = "warmup" if sd.get("is_warmup") else "dropset" if sd.get("drop_of") is not None else "normal"
                cardio = ex.get("muscle_group") == "Cardio"
                rir = sd.get("rir")
                writer.writerow([
                    s.title, fmt(start), fmt(end), s.notes or "", ex.get("exercise_name") or "", sup, ex.get("notes") or "",
                    index, kind, "" if cardio else sd.get("weight_kg", 0), "" if cardio else sd.get("reps", 0), "",
                    int(sd.get("reps", 0)) * 60 if cardio else "", 10 - rir if rir is not None else "",
                ])
                index += 1
    return buf.getvalue()
