import React, { useMemo, useState } from "react";
import { ChevronRight, Flame, Play, Plus, RefreshCw, Sparkles, Trophy } from "lucide-react";
import { api } from "../../api";
import type { TodayWorkoutSuggestion, WorkoutSession, WorkoutStats, WorkoutsSummary } from "../../types";
import { AgentEditSheet } from "./AgentEditSheet";
import { Empty, MuscleDot, SectionHeader, fmtKg, fmtNum, localIso, parseIso, relativeDay } from "./shared";

const QUICK_EXAMPLES = ["Só com barra e halter", "45 min de bíceps e tríceps só com halteres", "Pernas sem máquina, 1 hora", "30 min só de peito", "20 min de cardio"];
const WEEK_LETTERS = ["S", "T", "Q", "Q", "S", "S", "D"];

interface Props {
  summary: WorkoutsSummary | null;
  stats: WorkoutStats | null;
  suggestion: TodayWorkoutSuggestion | null;
  loadingSuggestion: boolean;
  hasLiveWorkout: boolean;
  onReloadSuggestion: () => void;
  onSuggestion: (s: TodayWorkoutSuggestion) => void;
  onStartSuggestion: (s: TodayWorkoutSuggestion) => void;
  onStartEmpty: () => void;
  onResume: () => void;
  onOpenSession: (s: WorkoutSession) => void;
  onGoPlans: () => void;
  onGoStats: () => void;
}

