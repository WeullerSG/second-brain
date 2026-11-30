import { useCallback, useEffect, useState } from "react";
import { accountStorageKey, api, getViewAccount, session, type AgentEditItem } from "../../api";
import type {
  PrefillResult,
  TodayWorkoutSuggestion,
  WorkoutPlan,
  WorkoutSession,
  WorkoutSessionExerciseItem,
} from "../../types";
import { localIso } from "./shared";

export interface LiveSet {
  id: string;
  weight: number | "";
  reps: number | "";
  done: boolean;
  warmup: boolean;
  rir?: number | null;
  /** Recorde batido nesta série (calculado ao marcar como feita). */
  pr?: "carga" | "1rm" | null;
  /** Drop set: id da série principal desta redução de carga. */
  dropOf?: string | null;
}

export interface LiveExercise {
  key: string;
  exercise_id?: number | null;
  exercise_name: string;
  muscle_group: string;
  equipment: string;
  target_reps: string;
  rest_seconds: number;
  sets: LiveSet[];
  hint?: string;
  notes?: string;
  prefill?: PrefillResult;
  /** Exercícios com o mesmo id de superset são feitos alternados, sem descanso entre eles. */
  superset?: string | null;
}

export interface LiveWorkoutState {
  title: string;
  plan_id: number | null;
  started_at: number;
  session_date: string;
  exercises: LiveExercise[];
  notes: string;
}

export interface RestTimer {
  endsAt: number;
  total: number;
  exercise: string;
}

/** Exercício a partir de qualquer origem (ficha, sugestão, histórico ou biblioteca). */
export interface LiveSeed {
  exercise_id?: number | null;
  exercise_name: string;
  muscle_group: string;
  equipment: string;
  sets: number;
  reps: string;
  weight_kg?: number;
  rest_seconds?: number;
  hint?: string;
  superset?: string | null;
}

const STORE_KEY = "sb_live_workout_v1";
const REST_KEY = "sb_rest_timer_v1";

const uid = () => Math.random().toString(36).slice(2, 10);

