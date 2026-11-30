import React, { useCallback, useEffect, useState } from "react";
import { BarChart3, BookOpen, ClipboardList, Home, Ruler, Timer } from "lucide-react";
import { api } from "../api";
import { ExerciseDetailModal } from "./ExerciseDetailModal";
import type { AgentProfile, TodayWorkoutSuggestion, WorkoutExercise, WorkoutSession, WorkoutStats, WorkoutsSummary } from "../types";
import "./workouts/og.css";
import { HomeView } from "./workouts/HomeView";
import { LiveDock, LiveWorkoutView } from "./workouts/LiveWorkout";
import { PlansView } from "./workouts/PlansView";
import { StatsView } from "./workouts/StatsView";
import { BodyView } from "./workouts/BodyView";
import { LibraryView } from "./workouts/LibraryView";
import { BodyMapDefs } from "./workouts/BodyMap";
import { SessionSheet } from "./workouts/SessionSheet";
import { formatDay, localIso } from "./workouts/shared";
import { seedsFromPlan, seedsFromSession, seedsFromSuggestion, useLiveWorkout } from "./workouts/useLiveWorkout";

type Tab = "home" | "live" | "plans" | "stats" | "body" | "library";

interface WorkoutsSectionProps {
  summary: WorkoutsSummary | null;
  exercises: WorkoutExercise[];
  agents: AgentProfile[];
  darkMode: boolean;
  initialSubTab?: "diary" | "plans" | "library";
  /** Agente já escolhido para gerar a ficha (vindo da aba Agentes). */
  preferredAgentId?: number | null;
  onRefresh: () => Promise<void>;
  onOpenAgentsTab: () => void;
}

const TAB_FROM_LEGACY: Record<string, Tab> = { diary: "home", plans: "plans", library: "library" };

/**
 * Área de Treinos com visual no estilo iOS (inspirado no openGym): início com a sugestão do dia,
 * treino ao vivo série a série com timer de descanso e recordes, fichas (inclusive criadas pelo agente),
 * estatísticas, corpo (peso e medidas) e biblioteca de exercícios.
 */
