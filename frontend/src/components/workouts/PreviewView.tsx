import React, { useState } from "react";
import { ChevronDown, ChevronUp, Clock, Link2, Minus, Play, Plus, Sparkles, Undo2, X } from "lucide-react";
import type { WorkoutExercise } from "../../types";
import { AgentEditSheet } from "./AgentEditSheet";
import { MuscleThumb } from "./BodyMap";
import { AddExerciseSheet } from "./LiveWorkout";
import { Empty, MuscleDot, fmtKg } from "./shared";
import { isCardio, supersetLetters, type LiveSeed } from "./useLiveWorkout";

export interface WorkoutDraft {
  title: string;
  plan_id: number | null;
  seeds: LiveSeed[];
  /** Mudou alguma coisa desde que abriu (para oferecer salvar na ficha). */
  changed?: boolean;
}

interface Props {
  draft: WorkoutDraft;
  exercises: WorkoutExercise[];
  starting: boolean;
  onChange: (draft: WorkoutDraft) => void;
  onStart: (saveToPlan: boolean) => void;
  onCancel: () => void;
  onOpenDetail: (exerciseId: number) => void;
}

const firstInt = (v: string, d: number) => Number(String(v || "").match(/\d+/)?.[0] ?? d);
const restOf = (s: LiveSeed) => s.rest_seconds ?? 90;

/** Mesma conta do servidor: execução (3,5 s por repetição) + descanso + troca de aparelho. */
export function estimateMinutes(seeds: LiveSeed[]): number {
  return Math.round(
    seeds.reduce(
      (t, s) => t + (isCardio(s) ? firstInt(s.reps, 10) : 1.5 + (s.sets * (firstInt(s.reps, 10) * 3.5 + restOf(s))) / 60),
      0
    )
  );
}

/** Superset com um exercício só deixa de ser superset. */
function cleanSupersets(seeds: LiveSeed[]): LiveSeed[] {
  return seeds.map((s) => (s.superset && seeds.filter((x) => x.superset === s.superset).length < 2 ? { ...s, superset: null } : s));
}