function load<T>(key: string): T | null {
  try {
    let raw = localStorage.getItem(accountStorageKey(key));
    // Antes das contas separadas, o treino aberto ficava nesta chave (era do administrador)
    if (raw === null && session.isOwner && !getViewAccount()) {
      raw = localStorage.getItem(key);
      localStorage.removeItem(key);
    }
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function save(key: string, value: unknown) {
  try {
    if (value == null) localStorage.removeItem(accountStorageKey(key));
    else localStorage.setItem(accountStorageKey(key), JSON.stringify(value));
  } catch {
    // armazenamento cheio ou bloqueado: o treino fica só na memória
  }
}

const firstInt = (reps: string, fallback = 10) => {
  const m = String(reps || "").match(/\d+/);
  return m ? Number(m[0]) : fallback;
};

export const isCardio = (ex: { muscle_group: string }) => ex.muscle_group === "Cardio";

export function seedsFromPlan(plan: WorkoutPlan): LiveSeed[] {
  return (plan.exercises || []).map((pe) => ({
    exercise_id: pe.exercise_id,
    exercise_name: pe.exercise_name,
    muscle_group: pe.muscle_group,
    equipment: pe.equipment,
    sets: pe.muscle_group === "Cardio" ? 1 : pe.sets || 3,
    reps: pe.reps || "10",
    weight_kg: pe.target_weight_kg || 0,
    rest_seconds: pe.rest_seconds || 90,
    hint: pe.notes || undefined,
    superset: pe.superset_group || null,
  }));
}

export function seedsFromSuggestion(sug: TodayWorkoutSuggestion): LiveSeed[] {
  return sug.exercises.map((ex) => ({
    exercise_id: ex.exercise_id,
    exercise_name: ex.exercise_name,
    muscle_group: ex.muscle_group,
    equipment: ex.equipment,
    sets: ex.muscle_group === "Cardio" ? 1 : ex.sets_count || 3,
    reps: ex.reps || "10",
    weight_kg: ex.weight_kg || 0,
    rest_seconds: ex.rest_seconds,
    hint: ex.notes || undefined,
  }));
}

export function seedsFromSession(sess: WorkoutSession): LiveSeed[] {
  return (sess.exercises_performed || []).map((ex) => ({
    exercise_id: ex.exercise_id,
    exercise_name: ex.exercise_name,
    muscle_group: ex.muscle_group,
    equipment: ex.equipment,
    // Repete só as séries de trabalho (o aquecimento é marcado na hora, se quiser)
    sets: ex.muscle_group === "Cardio" ? 1 : ex.set_details?.filter((s) => !s.is_warmup && s.drop_of == null).length || ex.sets_count || 3,
    reps: ex.reps || "10",
    weight_kg: ex.weight_kg || 0,
    superset: ex.superset_group || null,
  }));
}

function buildExercise(seed: LiveSeed, pre?: PrefillResult): LiveExercise {
  const cardio = isCardio(seed);
  const hasHistory = !!pre?.last_date;
  const weight = cardio ? 0 : hasHistory ? pre!.suggested_weight_kg : seed.weight_kg || 0;
  const reps = cardio ? firstInt(seed.reps, 15) : hasHistory ? pre!.suggested_reps : firstInt(seed.reps);
  const n = Math.max(1, seed.sets);
  return {
    key: uid(),
    exercise_id: seed.exercise_id,
    exercise_name: seed.exercise_name,
    muscle_group: seed.muscle_group,
    equipment: seed.equipment,
    target_reps: seed.reps,
    rest_seconds: seed.rest_seconds || (cardio ? 0 : 90),
    hint: seed.hint,
    prefill: pre,
    superset: seed.superset || null,
    sets: Array.from({ length: n }, () => ({
      id: uid(),
      weight: cardio ? "" : weight,
      reps,
      done: false,
      warmup: false,
    })),
  };
}

async function prefillFor(seeds: LiveSeed[]): Promise<Array<PrefillResult | undefined>> {
  try {
    const res = await api.prefillWorkout(
      seeds.map((s) => ({
        exercise_id: s.exercise_id,
        exercise_name: s.exercise_name,
        equipment: s.equipment,
        reps: s.reps,
        sets: s.sets,
      }))
    );
    return seeds.map((_, i) => res[i]);
  } catch {
    // sem conexão: começa com as cargas da ficha
    return seeds.map(() => undefined);
  }
}

export function useLiveWorkout() {
  const [workout, setWorkout] = useState<LiveWorkoutState | null>(() => load<LiveWorkoutState>(STORE_KEY));
  const [rest, setRest] = useState<RestTimer | null>(() => {
    const r = load<RestTimer>(REST_KEY);
    return r && r.endsAt > Date.now() ? r : null;
  });
  const [now, setNow] = useState(Date.now());

  useEffect(() => save(STORE_KEY, workout), [workout]);
  useEffect(() => save(REST_KEY, rest), [rest]);

  // Relógio do treino e do descanso
  useEffect(() => {
    if (!workout && !rest) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [workout, rest]);

  // Descanso acabou: vibra (no celular) e some
  useEffect(() => {
    if (rest && now >= rest.endsAt) {
      try {
        navigator.vibrate?.([180, 80, 180]);
      } catch {
        // sem suporte a vibração
      }
      setRest(null);
    }
  }, [now, rest]);

  const start = useCallback(
    async (opts: { title: string; plan_id?: number | null; seeds: LiveSeed[]; session_date?: string }) => {
      const pre = await prefillFor(opts.seeds);
      setRest(null);
      setWorkout({
        title: opts.title,
        plan_id: opts.plan_id ?? null,
        started_at: Date.now(),
        session_date: opts.session_date || localIso(),
        notes: "",
        exercises: opts.seeds.map((s, i) => buildExercise(s, pre[i])),
      });
    },
    []
  );

  const addExercises = useCallback(async (seeds: LiveSeed[]) => {
    const pre = await prefillFor(seeds);
    setWorkout((w) => (w ? { ...w, exercises: [...w.exercises, ...seeds.map((s, i) => buildExercise(s, pre[i]))] } : w));
  }, []);

  const update = useCallback((fn: (w: LiveWorkoutState) => LiveWorkoutState) => {
    setWorkout((w) => (w ? fn(w) : w));
  }, []);

  /** Aplica a edição do agente: o que já foi feito fica; o resto troca, entra ou sai. */
  const applyEdit = useCallback(async (items: AgentEditItem[], keys: string[]) => {
    const isNew = (it: AgentEditItem) => it.ref == null;
    const seeds: LiveSeed[] = items.filter(isNew).map((it) => ({
      exercise_id: it.exercise_id,
      exercise_name: it.exercise_name,
      muscle_group: it.muscle_group,
      equipment: it.equipment,
      sets: it.muscle_group === "Cardio" ? 1 : it.sets,
      reps: it.reps,
      weight_kg: it.target_weight_kg || 0,
      rest_seconds: it.rest_seconds,
      hint: it.notes || undefined,
    }));
    const pre = seeds.length ? await prefillFor(seeds) : [];
    const built = seeds.map((s, i) => buildExercise(s, pre[i]));
    setWorkout((w) => {
      if (!w) return w;
      let next = 0;
      const exercises = items.flatMap((it): LiveExercise[] => {
        if (isNew(it)) return [built[next++]];
        const ex = w.exercises.find((x) => x.key === keys[it.ref!]);
        if (!ex) return [];
        // Começou a fazer enquanto o agente pensava: não mexe
        if (ex.sets.some((s) => s.done) || isCardio(ex)) return [ex];
        const reps = firstInt(it.reps);
        const changedReps = it.reps !== ex.target_reps;
        const mains = ex.sets.filter((s) => !s.dropOf);
        let sets = ex.sets;
        if (mains.length > it.sets) {
          const keep = new Set(mains.slice(0, it.sets).map((s) => s.id));
          sets = sets.filter((s) => keep.has(s.dropOf || s.id));
        } else if (mains.length < it.sets) {
          const last = mains[mains.length - 1];
          sets = [
            ...sets,
            ...Array.from({ length: it.sets - mains.length }, () => ({ id: uid(), weight: last?.weight ?? ("" as const), reps: last?.reps ?? reps, done: false, warmup: false })),
          ];
        }
        return [
          {
            ...ex,
            target_reps: it.reps,
            rest_seconds: it.rest_seconds,
            superset: it.superset_group ? ex.superset : null,
            sets: changedReps ? sets.map((s) => (s.dropOf ? s : { ...s, reps })) : sets,
          },
        ];
      });
      // Nada que já tem série feita pode sumir
      const missing = w.exercises.filter((x) => x.sets.some((s) => s.done) && !exercises.includes(x));
      return { ...w, exercises: [...missing, ...exercises] };
    });
  }, []);

  const updateExercise = useCallback(
    (key: string, fn: (ex: LiveExercise) => LiveExercise) =>
      update((w) => ({ ...w, exercises: w.exercises.map((ex) => (ex.key === key ? fn(ex) : ex)) })),
    [update]
  );

  const startRest = useCallback((seconds: number, exercise: string) => {
    if (seconds <= 0) return;
    setRest({ endsAt: Date.now() + seconds * 1000, total: seconds, exercise });
    setNow(Date.now());
  }, []);

  const adjustRest = useCallback((delta: number) => {
    setRest((r) => (r ? { ...r, endsAt: Math.max(Date.now() + 1000, r.endsAt + delta * 1000), total: Math.max(5, r.total + delta) } : r));
  }, []);

  const discard = useCallback(() => {
    setWorkout(null);
    setRest(null);
  }, []);

  return { workout, rest, now, start, addExercises, applyEdit, update, updateExercise, startRest, adjustRest, setRest, discard };
}

export type LiveWorkoutApi = ReturnType<typeof useLiveWorkout>;

/** Séries principais (sem as reduções de drop set). */
export const mainSets = (ex: LiveExercise) => ex.sets.filter((s) => !s.dropOf);

/** Arredonda a carga para o passo do equipamento (halteres sobem de 1 em 1 kg, o resto de 2,5). */
export function roundLoad(weight: number, equipment: string): number {
  const step = /halter|kettlebell/i.test(equipment) ? 1 : 2.5;
  return Math.max(0, Math.round(weight / step) * step);
}

/** Letra de cada superset na ordem em que aparece no treino (A, B, C...). */
export function supersetLetters(exercises: Array<{ superset?: string | null }>): Record<string, string> {
  const counts: Record<string, number> = {};
  for (const ex of exercises) if (ex.superset) counts[ex.superset] = (counts[ex.superset] || 0) + 1;
  const out: Record<string, string> = {};
  for (const ex of exercises) {
    if (ex.superset && counts[ex.superset] > 1 && !out[ex.superset]) {
      out[ex.superset] = String.fromCharCode(65 + Object.keys(out).length);
    }
  }
  return out;
}

/** Converte o treino ao vivo no formato do diário (só séries marcadas como feitas). */
export function toSessionExercises(w: LiveWorkoutState): WorkoutSessionExerciseItem[] {
  const out: Array<WorkoutSessionExerciseItem & { _group?: string | null }> = [];
  for (const ex of w.exercises) {
    // Redução de drop set só entra se a série principal foi feita
    const doneMainIds = new Set(ex.sets.filter((s) => s.done && !s.dropOf).map((s) => s.id));
    const done = ex.sets.filter((s) => s.done && Number(s.reps) > 0 && (!s.dropOf || doneMainIds.has(s.dropOf)));
    const mains = done.filter((s) => !s.dropOf);
    if (mains.length === 0) continue;
    const working = mains.filter((s) => !s.warmup);
    const ref = working.length ? working : mains;
    const top = Math.max(...ref.map((s) => Number(s.weight) || 0));
    const numberOf: Record<string, number> = {};
    mains.forEach((s, i) => (numberOf[s.id] = i + 1));
    out.push({
      exercise_id: ex.exercise_id,
      exercise_name: ex.exercise_name,
      muscle_group: ex.muscle_group,
      equipment: ex.equipment,
      sets_count: mains.length,
      reps: isCardio(ex) ? `${Number(ref[0].reps)} min` : String(Number(ref[0].reps)),
      weight_kg: top,
      set_details: done.map((s, i) => ({
        set_number: s.dropOf ? numberOf[s.dropOf] : numberOf[s.id],
        reps: Number(s.reps),
        weight_kg: Number(s.weight) || 0,
        rir: s.rir ?? null,
        is_warmup: s.warmup,
        drop_of: s.dropOf ? numberOf[s.dropOf] : null,
      })),
      notes: ex.notes || undefined,
      _group: ex.superset,
    });
  }
  // Superset só vale se pelo menos dois exercícios do grupo foram feitos
  const letters = supersetLetters(out.map((e) => ({ superset: e._group })));
  return out.map(({ _group, ...e }) => ({ ...e, superset_group: _group ? letters[_group] || null : null }));
}