export const WorkoutsSection: React.FC<WorkoutsSectionProps> = ({
  summary,
  exercises,
  agents,
  darkMode,
  initialSubTab,
  preferredAgentId,
  onRefresh,
  onOpenAgentsTab,
}) => {
  const live = useLiveWorkout();
  const [tab, setTab] = useState<Tab>(() => (initialSubTab ? TAB_FROM_LEGACY[initialSubTab] : live.workout ? "live" : "home"));
  const [stats, setStats] = useState<WorkoutStats | null>(null);
  const [suggestion, setSuggestion] = useState<TodayWorkoutSuggestion | null>(null);
  const [loadingSuggestion, setLoadingSuggestion] = useState(false);
  const [detailExerciseId, setDetailExerciseId] = useState<number | null>(null);
  const [openSession, setOpenSession] = useState<WorkoutSession | null>(null);
  const [starting, setStarting] = useState(false);
  const detailExercise = exercises.find((x) => x.id === detailExerciseId) || null;

  useEffect(() => {
    if (initialSubTab) setTab(TAB_FROM_LEGACY[initialSubTab]);
  }, [initialSubTab]);

  const loadStats = useCallback(async () => {
    try {
      setStats(await api.getWorkoutStats());
    } catch (err) {
      console.error("Erro ao carregar estatísticas de treino:", err);
    }
  }, []);

  const loadSuggestion = useCallback(async () => {
    setLoadingSuggestion(true);
    try {
      setSuggestion(await api.suggestTodayWorkout());
    } catch (err) {
      console.error("Erro ao sugerir treino:", err);
    } finally {
      setLoadingSuggestion(false);
    }
  }, []);

  useEffect(() => {
    loadStats();
    loadSuggestion();
  }, [loadStats, loadSuggestion]);

  const refresh = useCallback(async () => {
    await Promise.all([onRefresh(), loadStats()]);
  }, [onRefresh, loadStats]);

  const go = (t: Tab) => {
    setTab(t);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  /** Abre um treino ao vivo. Se já existe um em andamento, pergunta antes de trocar. */
  const startWorkout = async (opts: Parameters<typeof live.start>[0]) => {
    if (live.workout && !window.confirm(`Há um treino em andamento (${live.workout.title}). Descartar e começar outro?`)) {
      go("live");
      return;
    }
    setStarting(true);
    try {
      await live.start(opts);
      go("live");
    } finally {
      setStarting(false);
    }
  };

  const tabs: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
    { id: "home", label: "Início", icon: <Home className="w-4 h-4" /> },
    { id: "live", label: "Treino", icon: <Timer className="w-4 h-4" /> },
    { id: "plans", label: "Fichas", icon: <ClipboardList className="w-4 h-4" /> },
    { id: "stats", label: "Estatísticas", icon: <BarChart3 className="w-4 h-4" /> },
    { id: "body", label: "Corpo", icon: <Ruler className="w-4 h-4" /> },
    { id: "library", label: "Exercícios", icon: <BookOpen className="w-4 h-4" /> },
  ];

  return (
    <div className="og w-full" data-theme={darkMode ? "dark" : "light"}>
      <BodyMapDefs />
      <div className="max-w-[760px] mx-auto">
        {tab !== "live" && (
          <header className="px-4 pt-5">
            <div className="og-foot og-l2 first-letter:uppercase">{formatDay(localIso(), { weekday: "long", day: "numeric", month: "long" })}</div>
            <h1 className="og-large">{tab === "home" ? "Treinos" : tabs.find((t) => t.id === tab)?.label}</h1>
          </header>
        )}

        <nav className="og-tabs og-glass mt-2" aria-label="Seções de treino">
          {tabs.map((t) => (
            <button key={t.id} type="button" className={`og-tab ${tab === t.id ? "on" : ""}`} onClick={() => go(t.id)} aria-current={tab === t.id ? "page" : undefined}>
              {t.id === "live" && live.workout ? <span className="dot" aria-label="em andamento" /> : t.icon}
              {t.label}
            </button>
          ))}
        </nav>

        {starting && <div className="px-4 pt-3 og-foot og-l2">Preparando o treino com suas últimas cargas...</div>}

        {tab === "home" && (
          <HomeView
            summary={summary}
            stats={stats}
            suggestion={suggestion}
            loadingSuggestion={loadingSuggestion}
            hasLiveWorkout={!!live.workout}
            onReloadSuggestion={loadSuggestion}
            onSuggestion={setSuggestion}
            onStartSuggestion={(s) => startWorkout({ title: s.title, plan_id: s.plan_id, seeds: seedsFromSuggestion(s) })}
            onStartEmpty={() => startWorkout({ title: "Treino livre", seeds: [] })}
            onResume={() => go("live")}
            onOpenSession={setOpenSession}
            onGoPlans={() => go("plans")}
            onGoStats={() => go("stats")}
          />
        )}

        {tab === "live" && (
          <LiveWorkoutView
            live={live}
            exercises={exercises}
            onOpenDetail={setDetailExerciseId}
            onFinished={async () => {
              await refresh();
              loadSuggestion();
            }}
            onExit={() => go("home")}
          />
        )}

        {tab === "plans" && (
          <PlansView
            summary={summary}
            exercises={exercises}
            agents={agents}
            preferredAgentId={preferredAgentId}
            onRefresh={refresh}
            onOpenAgentsTab={onOpenAgentsTab}
            onStartPlan={(plan) => startWorkout({ title: plan.title, plan_id: plan.id, seeds: seedsFromPlan(plan) })}
            onOpenDetail={setDetailExerciseId}
            onRoutineChanged={loadSuggestion}
          />
        )}

        {tab === "stats" && <StatsView stats={stats} summary={summary} onOpenSession={setOpenSession} />}

        {tab === "body" && <BodyView />}

        {tab === "library" && (
          <LibraryView
            exercises={exercises}
            hasLiveWorkout={!!live.workout}
            onOpenDetail={setDetailExerciseId}
            onRefresh={refresh}
            onUse={async (ex) => {
              const seed = {
                exercise_id: ex.id,
                exercise_name: ex.name,
                muscle_group: ex.muscle_group,
                equipment: ex.equipment,
                sets: ex.muscle_group === "Cardio" ? 1 : 3,
                reps: ex.muscle_group === "Cardio" ? "15 min" : "8-12",
                weight_kg: ex.last_weight_kg || 0,
              };
              if (live.workout) {
                await live.addExercises([seed]);
                go("live");
              } else {
                await startWorkout({ title: "Treino livre", seeds: [seed] });
              }
            }}
          />
        )}
      </div>

      <LiveDock live={live} showResume={tab !== "live"} onOpen={() => go("live")} />

      {openSession && (
        <SessionSheet
          session={openSession}
          onClose={() => setOpenSession(null)}
          onDeleted={refresh}
          onRepeat={(s) => {
            setOpenSession(null);
            startWorkout({ title: s.title, plan_id: s.plan_id ?? null, seeds: seedsFromSession(s) });
          }}
        />
      )}

      {detailExercise && (
        <ExerciseDetailModal exercise={detailExercise} darkMode={darkMode} onClose={() => setDetailExerciseId(null)} onSaved={onRefresh} />
      )}
    </div>
  );
};