/** Prévia: ver o treino inteiro, adicionar, tirar ou pedir mudanças ao agente antes de iniciar. */
export const PreviewView: React.FC<Props> = ({ draft, exercises, starting, onChange, onStart, onCancel, onOpenDetail }) => {
  const [showAdd, setShowAdd] = useState(false);
  const [showAgent, setShowAgent] = useState(false);
  const [saveToPlan, setSaveToPlan] = useState(false);
  const [undo, setUndo] = useState<LiveSeed[] | null>(null);
  const { seeds } = draft;
  const letters = supersetLetters(seeds);

  const setSeeds = (next: LiveSeed[]) => onChange({ ...draft, seeds: cleanSupersets(next), changed: true });
  const patch = (i: number, p: Partial<LiveSeed>) => {
    setUndo(null);
    setSeeds(seeds.map((s, k) => (k === i ? { ...s, ...p } : s)));
  };
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= seeds.length) return;
    const next = [...seeds];
    [next[i], next[j]] = [next[j], next[i]];
    setUndo(null);
    setSeeds(next);
  };
  const remove = (i: number) => {
    setUndo(seeds);
    setSeeds(seeds.filter((_, k) => k !== i));
  };
  const lookup = (s: LiveSeed) =>
    exercises.find((x) => x.id === s.exercise_id || x.name.toLowerCase() === s.exercise_name.toLowerCase());

  return (
    <div style={{ paddingBottom: 190 }}>
      <div className="px-4 pt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="og-cap og-acc og-semibold uppercase tracking-wide">Prévia do treino</div>
            <input
              className="og-title3 bg-transparent outline-none w-full truncate"
              value={draft.title}
              aria-label="Nome do treino"
              onChange={(e) => onChange({ ...draft, title: e.target.value })}
            />
            <div className="og-foot og-l2 flex items-center gap-3 mt-0.5">
              <span className="flex items-center gap-1 og-num">
                <Clock className="w-3.5 h-3.5" aria-hidden /> ~{estimateMinutes(seeds)} min
              </span>
              <span>{seeds.length === 1 ? "1 exercício" : `${seeds.length} exercícios`}</span>
              <span>{seeds.reduce((t, s) => t + s.sets, 0)} séries</span>
            </div>
          </div>
          <button type="button" className="og-icon-btn" aria-label="Fechar prévia" onClick={onCancel}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 mt-3">
          <button type="button" className="og-btn gray sm" onClick={() => setShowAdd(true)}>
            <Plus className="w-4 h-4" /> Adicionar
          </button>
          <button type="button" className="og-btn tint sm" disabled={seeds.length === 0} onClick={() => setShowAgent(true)}>
            <Sparkles className="w-4 h-4" /> Editar com agente
          </button>
        </div>
      </div>

      <div className="px-4 space-y-3 mt-4">
        {seeds.length === 0 && <Empty title="Nenhum exercício" text="Adicione pelo menos um para iniciar o treino." />}
        {seeds.map((s, i) => {
          const lib = lookup(s);
          const cardio = isCardio(s);
          const letter = s.superset ? letters[s.superset] : undefined;
          return (
            <div
              key={`${s.exercise_name}-${i}`}
              className="og-card"
              style={{ padding: 14, ...(letter ? { boxShadow: "inset 3px 0 0 var(--acc)" } : {}) }}
            >
              {letter && (
                <div className="og-cap og-acc og-semibold flex items-center gap-1.5 mb-2">
                  <Link2 className="w-3.5 h-3.5" aria-hidden /> Superset {letter}
                </div>
              )}
              <div className="flex items-start gap-3">
                <MuscleThumb
                  exercise={lib || { name: s.exercise_name, muscle_group: s.muscle_group }}
                  className="w-12 h-12 rounded-[10px]"
                  onClick={lib ? () => onOpenDetail(lib.id) : undefined}
                />
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    className="og-callout og-semibold text-left leading-tight line-clamp-2"
                    disabled={!lib}
                    onClick={lib ? () => onOpenDetail(lib.id) : undefined}
                  >
                    {s.exercise_name}
                  </button>
                  <div className="og-cap og-l2 flex items-center gap-1.5 mt-0.5 flex-wrap">
                    <MuscleDot group={s.muscle_group} /> {s.muscle_group} · {s.equipment}
                    {!cardio && (s.weight_kg || 0) > 0 && <span className="og-num">· {fmtKg(s.weight_kg)}</span>}
                  </div>
                </div>
                <button type="button" className="og-icon-btn" aria-label={`Tirar ${s.exercise_name}`} onClick={() => remove(i)}>
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 mt-3">
                {cardio ? (
                  <Stepper label="min" value={firstInt(s.reps, 15)} min={5} max={120} step={5} name={s.exercise_name} onChange={(v) => patch(i, { reps: `${v} min` })} />
                ) : (
                  <div className="flex items-center gap-2 min-w-0">
                    <Stepper label="séries" suffix="×" value={s.sets} min={1} max={10} name={s.exercise_name} onChange={(v) => patch(i, { sets: v })} />
                    <label className="flex items-center gap-1.5 og-foot og-l2 min-w-0">
                      <input
                        className="og-set-input"
                        style={{ width: 62 }}
                        value={s.reps}
                        aria-label={`Repetições de ${s.exercise_name}`}
                        onChange={(e) => patch(i, { reps: e.target.value.replace(/[^\d-]/g, "").slice(0, 7) })}
                        onBlur={() => !/\d/.test(s.reps) && patch(i, { reps: "10" })}
                      />
                      <span className="hidden min-[430px]:inline">reps</span>
                    </label>
                  </div>
                )}
                <div className="flex gap-1.5 shrink-0">
                  <button type="button" className="og-icon-btn" aria-label={`Subir ${s.exercise_name}`} disabled={i === 0} style={i === 0 ? { opacity: 0.35 } : undefined} onClick={() => move(i, -1)}>
                    <ChevronUp className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    className="og-icon-btn"
                    aria-label={`Descer ${s.exercise_name}`}
                    disabled={i === seeds.length - 1}
                    style={i === seeds.length - 1 ? { opacity: 0.35 } : undefined}
                    onClick={() => move(i, 1)}
                  >
                    <ChevronDown className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="og-float og-glass" style={{ padding: 12 }}>
        {undo && (
          <button
            type="button"
            className="og-btn plain sm full mb-1"
            onClick={() => {
              setSeeds(undo);
              setUndo(null);
            }}
          >
            <Undo2 className="w-4 h-4" /> Desfazer a retirada
          </button>
        )}
        {draft.plan_id != null && draft.changed && (
          <label className="flex items-center gap-2 og-foot mb-2">
            <input type="checkbox" checked={saveToPlan} onChange={(e) => setSaveToPlan(e.target.checked)} className="w-5 h-5 accent-[var(--acc)]" />
            Salvar estas mudanças na ficha
          </label>
        )}
        <button type="button" className="og-btn full glow" disabled={starting || seeds.length === 0} onClick={() => onStart(saveToPlan && !!draft.changed)}>
          <Play className="w-4 h-4" /> {starting ? "Preparando..." : "Iniciar treino"}
        </button>
      </div>

      {showAdd && (
        <AddExerciseSheet
          exercises={exercises}
          onClose={() => setShowAdd(false)}
          onPick={(picked) => {
            setShowAdd(false);
            setUndo(null);
            const have = new Set(seeds.map((s) => s.exercise_id));
            setSeeds([
              ...seeds,
              ...picked
                .filter((ex) => !have.has(ex.id))
                .map((ex) => ({
                  exercise_id: ex.id,
                  exercise_name: ex.name,
                  muscle_group: ex.muscle_group,
                  equipment: ex.equipment,
                  sets: ex.muscle_group === "Cardio" ? 1 : 3,
                  reps: ex.muscle_group === "Cardio" ? "15 min" : "8-12",
                  weight_kg: ex.last_weight_kg || 0,
                })),
            ]);
          }}
        />
      )}

      {showAgent && (
        <AgentEditSheet
          title={draft.title}
          items={seeds.map((s) => ({
            exercise_id: s.exercise_id,
            exercise_name: s.exercise_name,
            muscle_group: s.muscle_group,
            equipment: s.equipment,
            sets: s.sets,
            reps: s.reps || "10",
            target_weight_kg: s.weight_kg || 0,
            rest_seconds: isCardio(s) ? 0 : restOf(s),
            rir: "",
            notes: s.hint || null,
            superset_group: s.superset || null,
          }))}
          applyLabel="Aplicar na prévia"
          onApply={(res) => {
            setUndo(null);
            onChange({
              ...draft,
              title: res.title,
              changed: true,
              seeds: cleanSupersets(
                res.exercises.map((it) => ({
                  ...(it.ref != null ? seeds[it.ref] : {}),
                  exercise_id: it.exercise_id,
                  exercise_name: it.exercise_name,
                  muscle_group: it.muscle_group,
                  equipment: it.equipment,
                  sets: it.sets,
                  reps: it.reps,
                  weight_kg: it.target_weight_kg,
                  rest_seconds: it.rest_seconds,
                  hint: it.notes || undefined,
                  superset: it.superset_group || null,
                }))
              ),
            });
          }}
          onClose={() => setShowAgent(false)}
        />
      )}
    </div>
  );
};

const Stepper: React.FC<{ label: string; value: number; min: number; max: number; step?: number; name: string; suffix?: string; onChange: (v: number) => void }> = ({
  label,
  suffix,
  value,
  min,
  max,
  step = 1,
  name,
  onChange,
}) => (
  <div className="flex items-center gap-1.5">
    <button type="button" className="og-icon-btn" aria-label={`Menos ${label} em ${name}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}>
      <Minus className="w-4 h-4" />
    </button>
    <span className="og-subhead og-semibold og-num text-center" style={{ minWidth: 22 }}>
      {value}
    </span>
    <button type="button" className="og-icon-btn" aria-label={`Mais ${label} em ${name}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}>
      <Plus className="w-4 h-4" />
    </button>
    <span className="og-foot og-l2">{suffix ?? label}</span>
  </div>
);
