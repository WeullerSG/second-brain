import React, { useMemo, useState } from "react";
import { ArrowDownRight, Check, ChevronRight, Clock, Link2, MoreHorizontal, Plus, Search, Sparkles, Timer, Trash2, Trophy, Unlink, X } from "lucide-react";
import { api } from "../../api";
import type { NewPersonalRecord, WorkoutExercise } from "../../types";
import { AgentEditSheet } from "./AgentEditSheet";
import { MuscleThumb } from "./BodyMap";
import { Empty, MuscleDot, Sheet, epley, fmtClock, fmtKg, fmtNum, localIso } from "./shared";
import {
  isCardio,
  roundLoad,
  supersetLetters,
  toSessionExercises,
  type LiveExercise,
  type LiveSet,
  type LiveWorkoutApi,
} from "./useLiveWorkout";

const newId = () => Math.random().toString(36).slice(2, 10);

const REST_OPTIONS = [0, 45, 60, 90, 120, 180];

interface Props {
  live: LiveWorkoutApi;
  exercises: WorkoutExercise[];
  onOpenDetail: (exerciseId: number) => void;
  onFinished: () => Promise<void>;
  onExit: () => void;
}

export const LiveWorkoutView: React.FC<Props> = ({ live, exercises, onOpenDetail, onFinished, onExit }) => {
  const { workout, now } = live;
  const [showAdd, setShowAdd] = useState(false);
  /** Treino como estava ao abrir o agente (as séries podem mudar enquanto ele responde). */
  const [agentFor, setAgentFor] = useState<LiveExercise[] | null>(null);
  const [showFinish, setShowFinish] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);

  const totals = useMemo(() => {
    let done = 0;
    let all = 0;
    let volume = 0;
    for (const ex of workout?.exercises || []) {
      for (const s of ex.sets) {
        if (!s.dropOf) all++;
        if (s.done) {
          if (!s.dropOf) done++;
          if (!s.warmup) volume += (Number(s.weight) || 0) * (Number(s.reps) || 0);
        }
      }
    }
    return { done, all, volume };
  }, [workout]);

  if (!workout) {
    return (
      <div className="px-4 pt-4">
        <Empty
          icon={<Timer className="w-8 h-8" />}
          title="Nenhum treino em andamento"
          text="Comece pela sugestão do dia, por uma ficha ou por um treino vazio na aba Início."
          action={
            <button className="og-btn" onClick={onExit}>
              Ir para o Início
            </button>
          }
        />
      </div>
    );
  }

  const elapsed = (now - workout.started_at) / 1000;
  const lookup = (ex: LiveExercise) =>
    exercises.find((x) => x.id === ex.exercise_id || x.name.toLowerCase() === ex.exercise_name.toLowerCase());

  const setField = (ex: LiveExercise, setId: string, patch: Partial<LiveSet>) => {
    live.updateExercise(ex.key, (e) => {
      const idx = e.sets.findIndex((s) => s.id === setId);
      const old = e.sets[idx];
      return {
        ...e,
        sets: e.sets.map((s, i) => {
          if (i === idx) return { ...s, ...patch };
          // Mudou a carga/reps: as próximas séries ainda não feitas com o mesmo valor acompanham
          if (i > idx && !s.done && !s.dropOf && !old.dropOf) {
            const next = { ...s };
            if (patch.weight !== undefined && s.weight === old.weight) next.weight = patch.weight;
            if (patch.reps !== undefined && s.reps === old.reps) next.reps = patch.reps;
            return next;
          }
          return s;
        }),
      };
    });
  };

  /** Exercícios do mesmo superset (vazio se não estiver em um). */
  const groupOf = (ex: LiveExercise) =>
    ex.superset ? workout.exercises.filter((x) => x.superset === ex.superset) : [];

  /**
   * Quando uma série é marcada, decide se começa o descanso:
   * - série com reduções (drop set) ainda por fazer: sem descanso, emenda nas reduções;
   * - superset: só descansa depois do último exercício do grupo.
   */
  const restAfter = (ex: LiveExercise, set: LiveSet) => {
    const parentId = set.dropOf || set.id;
    const pendingDrops = ex.sets.some((s) => s.dropOf === parentId && s.id !== set.id && !s.done);
    if (pendingDrops) return;
    const group = groupOf(ex);
    if (group.length > 1 && group[group.length - 1].key !== ex.key) return;
    const label = group.length > 1 && ex.superset ? `superset ${letters[ex.superset]}` : ex.exercise_name;
    live.startRest(set.warmup ? Math.min(60, ex.rest_seconds) : ex.rest_seconds, label);
  };

  const toggleDone = (ex: LiveExercise, set: LiveSet) => {
    const done = !set.done;
    let pr: LiveSet["pr"] = null;
    if (done && !set.warmup && !set.dropOf && !isCardio(ex)) {
      const w = Number(set.weight) || 0;
      const r = Number(set.reps) || 0;
      const pre = ex.prefill;
      // Recorde só conta contra o histórico e contra as outras séries de hoje
      const todayBest = Math.max(0, ...ex.sets.filter((s) => s.done && s.id !== set.id && !s.warmup).map((s) => Number(s.weight) || 0));
      const todayBest1rm = Math.max(0, ...ex.sets.filter((s) => s.done && s.id !== set.id && !s.warmup).map((s) => epley(Number(s.weight) || 0, Number(s.reps) || 0)));
      if (pre?.last_date && pre.pr_kg > 0 && w > pre.pr_kg && w > todayBest) pr = "carga";
      else if (pre?.last_date && pre.best_1rm_kg > 0 && epley(w, r) > pre.best_1rm_kg && epley(w, r) > todayBest1rm) pr = "1rm";
    }
    setField(ex, set.id, { done, pr });
    if (done) restAfter(ex, set);
  };

  const addSet = (ex: LiveExercise) =>
    live.updateExercise(ex.key, (e) => {
      const last = [...e.sets].reverse().find((s) => !s.dropOf);
      return {
        ...e,
        sets: [...e.sets, { id: newId(), weight: last?.weight ?? "", reps: last?.reps ?? 10, done: false, warmup: false }],
      };
    });

  /** Drop set: adiciona uma redução de ~20% na carga logo depois da série (a última feita, ou a última da lista). */
  const addDrop = (ex: LiveExercise) =>
    live.updateExercise(ex.key, (e) => {
      const mains = e.sets.filter((s) => !s.dropOf && !s.warmup);
      const parent = [...mains].reverse().find((s) => s.done) || mains[mains.length - 1];
      if (!parent) return e;
      const family = e.sets.filter((s) => s.id === parent.id || s.dropOf === parent.id);
      const base = family[family.length - 1];
      const insertAt = e.sets.indexOf(base) + 1;
      const drop: LiveSet = {
        id: newId(),
        weight: roundLoad((Number(base.weight) || 0) * 0.8, e.equipment),
        reps: base.reps,
        done: false,
        warmup: false,
        dropOf: parent.id,
      };
      return { ...e, sets: [...e.sets.slice(0, insertAt), drop, ...e.sets.slice(insertAt)] };
    });

  const removeSet = (ex: LiveExercise, setId: string) =>
    live.updateExercise(ex.key, (e) => ({ ...e, sets: e.sets.filter((s) => s.id !== setId && s.dropOf !== setId) }));

  /** Junta o exercício ao próximo em um superset (ou entra no grupo do próximo). */
  const linkWithNext = (ex: LiveExercise) =>
    live.update((w) => {
      const i = w.exercises.findIndex((x) => x.key === ex.key);
      const next = w.exercises[i + 1];
      if (!next) return w;
      const id = ex.superset || next.superset || newId();
      const oldNext = next.superset;
      return {
        ...w,
        exercises: w.exercises.map((x, k) =>
          k === i || k === i + 1 || (oldNext && x.superset === oldNext) ? { ...x, superset: id } : x
        ),
      };
    });

  const unlink = (ex: LiveExercise) =>
    live.update((w) => {
      const group = ex.superset;
      let list = w.exercises.map((x) => (x.key === ex.key ? { ...x, superset: null } : x));
      // Se sobrou só um exercício no grupo, ele deixa de ser superset
      if (group && list.filter((x) => x.superset === group).length < 2) {
        list = list.map((x) => (x.superset === group ? { ...x, superset: null } : x));
      }
      return { ...w, exercises: list };
    });

  const letters = supersetLetters(workout.exercises);

  return (
    <div className="pb-40">
      {/* Cabeçalho do treino */}
      <div className="px-4 pt-4 pb-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <input
              className="og-title3 bg-transparent outline-none w-full truncate"
              value={workout.title}
              onChange={(e) => live.update((w) => ({ ...w, title: e.target.value }))}
              aria-label="Nome do treino"
            />
            <div className="og-foot og-l2 flex items-center gap-3 mt-0.5">
              <span className="flex items-center gap-1 og-num">
                <Clock className="w-3.5 h-3.5" /> {fmtClock(elapsed)}
              </span>
              <span>
                {totals.done}/{totals.all} séries
              </span>
              <span className="og-num">{fmtNum(totals.volume)} kg</span>
            </div>
          </div>
          <button className="og-btn sm" onClick={() => setShowFinish(true)}>
            Finalizar
          </button>
        </div>
        {workout.exercises.length > 0 && (
          <button type="button" className="og-btn tint sm full mt-3" onClick={() => setAgentFor(workout.exercises)}>
            <Sparkles className="w-4 h-4" /> Editar com o agente
          </button>
        )}
        <div className="og-progress mt-3">
          <span style={{ width: `${totals.all ? (totals.done / totals.all) * 100 : 0}%`, transition: "width 220ms" }} />
        </div>
      </div>

      <div className="px-4 space-y-3 mt-2">
        {workout.exercises.map((ex, exIndex) => {
          const lib = lookup(ex);
          const cardio = isCardio(ex);
          const pre = ex.prefill;
          const letter = ex.superset ? letters[ex.superset] : undefined;
          const group = letter ? groupOf(ex) : [];
          const posInGroup = group.findIndex((x) => x.key === ex.key);
          const nextEx = workout.exercises[exIndex + 1];
          const joinedAbove = !!letter && workout.exercises[exIndex - 1]?.superset === ex.superset;
          const joinedBelow = !!letter && nextEx?.superset === ex.superset;
          return (
            <div
              key={ex.key}
              className="og-card"
              style={{
                padding: 14,
                ...(letter
                  ? {
                      boxShadow: "inset 3px 0 0 var(--acc)",
                      marginTop: joinedAbove ? 4 : undefined,
                      borderTopLeftRadius: joinedAbove ? 6 : undefined,
                      borderTopRightRadius: joinedAbove ? 6 : undefined,
                      borderBottomLeftRadius: joinedBelow ? 6 : undefined,
                      borderBottomRightRadius: joinedBelow ? 6 : undefined,
                    }
                  : {}),
              }}
            >
              {letter && (
                <div className="og-cap og-acc og-semibold flex items-center gap-1.5 mb-2 flex-wrap">
                  <Link2 className="w-3.5 h-3.5" /> Superset {letter} · {posInGroup + 1}/{group.length}
                  <span className="og-l2" style={{ fontWeight: 400 }}>
                    {posInGroup < group.length - 1 ? "· sem descanso, vá para o próximo" : "· descanse e volte ao primeiro"}
                  </span>
                </div>
              )}
              <div className="flex items-start gap-3">
                <MuscleThumb
                  exercise={lib || { name: ex.exercise_name, muscle_group: ex.muscle_group }}
                  className="w-12 h-12 rounded-[10px]"
                  onClick={lib ? () => onOpenDetail(lib.id) : undefined}
                />
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    className="og-callout og-semibold text-left leading-tight flex items-center gap-1"
                    onClick={lib ? () => onOpenDetail(lib.id) : undefined}
                  >
                    <span className="line-clamp-2">{ex.exercise_name}</span>
                    {lib && <ChevronRight className="w-4 h-4 og-l3 shrink-0" />}
                  </button>
                  <div className="og-cap og-l2 flex items-center gap-1.5 mt-0.5">
                    <MuscleDot group={ex.muscle_group} /> {ex.muscle_group} · {ex.equipment}
                    {!cardio && ex.target_reps && <span>· alvo {ex.target_reps}</span>}
                  </div>
                </div>
                <button className="og-icon-btn" aria-label="Opções do exercício" onClick={() => setMenuFor(menuFor === ex.key ? null : ex.key)}>
                  <MoreHorizontal className="w-4 h-4" />
                </button>
              </div>

              {menuFor === ex.key && (
                <div className="mt-3 rounded-[12px] p-3 space-y-3" style={{ background: "var(--surface-2)" }}>
                  {!cardio && (
                    <div>
                      <div className="og-label">Descanso entre séries</div>
                      <div className="og-scroll-x">
                        {REST_OPTIONS.map((sec) => (
                          <button
                            key={sec}
                            className={`og-chip ${ex.rest_seconds === sec ? "on" : ""}`}
                            style={ex.rest_seconds === sec ? undefined : { background: "var(--surface-3)" }}
                            onClick={() => live.updateExercise(ex.key, (e) => ({ ...e, rest_seconds: sec }))}
                          >
                            {sec === 0 ? "Sem timer" : fmtClock(sec)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <input
                    className="og-input"
                    style={{ background: "var(--surface-3)" }}
                    placeholder="Nota do exercício (ex: pegada fechada)"
                    value={ex.notes || ""}
                    onChange={(e) => live.updateExercise(ex.key, (x) => ({ ...x, notes: e.target.value }))}
                  />
                  {(nextEx && (!ex.superset || nextEx.superset !== ex.superset)) || letter ? (
                    <div className="flex gap-2">
                      {nextEx && (!ex.superset || nextEx.superset !== ex.superset) && (
                        <button
                          className="og-btn tint sm flex-1"
                          onClick={() => {
                            linkWithNext(ex);
                            setMenuFor(null);
                          }}
                        >
                          <Link2 className="w-4 h-4" /> Superset com o próximo
                        </button>
                      )}
                      {letter && (
                        <button
                          className="og-btn gray sm flex-1"
                          style={{ background: "var(--surface-3)" }}
                          onClick={() => {
                            unlink(ex);
                            setMenuFor(null);
                          }}
                        >
                          <Unlink className="w-4 h-4" /> Tirar do superset
                        </button>
                      )}
                    </div>
                  ) : null}
                  <button
                    className="og-btn danger sm full"
                    onClick={() => {
                      unlink(ex);
                      live.update((w) => ({ ...w, exercises: w.exercises.filter((x) => x.key !== ex.key) }));
                      setMenuFor(null);
                    }}
                  >
                    <Trash2 className="w-4 h-4" /> Remover exercício
                  </button>
                </div>
              )}

              {(pre?.last_date || ex.hint) && (
                <div className="og-foot mt-3 space-y-1">
                  {pre?.last_date && (
                    <div className={pre.progression === "subir" ? "og-acc" : "og-l2"}>
                      {pre.progression === "subir" ? "↑ " : ""}
                      {pre.reason.replace(/(\d)\.(\d)/g, "$1,$2")}
                    </div>
                  )}
                  {ex.hint && !pre?.last_date && <div className="og-l2">{ex.hint}</div>}
                </div>
              )}

              {/* Séries */}
              <div className="mt-3">
                <div className="og-set-grid og-set-head px-0.5 mb-1">
                  <span className="text-center">Série</span>
                  <span>Anterior</span>
                  <span className="text-center">{cardio ? "—" : "kg"}</span>
                  <span className="text-center">{cardio ? "min" : "reps"}</span>
                  <span />
                </div>
                {ex.sets.map((s, i) => {
                  const workingIndex = ex.sets.slice(0, i + 1).filter((x) => !x.warmup && !x.dropOf).length;
                  // "Anterior" compara série de trabalho com série de trabalho (o histórico não guarda aquecimento nem drops)
                  const prev = s.warmup || s.dropOf ? undefined : pre?.last_sets?.[workingIndex - 1];
                  return (
                    <div key={s.id} className={`og-set-grid og-set-row px-0.5 ${s.done ? "done" : ""}`}>
                      {s.dropOf ? (
                        <button
                          type="button"
                          className="og-set-num drop"
                          title="Redução do drop set (toque para remover)"
                          aria-label="Remover redução do drop set"
                          onClick={() => removeSet(ex, s.id)}
                        >
                          <ArrowDownRight className="w-3.5 h-3.5" />D
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={`og-set-num ${s.warmup ? "warm" : ""}`}
                          title="Tocar alterna aquecimento; segurar remove"
                          onClick={() => setField(ex, s.id, { warmup: !s.warmup })}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            if (ex.sets.filter((x) => !x.dropOf).length > 1) removeSet(ex, s.id);
                          }}
                        >
                          {s.warmup ? "A" : workingIndex}
                        </button>
                      )}
                      {s.dropOf ? (
                        <span className="og-cap og-l3">drop set</span>
                      ) : (
                        <button
                          type="button"
                          className="og-foot og-l3 text-left truncate og-num"
                          disabled={!prev || s.done}
                          onClick={() => prev && setField(ex, s.id, { weight: prev.weight_kg, reps: prev.reps })}
                          title={prev ? "Usar o que fez da última vez" : undefined}
                        >
                          {prev ? (cardio ? `${prev.reps} min` : `${prev.weight_kg.toLocaleString("pt-BR")}×${prev.reps}`) : "—"}
                        </button>
                      )}
                      {cardio ? (
                        <span className="text-center og-l3">—</span>
                      ) : (
                        <input
                          className="og-set-input"
                          type="number"
                          inputMode="decimal"
                          step="0.5"
                          min={0}
                          aria-label={`Carga da série ${i + 1}`}
                          value={s.weight}
                          onChange={(e) => setField(ex, s.id, { weight: e.target.value === "" ? "" : Number(e.target.value) })}
                        />
                      )}
                      <input
                        className="og-set-input"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        aria-label={`Repetições da série ${i + 1}`}
                        value={s.reps}
                        onChange={(e) => setField(ex, s.id, { reps: e.target.value === "" ? "" : Number(e.target.value) })}
                      />
                      <div className="flex justify-center relative">
                        <button
                          type="button"
                          className={`og-check ${s.done ? "on" : ""}`}
                          aria-label={s.done ? "Desmarcar série" : "Marcar série como feita"}
                          onClick={() => toggleDone(ex, s)}
                        >
                          <Check className="w-4 h-4" strokeWidth={3} />
                        </button>
                        {s.done && s.pr && (
                          <span
                            className="og-pop absolute -top-2 -right-1 rounded-full flex items-center justify-center"
                            style={{ width: 18, height: 18, background: "var(--orange)", color: "#000" }}
                            title={s.pr === "carga" ? "Recorde de carga" : "Recorde de 1RM estimado"}
                          >
                            <Trophy className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div className="flex items-center justify-between mt-2">
                  <div className="flex items-center">
                    <button className="og-btn plain sm" onClick={() => addSet(ex)}>
                      <Plus className="w-4 h-4" /> Série
                    </button>
                    {!cardio && (
                      <button className="og-btn plain sm" onClick={() => addDrop(ex)} title="Reduz ~20% da carga e continua sem descanso">
                        <ArrowDownRight className="w-4 h-4" /> Drop
                      </button>
                    )}
                  </div>
                  {pre?.pr_kg ? (
                    <span className="og-cap og-l2">
                      PR {fmtKg(pre.pr_kg)} · 1RM {fmtKg(pre.best_1rm_kg)}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}

        <button className="og-btn tint full" onClick={() => setShowAdd(true)}>
          <Plus className="w-4 h-4" /> Adicionar exercício
        </button>

        <textarea
          className="og-textarea"
          rows={2}
          placeholder="Como foi o treino? (opcional)"
          value={workout.notes}
          onChange={(e) => live.update((w) => ({ ...w, notes: e.target.value }))}
        />

        <div className="grid grid-cols-2 gap-2">
          <button
            className="og-btn danger"
            onClick={() => {
              if (window.confirm("Descartar este treino? O que foi anotado será perdido.")) {
                live.discard();
                onExit();
              }
            }}
          >
            Descartar
          </button>
          <button className="og-btn" onClick={() => setShowFinish(true)}>
            Finalizar treino
          </button>
        </div>
        <p className="og-cap og-l3 text-center pt-1">
          Toque no número da série para marcar aquecimento (A); segure ou use o botão direito para remover. “Drop” acrescenta uma
          redução de carga na última série feita. No menu ⋯ você junta exercícios em superset: o descanso só começa depois do último.
        </p>
      </div>

      {agentFor && (
        <AgentEditSheet
          title={workout.title}
          items={agentFor.map((ex) => ({
            exercise_id: ex.exercise_id,
            exercise_name: ex.exercise_name,
            muscle_group: ex.muscle_group,
            equipment: ex.equipment,
            sets: Math.max(1, ex.sets.filter((s) => !s.dropOf).length),
            reps: ex.target_reps || "10",
            target_weight_kg: Number(ex.sets.find((s) => !s.warmup)?.weight) || 0,
            rest_seconds: ex.rest_seconds,
            rir: "",
            notes: ex.notes || null,
            superset_group: ex.superset || null,
          }))}
          locked={agentFor.flatMap((ex, i) => (ex.sets.some((s) => s.done) ? [i] : []))}
          applyLabel="Aplicar no treino"
          onApply={(res) => live.applyEdit(res.exercises, agentFor.map((ex) => ex.key))}
          onClose={() => setAgentFor(null)}
        />
      )}

      {showAdd && (
        <AddExerciseSheet
          exercises={exercises}
          onClose={() => setShowAdd(false)}
          onPick={async (picked) => {
            setShowAdd(false);
            await live.addExercises(
              picked.map((ex) => ({
                exercise_id: ex.id,
                exercise_name: ex.name,
                muscle_group: ex.muscle_group,
                equipment: ex.equipment,
                sets: ex.muscle_group === "Cardio" ? 1 : 3,
                reps: ex.muscle_group === "Cardio" ? "15 min" : "8-12",
                weight_kg: ex.last_weight_kg || 0,
              }))
            );
          }}
        />
      )}

      {showFinish && (
        <FinishSheet
          live={live}
          totals={totals}
          elapsed={elapsed}
          onClose={() => setShowFinish(false)}
          onSaved={async () => {
            await onFinished();
          }}
          onDone={() => {
            live.discard();
            setShowFinish(false);
            onExit();
          }}
        />
      )}
    </div>
  );
};

/** Escolha de exercícios da biblioteca (vários de uma vez). */
export const AddExerciseSheet: React.FC<{
  exercises: WorkoutExercise[];
  onClose: () => void;
  onPick: (list: WorkoutExercise[]) => void;
  title?: string;
}> = ({ exercises, onClose, onPick, title = "Adicionar exercícios" }) => {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<string | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const groups = useMemo(() => Array.from(new Set(exercises.map((e) => e.muscle_group))), [exercises]);
  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    return exercises
      .filter((e) => (!group || e.muscle_group === group) && (!term || `${e.name} ${e.muscle_group} ${e.equipment}`.toLowerCase().includes(term)))
      .sort((a, b) => b.times_trained - a.times_trained || a.name.localeCompare(b.name))
      .slice(0, 80);
  }, [exercises, q, group]);

  return (
    <Sheet
      title={title}
      onClose={onClose}
      footer={
        <button
          className="og-btn full"
          disabled={picked.length === 0}
          onClick={() => onPick(exercises.filter((e) => picked.includes(e.id)))}
        >
          Adicionar {picked.length || ""}
        </button>
      }
    >
      <div className="relative">
        <Search className="w-4 h-4 og-l3 absolute left-3 top-1/2 -translate-y-1/2" />
        <input className="og-input" style={{ paddingLeft: 34 }} placeholder="Buscar exercício" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      </div>
      <div className="og-scroll-x mt-3 pb-1">
        <button className={`og-chip ${!group ? "on" : ""}`} onClick={() => setGroup(null)}>
          Todos
        </button>
        {groups.map((g) => (
          <button key={g} className={`og-chip ${group === g ? "on" : ""}`} onClick={() => setGroup(g)}>
            {g}
          </button>
        ))}
      </div>
      <div className="og-list mt-3">
        {list.map((ex) => {
          const on = picked.includes(ex.id);
          return (
            <button
              key={ex.id}
              type="button"
              className="og-row has-thumb"
              onClick={() => setPicked((p) => (on ? p.filter((id) => id !== ex.id) : [...p, ex.id]))}
            >
              <MuscleThumb exercise={ex} />
              <div className="min-w-0 flex-1">
                <div className="og-subhead truncate">{ex.name}</div>
                <div className="og-cap og-l2 flex items-center gap-1.5">
                  <MuscleDot group={ex.muscle_group} size={7} /> {ex.muscle_group} · {ex.equipment}
                  {ex.personal_record_kg > 0 && <span>· PR {ex.personal_record_kg} kg</span>}
                </div>
              </div>
              <span className={`og-check ${on ? "on" : ""}`} style={{ width: 26, height: 26 }}>
                {on && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
              </span>
            </button>
          );
        })}
        {list.length === 0 && <div className="og-row og-l2 og-foot">Nada encontrado.</div>}
      </div>
    </Sheet>
  );
};

const FinishSheet: React.FC<{
  live: LiveWorkoutApi;
  totals: { done: number; all: number; volume: number };
  elapsed: number;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDone: () => void;
}> = ({ live, totals, elapsed, onClose, onSaved, onDone }) => {
  const w = live.workout!;
  const [rpe, setRpe] = useState(8);
  const [date, setDate] = useState(w.session_date || localIso());
  const [minutes, setMinutes] = useState(Math.max(1, Math.round(elapsed / 60)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ prs: NewPersonalRecord[] } | null>(null);
  const items = toSessionExercises(w);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await api.createWorkoutSession({
        session_date: date,
        title: w.title.trim() || "Treino",
        plan_id: w.plan_id,
        duration_minutes: Math.min(600, Math.max(1, minutes)),
        perceived_effort: rpe,
        exercises_performed: items,
        notes: w.notes.trim() || undefined,
      });
      setResult({ prs: res.new_prs || [] });
      await onSaved();
    } catch (err: any) {
      setError(err.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  if (result) {
    return (
      <Sheet onClose={onDone}>
        <div className="text-center pt-2">
          <div
            className="og-pop mx-auto rounded-full flex items-center justify-center"
            style={{ width: 64, height: 64, background: "var(--acc)", color: "var(--on-acc)" }}
          >
            <Check className="w-8 h-8" strokeWidth={3} />
          </div>
          <h3 className="og-title2 mt-3">Treino salvo</h3>
          <p className="og-foot og-l2 mt-1">
            {items.length} exercícios · {totals.done} séries · {fmtNum(totals.volume)} kg · {minutes} min
          </p>
        </div>
        {result.prs.length > 0 && (
          <>
            <h4 className="og-sec" style={{ marginLeft: 4 }}>
              Recordes batidos
            </h4>
            <div className="og-list" style={{ background: "var(--surface)" }}>
              {result.prs.map((pr) => (
                <div key={pr.exercise_name + pr.kind} className="og-row">
                  <Trophy className="w-5 h-5 og-orange shrink-0" />
                  <div className="min-w-0">
                    <div className="og-subhead og-semibold truncate">{pr.exercise_name}</div>
                    <div className="og-cap og-l2">{pr.label}</div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
        <button className="og-btn full mt-5" onClick={onDone}>
          Concluir
        </button>
      </Sheet>
    );
  }

  return (
    <Sheet title="Finalizar treino" onClose={onClose}>
      {items.length === 0 ? (
        <div className="og-card og-foot og-l2" style={{ background: "var(--surface)" }}>
          Nenhuma série foi marcada como feita. Toque no ✓ de cada série concluída antes de finalizar.
        </div>
      ) : (
        <>
          <div className="og-card grid grid-cols-3 gap-3 text-center" style={{ background: "var(--surface)" }}>
            <div>
              <div className="og-title3 og-num">{totals.done}</div>
              <div className="og-cap og-l2">séries</div>
            </div>
            <div>
              <div className="og-title3 og-num">{fmtNum(totals.volume)}</div>
              <div className="og-cap og-l2">kg de volume</div>
            </div>
            <div>
              <div className="og-title3 og-num">{items.length}</div>
              <div className="og-cap og-l2">exercícios</div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 mt-4">
            <label>
              <span className="og-label">Data</span>
              <input type="date" className="og-input" value={date} max={localIso()} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label>
              <span className="og-label">Duração (min)</span>
              <input
                type="number"
                className="og-input"
                min={1}
                max={600}
                value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value) || 1)}
              />
            </label>
          </div>
          <div className="mt-4">
            <div className="og-label">Esforço percebido (RPE): {rpe}/10</div>
            <div className="og-seg">
              {[5, 6, 7, 8, 9, 10].map((v) => (
                <button key={v} className={rpe === v ? "on" : ""} onClick={() => setRpe(v)}>
                  {v}
                </button>
              ))}
            </div>
          </div>
          {totals.done < totals.all && (
            <p className="og-cap og-l2 mt-3">
              {totals.all - totals.done} séries não marcadas ficam de fora do registro.
            </p>
          )}
          {error && <p className="og-foot og-red mt-3">{error}</p>}
          <button className="og-btn full mt-5 glow" disabled={saving} onClick={save}>
            {saving ? "Salvando..." : "Salvar no diário"}
          </button>
        </>
      )}
    </Sheet>
  );
};

/** Barra flutuante: descanso em contagem regressiva e atalho para o treino em andamento. */
export const LiveDock: React.FC<{ live: LiveWorkoutApi; onOpen: () => void; showResume: boolean }> = ({ live, onOpen, showResume }) => {
  const { rest, workout, now } = live;
  if (rest) {
    const left = Math.max(0, (rest.endsAt - now) / 1000);
    return (
      <div className="og-float og-glass" style={{ padding: "10px 12px" }} role="timer" aria-live="polite">
        <div className="flex items-center gap-3">
          <Timer className="w-5 h-5 og-acc shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="og-title3 og-num">{fmtClock(left)}</span>
              <span className="og-cap og-l2 truncate">descanso · {rest.exercise}</span>
            </div>
            <div className="og-progress mt-1.5">
              <span style={{ width: `${(left / rest.total) * 100}%` }} />
            </div>
          </div>
          <button className="og-btn gray sm" onClick={() => live.adjustRest(-15)} aria-label="Menos 15 segundos">
            −15
          </button>
          <button className="og-btn gray sm" onClick={() => live.adjustRest(15)} aria-label="Mais 15 segundos">
            +15
          </button>
          <button className="og-icon-btn" onClick={() => live.setRest(null)} aria-label="Pular descanso">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }
  if (workout && showResume) {
    return (
      <button type="button" className="og-float og-glass text-left" style={{ padding: "10px 14px" }} onClick={onOpen}>
        <div className="flex items-center gap-3">
          <span className="relative flex w-2.5 h-2.5">
            <span className="absolute inset-0 rounded-full animate-ping" style={{ background: "var(--acc)", opacity: 0.6 }} />
            <span className="relative w-2.5 h-2.5 rounded-full" style={{ background: "var(--acc)" }} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="og-subhead og-semibold truncate">{workout.title}</div>
            <div className="og-cap og-l2 og-num">Em andamento · {fmtClock((now - workout.started_at) / 1000)}</div>
          </div>
          <span className="og-btn sm">Voltar</span>
        </div>
      </button>
    );
  }
  return null;
};