export const HomeView: React.FC<Props> = ({
  summary,
  stats,
  suggestion,
  loadingSuggestion,
  hasLiveWorkout,
  onReloadSuggestion,
  onSuggestion,
  onStartSuggestion,
  onStartEmpty,
  onResume,
  onOpenSession,
  onGoPlans,
  onGoStats,
}) => {
  const [quickText, setQuickText] = useState("");
  const [quickLoading, setQuickLoading] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const week = useMemo(() => {
    const today = parseIso(localIso());
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const iso = localIso(d);
      return { iso, letter: WEEK_LETTERS[i], day: d.getDate(), trained: !!summary?.trained_dates_detail?.[iso]?.length, isToday: iso === localIso(today), future: d > today };
    });
  }, [summary]);

  const thisWeek = stats?.weekly?.[stats.weekly.length - 1];

  const quick = async (text: string) => {
    if (!text.trim()) return;
    setQuickLoading(true);
    setQuickError(null);
    try {
      onSuggestion(await api.quickWorkout({ text }));
    } catch (err: any) {
      setQuickError(err.message || String(err));
    } finally {
      setQuickLoading(false);
    }
  };

  return (
    <div className="pb-28">
      {editing && suggestion && (
        <AgentEditSheet
          title={suggestion.title}
          items={suggestion.exercises.map((ex) => ({
            exercise_id: ex.exercise_id,
            exercise_name: ex.exercise_name,
            muscle_group: ex.muscle_group,
            equipment: ex.equipment,
            sets: ex.sets_count || 3,
            reps: ex.reps || "10",
            target_weight_kg: ex.weight_kg || 0,
            rest_seconds: ex.rest_seconds ?? (ex.muscle_group === "Cardio" ? 0 : 90),
            rir: "",
            notes: ex.notes || null,
          }))}
          applyLabel="Usar este treino"
          onApply={(res) =>
            onSuggestion({
              ...suggestion,
              title: res.title,
              muscle_groups: res.target_muscles,
              reason: res.summary || suggestion.reason,
              understood: res.understood,
              exercises: res.exercises.map((it) => ({
                exercise_id: it.exercise_id,
                exercise_name: it.exercise_name,
                muscle_group: it.muscle_group,
                equipment: it.equipment,
                sets_count: it.sets,
                reps: it.reps,
                weight_kg: it.target_weight_kg,
                rest_seconds: it.rest_seconds,
                notes: it.notes || undefined,
              })),
            })
          }
          onClose={() => setEditing(false)}
        />
      )}
      {/* Semana */}
      <div className="px-4 pt-4">
        <div className="og-card">
          <div className="grid grid-cols-7 gap-1 text-center">
            {week.map((d) => (
              <div key={d.iso} className="flex flex-col items-center gap-1.5">
                <span className="og-cap og-l3">{d.letter}</span>
                <span
                  className="flex items-center justify-center og-subhead og-num"
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 999,
                    background: d.trained ? "var(--acc)" : "transparent",
                    color: d.trained ? "var(--on-acc)" : d.future ? "var(--label-3)" : "var(--label)",
                    fontWeight: d.trained || d.isToday ? 600 : 400,
                    boxShadow: d.isToday && !d.trained ? "inset 0 0 0 1.5px var(--acc)" : undefined,
                  }}
                >
                  {d.day}
                </span>
              </div>
            ))}
          </div>
          <div className="og-hair my-3.5" />
          <button type="button" className="grid grid-cols-3 gap-2 w-full text-left" onClick={onGoStats}>
            <div>
              <div className="og-title3 og-num">{summary?.days_trained_this_week ?? 0}</div>
              <div className="og-cap og-l2">treinos na semana</div>
            </div>
            <div>
              <div className="og-title3 og-num flex items-center gap-1">
                {stats?.week_streak ?? 0}
                {(stats?.week_streak ?? 0) > 1 && <Flame className="w-4 h-4 og-orange" />}
              </div>
              <div className="og-cap og-l2">semanas seguidas</div>
            </div>
            <div>
              <div className="og-title3 og-num">{fmtNum(thisWeek?.volume_kg ?? 0)}</div>
              <div className="og-cap og-l2">kg na semana</div>
            </div>
          </button>
        </div>
      </div>

      {/* Treino de hoje */}
      <SectionHeader
        title={hasLiveWorkout ? "Em andamento" : "Treino de hoje"}
        action={
          !hasLiveWorkout && (
            <button className="og-btn plain sm" onClick={onReloadSuggestion} disabled={loadingSuggestion}>
              <RefreshCw className={`w-3.5 h-3.5 ${loadingSuggestion ? "animate-spin" : ""}`} /> Atualizar
            </button>
          )
        }
      />
      <div className="px-4">
        {hasLiveWorkout ? (
          <div className="og-card flex items-center justify-between gap-3">
            <div>
              <div className="og-callout og-semibold">Você tem um treino aberto</div>
              <div className="og-foot og-l2">Continue de onde parou.</div>
            </div>
            <button className="og-btn glow" onClick={onResume}>
              <Play className="w-4 h-4" /> Retomar
            </button>
          </div>
        ) : suggestion ? (
          <div className="og-card">
            <div className="og-cap og-acc og-semibold uppercase tracking-wide flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5" /> Sugestão
            </div>
            <div className="og-title3 mt-1 leading-snug">{suggestion.title}</div>
            <p className="og-foot og-l2 mt-1">
              {suggestion.reason}
              {suggestion.trained_today ? " Você já treinou hoje: pode deixar para amanhã." : ""}
            </p>
            {!!suggestion.understood?.length && (
              <div className="flex flex-wrap gap-1.5 mt-2 items-center">
                <span className="og-cap og-l2">Entendi:</span>
                {suggestion.understood.map((u) => (
                  <span key={u} className="og-badge acc">
                    {u}
                  </span>
                ))}
              </div>
            )}
            <div className="mt-3 space-y-1.5">
              {suggestion.exercises.slice(0, 5).map((ex, i) => (
                <div key={i} className="flex items-center gap-2 og-subhead">
                  <MuscleDot group={ex.muscle_group} />
                  <span className="truncate flex-1">{ex.exercise_name}</span>
                  <span className="og-foot og-l2 og-num shrink-0">
                    {ex.muscle_group === "Cardio" ? ex.reps : `${ex.sets_count}×${ex.reps}`}
                  </span>
                </div>
              ))}
              {suggestion.exercises.length > 5 && <div className="og-foot og-l3">+{suggestion.exercises.length - 5} exercícios</div>}
            </div>
            <button className="og-btn full glow mt-4" onClick={() => onStartSuggestion(suggestion)} disabled={suggestion.exercises.length === 0}>
              <Play className="w-4 h-4" /> Começar treino
            </button>
            {suggestion.exercises.length > 0 && (
              <button className="og-btn tint full mt-2" onClick={() => setEditing(true)}>
                <Sparkles className="w-4 h-4" /> Ajustar com o agente
              </button>
            )}
          </div>
        ) : (
          <div className="og-card og-foot og-l2">{loadingSuggestion ? "Analisando seus últimos treinos..." : "Sem sugestão no momento."}</div>
        )}
      </div>

      {/* Treino rápido */}
      {!hasLiveWorkout && (
        <>
          <SectionHeader title="Treino rápido" />
          <div className="px-4">
            <div className="og-card space-y-3">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  quick(quickText);
                }}
              >
                <input
                  className="og-input"
                  placeholder="Ex: peito e tríceps, só barra e halter, 45 min"
                  value={quickText}
                  onChange={(e) => setQuickText(e.target.value)}
                />
                <button className="og-btn tint" disabled={quickLoading || !quickText.trim()}>
                  {quickLoading ? "..." : "Montar"}
                </button>
              </form>
              <div className="og-scroll-x">
                {QUICK_EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    className="og-chip"
                    onClick={() => {
                      setQuickText(ex);
                      quick(ex);
                    }}
                  >
                    {ex}
                  </button>
                ))}
              </div>
              {quickError && <p className="og-foot og-red">{quickError}</p>}
            </div>
            <div className="grid grid-cols-2 gap-2 mt-2">
              <button className="og-btn gray" onClick={onStartEmpty}>
                <Plus className="w-4 h-4" /> Treino vazio
              </button>
              <button className="og-btn gray" onClick={onGoPlans}>
                Minhas fichas
              </button>
            </div>
          </div>
        </>
      )}

      {/* Últimos treinos */}
      <SectionHeader title="Últimos treinos" />
      <div className="px-4">
        {!summary?.recent_sessions?.length ? (
          <Empty title="Nenhum treino ainda" text="Quando você finalizar um treino, ele aparece aqui com as cargas de cada série." />
        ) : (
          <div className="og-list">
            {summary.recent_sessions.slice(0, 6).map((s) => (
              <button key={s.id} type="button" className="og-row" onClick={() => onOpenSession(s)}>
                <div className="min-w-0 flex-1">
                  <div className="og-subhead og-semibold truncate">{s.title}</div>
                  <div className="og-cap og-l2 truncate">
                    {relativeDay(s.session_date)} · {s.exercises_count} exercícios · {s.total_sets} séries · {s.duration_minutes} min
                  </div>
                </div>
                <span className="og-foot og-l2 og-num shrink-0">{fmtNum(s.total_volume_kg)} kg</span>
                <ChevronRight className="w-4 h-4 og-l3 shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Recordes */}
      {!!summary?.personal_records?.length && (
        <>
          <SectionHeader
            title="Recordes pessoais"
            action={
              <button className="og-btn plain sm" onClick={onGoStats}>
                Ver evolução
              </button>
            }
          />
          <div className="px-4">
            <div className="og-list">
              {summary.personal_records.slice(0, 5).map((pr) => (
                <div key={pr.exercise_name} className="og-row">
                  <Trophy className="w-4 h-4 og-orange shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="og-subhead truncate">{pr.exercise_name}</div>
                    <div className="og-cap og-l2">
                      1RM est. {fmtKg(pr.estimated_1rm_kg)} · {pr.times_trained}× treinado
                    </div>
                  </div>
                  <span className="og-subhead og-semibold og-num shrink-0">{fmtKg(pr.personal_record_kg)}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
