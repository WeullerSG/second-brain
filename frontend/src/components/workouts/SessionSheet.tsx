import React from "react";
import { ArrowDownRight, Link2, Play, Trash2 } from "lucide-react";
import { api } from "../../api";
import type { WorkoutSession, WorkoutSetDetail } from "../../types";
import { MuscleDot, Sheet, fmtKg, fmtNum, formatDay } from "./shared";

/** Detalhe de um treino do diário: séries feitas, repetir hoje ou excluir. */
export const SessionSheet: React.FC<{
  session: WorkoutSession;
  onClose: () => void;
  onRepeat: (s: WorkoutSession) => void;
  onDeleted: () => Promise<void>;
}> = ({ session: s, onClose, onRepeat, onDeleted }) => (
  <Sheet title={s.title} onClose={onClose}>
    <div className="og-foot og-l2 -mt-2 mb-3">
      {formatDay(s.session_date, { weekday: "long", day: "2-digit", month: "long" })} · {s.duration_minutes} min · RPE{" "}
      {s.perceived_effort}
    </div>
    <div className="og-card grid grid-cols-3 gap-3 text-center" style={{ background: "var(--surface)" }}>
      <div>
        <div className="og-title3 og-num">{s.total_sets}</div>
        <div className="og-cap og-l2">séries</div>
      </div>
      <div>
        <div className="og-title3 og-num">{fmtNum(s.total_volume_kg)}</div>
        <div className="og-cap og-l2">kg de volume</div>
      </div>
      <div>
        <div className="og-title3 og-num">{fmtKg(s.max_weight_kg)}</div>
        <div className="og-cap og-l2">maior carga</div>
      </div>
    </div>

    <div className="space-y-2 mt-3">
      {(s.exercises_performed || []).map((ex, i) => (
        <div key={i} className="og-card" style={{ background: "var(--surface)", padding: 12 }}>
          <div className="og-subhead og-semibold flex items-center gap-2">
            <MuscleDot group={ex.muscle_group} /> <span className="truncate">{ex.exercise_name}</span>
            {ex.superset_group && (
              <span className="og-badge acc ml-auto shrink-0">
                <Link2 className="w-3 h-3" /> Superset {ex.superset_group}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {(ex.set_details && ex.set_details.length
              ? ex.set_details
              : Array.from({ length: ex.sets_count }, (_, k): WorkoutSetDetail => ({ set_number: k + 1, reps: Number.parseInt(ex.reps) || 0, weight_kg: ex.weight_kg, is_warmup: false }))
            ).map((sd, k) => (
              <span
                key={k}
                className={`og-badge ${sd.is_warmup ? "gold" : ""}`}
                style={{
                  fontSize: 12,
                  padding: "3px 8px",
                  ...(sd.drop_of != null ? { color: "var(--purple)", background: "color-mix(in srgb, var(--purple) 16%, transparent)" } : {}),
                }}
                title={sd.drop_of != null ? `Drop set da série ${sd.drop_of}` : undefined}
              >
                {sd.is_warmup ? "A " : ""}
                {sd.drop_of != null && <ArrowDownRight className="w-3 h-3" />}
                {ex.muscle_group === "Cardio" ? `${sd.reps} min` : `${sd.weight_kg}×${sd.reps}`}
              </span>
            ))}
          </div>
          {ex.notes && <div className="og-cap og-l2 mt-1.5">{ex.notes}</div>}
        </div>
      ))}
    </div>
    {s.notes && <p className="og-foot og-l2 mt-3 italic">“{s.notes}”</p>}

    <div className="grid grid-cols-2 gap-2 mt-5">
      <button
        className="og-btn danger"
        onClick={async () => {
          if (!window.confirm(`Excluir o treino "${s.title}" de ${formatDay(s.session_date)}?`)) return;
          await api.deleteWorkoutSession(s.id);
          await onDeleted();
          onClose();
        }}
      >
        <Trash2 className="w-4 h-4" /> Excluir
      </button>
      <button className="og-btn" onClick={() => onRepeat(s)}>
        <Play className="w-4 h-4" /> Repetir hoje
      </button>
    </div>
  </Sheet>
);
