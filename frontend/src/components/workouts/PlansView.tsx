import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Link2, Play, Plus, Settings2, Sparkles, Trash2, Unlink, X, Folder } from "lucide-react";
import { api } from "../../api";
import type { AgentProfile, WorkoutExercise, WorkoutPlan, WorkoutPlanExerciseItem, WorkoutsSummary } from "../../types";
import { Markdown } from "../Markdown";
import { AgentEditSheet } from "./AgentEditSheet";
import { MuscleThumb } from "./BodyMap";
import { AddExerciseSheet } from "./LiveWorkout";
import { Empty, MuscleDot, SectionHeader, Sheet, WEEK_DAYS } from "./shared";

interface Props {
  summary: WorkoutsSummary | null;
  exercises: WorkoutExercise[];
  agents: AgentProfile[];
  preferredAgentId?: number | null;
  onRefresh: () => Promise<void>;
  onOpenAgentsTab: () => void;
  onStartPlan: (plan: WorkoutPlan) => void;
  onOpenDetail: (exerciseId: number) => void;
  onRoutineChanged: () => void;
}

export const PlansView: React.FC<Props> = ({
  summary,
  exercises,
  agents,
  preferredAgentId,
  onRefresh,
  onOpenAgentsTab,
  onStartPlan,
  onOpenDetail,
  onRoutineChanged,
}) => {
  // ---------- Rotina semanal ----------
  const [routine, setRoutine] = useState<WorkoutPlan[]>([]);
  const [routineDays, setRoutineDays] = useState<string[]>(["mon", "tue", "wed", "thu", "fri"]);
  const [routineMinutes, setRoutineMinutes] = useState(60);
  const [routineCardio, setRoutineCardio] = useState(true);
  const [routineCardioMinutes, setRoutineCardioMinutes] = useState(15);
  const [savingRoutine, setSavingRoutine] = useState(false);
  const [showRoutineForm, setShowRoutineForm] = useState(false);

  useEffect(() => {
    api.getWeeklyRoutine().then(setRoutine).catch((err) => console.error("Erro ao carregar rotina:", err));
  }, []);

  const generateRoutine = async () => {
    if (routineDays.length === 0) {
      window.alert("Escolha pelo menos um dia da semana.");
      return;
    }
    if (routine.length > 0 && !window.confirm("Gerar uma nova rotina substitui a rotina semanal atual. Continuar?")) return;
    setSavingRoutine(true);
    try {
      setRoutine(
        await api.createWeeklyRoutine({
          days: routineDays,
          minutes: routineMinutes,
          include_cardio: routineCardio,
          cardio_minutes: routineCardioMinutes,
        })
      );
      setShowRoutineForm(false);
      await onRefresh();
      onRoutineChanged();
    } catch (err: any) {
      window.alert(`Erro ao gerar rotina: ${err.message || err}`);
    } finally {
      setSavingRoutine(false);
    }
  };

  // ---------- Agente criador de treinos (mesma lógica de antes) ----------
  const workoutAgents = useMemo(() => agents.filter((a) => a.enabled), [agents]);
  const defaultCoach = useMemo(
    () => workoutAgents.find((a) => a.category === "treino") || workoutAgents[0] || null,
    [workoutAgents]
  );
  const [aiAgentId, setAiAgentId] = useState<number | null>(preferredAgentId ?? defaultCoach?.id ?? null);
  useEffect(() => {
    if (preferredAgentId) setAiAgentId(preferredAgentId);
    else setAiAgentId((current) => current ?? defaultCoach?.id ?? null);
  }, [preferredAgentId, defaultCoach]);
  const [aiGoal, setAiGoal] = useState("Hipertrofia");
  const [aiSplit, setAiSplit] = useState("ABC");
  const [aiDays, setAiDays] = useState(4);
  const [aiLevel, setAiLevel] = useState("Intermediário");
  const [aiEquipment, setAiEquipment] = useState("Academia Completa");
  const [aiFocusMuscles, setAiFocusMuscles] = useState("");
  const [aiCustomInstructions, setAiCustomInstructions] = useState("");
  const [generatingAI, setGeneratingAI] = useState(false);
  const [aiCoachReply, setAiCoachReply] = useState<string | null>(null);
  const [showAI, setShowAI] = useState(!!preferredAgentId);

  useEffect(() => {
    if (preferredAgentId) setShowAI(true);
  }, [preferredAgentId]);

  const handleGenerateAIWorkout = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneratingAI(true);
    setAiCoachReply(null);
    try {
      const res = await api.generateAIWorkoutPlan({
        goal: aiGoal,
        split_type: aiSplit,
        days_per_week: Number(aiDays) || 4,
        experience_level: aiLevel,
        available_equipment: aiEquipment,
        focus_muscles: aiFocusMuscles.trim() || undefined,
        custom_instructions: aiCustomInstructions.trim() || undefined,
        agent_id: aiAgentId,
      });
      setAiCoachReply(res.coach_reply);
      await onRefresh();
    } catch (err: any) {
      window.alert(`Erro ao gerar treino com IA: ${err.message || err}`);
    } finally {
      setGeneratingAI(false);
    }
  };

  // ---------- Ficha manual ----------
  const [showManual, setShowManual] = useState(false);
  const [openPlan, setOpenPlan] = useState<number | null>(null);
  const [agentPlan, setAgentPlan] = useState<WorkoutPlan | null>(null);
  const [folderFor, setFolderFor] = useState<WorkoutPlan | null>(null);
  const [closedFolders, setClosedFolders] = useState<string[]>([]);

  const plans = summary?.plans || [];
  const routineIds = new Set(routine.map((p) => p.id));
  const otherPlans = plans.filter((p) => !routineIds.has(p.id));
  const folders = Array.from(new Set(plans.map((p) => (p.folder || "").trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  // Fichas agrupadas por pasta; as sem pasta vêm primeiro
  const grouped: Array<[string, WorkoutPlan[]]> = [
    ["", otherPlans.filter((p) => !p.folder)] as [string, WorkoutPlan[]],
    ...folders.map((f): [string, WorkoutPlan[]] => [f, otherPlans.filter((p) => p.folder === f)]),
  ].filter(([, list]) => list.length > 0);
  const todayCode = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date().getDay()];
  const todayLabel = WEEK_DAYS.find(([c]) => c === todayCode)?.[1] || "";

  const imagesFor = (pe: WorkoutPlanExerciseItem) =>
    exercises.find((x) => x.id === pe.exercise_id || x.name.toLowerCase() === pe.exercise_name.toLowerCase());

  const PlanCard: React.FC<{ plan: WorkoutPlan; compact?: boolean }> = ({ plan, compact }) => {
    const open = openPlan === plan.id;
    const isToday = !!plan.scheduled_days && plan.scheduled_days.toLowerCase().includes(todayLabel.toLowerCase());
    return (
      <div className="og-card" style={{ padding: 14 }}>
        <div className="flex items-start gap-3">
          <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpenPlan(open ? null : plan.id)}>
            <div className="flex items-center gap-1.5 flex-wrap">
              {plan.scheduled_days && <span className={`og-badge ${isToday ? "acc" : ""}`}>{isToday ? `Hoje · ${plan.scheduled_days}` : plan.scheduled_days}</span>}
              {!compact && <span className="og-badge">{plan.split_label}</span>}
              {!compact && <span className="og-badge">{plan.goal}</span>}
            </div>
            <div className="og-callout og-semibold mt-1.5 leading-snug">{compact ? plan.title.split(" — ").slice(1).join(" — ") || plan.title : plan.title}</div>
            <div className="og-cap og-l2 mt-0.5 flex items-center gap-1">
              {plan.exercises.length} exercícios · ~{plan.estimated_duration_min} min
              {!compact && plan.created_by_agent && <span className="truncate">· {plan.created_by_agent}</span>}
              {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </div>
          </button>
          <button className="og-btn sm" onClick={() => onStartPlan(plan)} aria-label={`Ver e começar ${plan.title}`}>
            <Play className="w-3.5 h-3.5" /> Começar
          </button>
        </div>
        {open && (
          <>
            <div className="og-list mt-3" style={{ background: "var(--surface-2)" }}>
              {plan.exercises.map((pe, i) => {
                const lib = imagesFor(pe);
                return (
                  <div key={i} className="og-row has-thumb" style={{ padding: "8px 12px" }}>
                    <MuscleThumb
                      exercise={lib || { name: pe.exercise_name, muscle_group: pe.muscle_group }}
                      className="w-10 h-10 rounded-[8px]"
                      onClick={lib ? () => onOpenDetail(lib.id) : undefined}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="og-subhead truncate">{pe.exercise_name}</div>
                      <div className="og-cap og-l2 flex items-center gap-1.5">
                        <MuscleDot group={pe.muscle_group} size={7} />
                        {pe.muscle_group === "Cardio" ? pe.reps : `${pe.sets}×${pe.reps} · ${pe.rest_seconds}s · ${pe.rir || "1-2 RIR"}`}
                      </div>
                    </div>
                    {pe.superset_group && (
                      <span className="og-badge acc shrink-0">
                        <Link2 className="w-3 h-3" /> {pe.superset_group}
                      </span>
                    )}
                    {lib && lib.personal_record_kg > 0 && <span className="og-cap og-l2 shrink-0">PR {lib.personal_record_kg} kg</span>}
                  </div>
                );
              })}
            </div>
            {plan.notes && <p className="og-foot og-l2 mt-2">{plan.notes}</p>}
            <div className="flex flex-wrap justify-between gap-2 mt-3">
              <button className="og-btn tint sm" onClick={() => setAgentPlan(plan)} disabled={plan.exercises.length === 0}>
                <Sparkles className="w-3.5 h-3.5" /> Editar com o agente
              </button>
              {!compact && (
                <button className="og-btn plain sm" onClick={() => setFolderFor(plan)}>
                  <Folder className="w-3.5 h-3.5" /> {plan.folder ? "Mudar pasta" : "Pôr em pasta"}
                </button>
              )}
              <button
                className="og-btn plain sm og-red"
                style={{ color: "var(--red)" }}
                onClick={async () => {
                  if (!window.confirm(`Excluir a ficha "${plan.title}"?`)) return;
                  await api.deleteWorkoutPlan(plan.id);
                  setRoutine((r) => r.filter((p) => p.id !== plan.id));
                  await onRefresh();
                }}
              >
                <Trash2 className="w-3.5 h-3.5" /> Excluir ficha
              </button>
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="pb-28">
      {agentPlan && (
        <AgentEditSheet
          title={agentPlan.title}
          items={agentPlan.exercises}
          applyLabel="Salvar na ficha"
          onApply={async (res) => {
            const saved = await api.updateWorkoutPlan(agentPlan.id, {
              title: res.title,
              target_muscles: res.target_muscles.slice(0, 160),
              estimated_duration_min: res.minutes,
              exercises: res.exercises.map(({ ref: _ref, ...it }) => it),
            });
            setRoutine((r) => r.map((p) => (p.id === saved.id ? saved : p)));
            await onRefresh();
            onRoutineChanged();
          }}
          onClose={() => setAgentPlan(null)}
        />
      )}
      {/* ROTINA SEMANAL */}
      <SectionHeader
        title="Rotina da semana"
        action={
          <button className="og-btn plain sm" onClick={() => setShowRoutineForm(!showRoutineForm)}>
            <Settings2 className="w-3.5 h-3.5" /> {routine.length ? "Refazer" : "Montar"}
          </button>
        }
      />
      <div className="px-4 space-y-2">
        {(showRoutineForm || routine.length === 0) && (
          <div className="og-card space-y-4">
            <div>
              <div className="og-label">Dias de treino</div>
              <div className="grid grid-cols-7 gap-1.5">
                {WEEK_DAYS.map(([code, label]) => {
                  const on = routineDays.includes(code);
                  return (
                    <button
                      key={code}
                      type="button"
                      className={`og-chip justify-center ${on ? "on" : ""}`}
                      style={{ padding: "8px 0" }}
                      onClick={() => setRoutineDays((prev) => (on ? prev.filter((d) => d !== code) : [...prev, code]))}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <div className="og-label">Tempo por treino</div>
              <div className="og-seg">
                {[30, 45, 60, 75, 90].map((m) => (
                  <button key={m} className={routineMinutes === m ? "on" : ""} onClick={() => setRoutineMinutes(m)}>
                    {m} min
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 og-subhead shrink-0">
                <input type="checkbox" checked={routineCardio} onChange={(e) => setRoutineCardio(e.target.checked)} className="w-5 h-5 accent-[var(--acc)]" />
                Cardio
              </label>
              {routineCardio && (
                <div className="og-seg flex-1" style={{ maxWidth: 260 }}>
                  {[10, 15, 20, 30].map((m) => (
                    <button key={m} className={routineCardioMinutes === m ? "on" : ""} onClick={() => setRoutineCardioMinutes(m)}>
                      {m}′
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button className="og-btn full" disabled={savingRoutine} onClick={generateRoutine}>
              <Sparkles className="w-4 h-4" /> {savingRoutine ? "Gerando..." : routine.length ? "Gerar nova rotina" : "Gerar rotina"}
            </button>
            <p className="og-cap og-l2">O app monta uma ficha por dia, e a sugestão do Início passa a seguir essa rotina.</p>
          </div>
        )}
        {routine.map((plan) => (
          <PlanCard key={plan.id} plan={plan} compact />
        ))}
      </div>

      {/* AGENTE CRIADOR DE TREINOS */}
      <SectionHeader title="Criar com agente" />
      <div className="px-4">
        <div className="og-card">
          <button type="button" className="flex items-center gap-3 w-full text-left" onClick={() => setShowAI(!showAI)}>
            <span
              className="flex items-center justify-center shrink-0"
              style={{ width: 40, height: 40, borderRadius: 11, background: "var(--acc-soft)", color: "var(--acc-ink)" }}
            >
              <Sparkles className="w-5 h-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="og-callout og-semibold">Agente criador de treinos</div>
              <div className="og-cap og-l2">Monta fichas completas com séries, reps, descanso e RIR.</div>
            </div>
            {showAI ? <ChevronUp className="w-4 h-4 og-l3" /> : <ChevronDown className="w-4 h-4 og-l3" />}
          </button>

          {showAI && (
            <form onSubmit={handleGenerateAIWorkout} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label>
                  <span className="og-label">Agente especialista</span>
                  <select className="og-select" value={aiAgentId || ""} onChange={(e) => setAiAgentId(e.target.value ? Number(e.target.value) : null)}>
                    {workoutAgents.map((ag) => (
                      <option key={ag.id} value={ag.id}>
                        {ag.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="og-label">Divisão (split)</span>
                  <select className="og-select" value={aiSplit} onChange={(e) => setAiSplit(e.target.value)}>
                    <option value="ABC">ABC (Push / Pull / Legs)</option>
                    <option value="ABCD">ABCD (4 divisões)</option>
                    <option value="Upper/Lower">Upper / Lower</option>
                    <option value="Full Body">Full Body</option>
                  </select>
                </label>
                <label>
                  <span className="og-label">Objetivo</span>
                  <select className="og-select" value={aiGoal} onChange={(e) => setAiGoal(e.target.value)}>
                    <option value="Hipertrofia">Hipertrofia</option>
                    <option value="Força">Força</option>
                    <option value="Definição">Definição</option>
                    <option value="Condicionamento">Condicionamento</option>
                  </select>
                </label>
                <label>
                  <span className="og-label">Nível</span>
                  <select className="og-select" value={aiLevel} onChange={(e) => setAiLevel(e.target.value)}>
                    <option value="Iniciante">Iniciante</option>
                    <option value="Intermediário">Intermediário</option>
                    <option value="Avançado">Avançado</option>
                  </select>
                </label>
                <label>
                  <span className="og-label">Equipamento</span>
                  <select className="og-select" value={aiEquipment} onChange={(e) => setAiEquipment(e.target.value)}>
                    <option value="Academia Completa">Academia completa</option>
                    <option value="Halteres e Barra">Só halteres e barra</option>
                    <option value="Peso Corporal / Casa">Peso corporal / casa</option>
                  </select>
                </label>
                <div>
                  <span className="og-label">Dias por semana</span>
                  <div className="og-seg">
                    {[2, 3, 4, 5, 6].map((d) => (
                      <button type="button" key={d} className={aiDays === d ? "on" : ""} onClick={() => setAiDays(d)}>
                        {d}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <label className="block">
                <span className="og-label">Foco muscular (opcional)</span>
                <input className="og-input" value={aiFocusMuscles} onChange={(e) => setAiFocusMuscles(e.target.value)} placeholder="Ex: peitoral superior, dorsal e ombro lateral" />
              </label>
              <label className="block">
                <span className="og-label">Instruções ou restrições</span>
                <input
                  className="og-input"
                  value={aiCustomInstructions}
                  onChange={(e) => setAiCustomInstructions(e.target.value)}
                  placeholder="Ex: treino de 50 min, evitar impacto no joelho"
                />
              </label>
              <div className="flex gap-2">
                <button type="button" className="og-btn gray" onClick={onOpenAgentsTab}>
                  Agentes
                </button>
                <button type="submit" className="og-btn flex-1 glow" disabled={generatingAI}>
                  <Sparkles className="w-4 h-4" /> {generatingAI ? "Criando fichas..." : "Criar meu treino"}
                </button>
              </div>
              {aiCoachReply && (
                <div className="og-md rounded-[12px] p-3 og-foot" style={{ background: "var(--acc-soft)" }}>
                  <div className="og-semibold og-acc mb-1">Prescrição do agente</div>
                  <Markdown text={aiCoachReply} />
                </div>
              )}
            </form>
          )}
        </div>
      </div>

      {/* FICHAS */}
      <SectionHeader
        title={`Fichas (${otherPlans.length})`}
        action={
          <button className="og-btn plain sm" onClick={() => setShowManual(true)}>
            <Plus className="w-3.5 h-3.5" /> Nova ficha
          </button>
        }
      />
      <div className="px-4 space-y-2">
        {otherPlans.length === 0 ? (
          <Empty title="Nenhuma ficha extra" text="Crie uma ficha manualmente ou peça ao agente para montar suas fichas." />
        ) : (
          grouped.map(([folder, list]) =>
            folder ? (
              <div key={folder} className="space-y-2 pt-1">
                <button
                  type="button"
                  className="flex items-center gap-2 w-full text-left og-subhead og-semibold px-1 pt-1"
                  aria-expanded={!closedFolders.includes(folder)}
                  onClick={() =>
                    setClosedFolders((c) => (c.includes(folder) ? c.filter((x) => x !== folder) : [...c, folder]))
                  }
                >
                  <Folder className="w-4 h-4 og-acc" />
                  <span className="flex-1 truncate">{folder}</span>
                  <span className="og-cap og-l2">{list.length}</span>
                  {closedFolders.includes(folder) ? <ChevronDown className="w-4 h-4 og-l3" /> : <ChevronUp className="w-4 h-4 og-l3" />}
                </button>
                {!closedFolders.includes(folder) && list.map((plan) => <PlanCard key={plan.id} plan={plan} />)}
              </div>
            ) : (
              list.map((plan) => <PlanCard key={plan.id} plan={plan} />)
            )
          )
        )}
      </div>

      {folderFor && (
        <FolderSheet
          plan={folderFor}
          folders={folders}
          onClose={() => setFolderFor(null)}
          onSaved={async () => {
            setFolderFor(null);
            await onRefresh();
          }}
        />
      )}

      {showManual && (
        <ManualPlanSheet
          exercises={exercises}
          folders={folders}
          onClose={() => setShowManual(false)}
          onSaved={async () => {
            setShowManual(false);
            await onRefresh();
          }}
        />
      )}
    </div>
  );
};

/** Escolhe a pasta de uma ficha (uma existente, uma nova ou nenhuma). */
const FolderSheet: React.FC<{ plan: WorkoutPlan; folders: string[]; onClose: () => void; onSaved: () => Promise<void> }> = ({
  plan,
  folders,
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState(plan.folder || "");
  const [saving, setSaving] = useState(false);
  const save = async (folder: string) => {
    setSaving(true);
    try {
      await api.updateWorkoutPlan(plan.id, { folder: folder.trim() || null });
      await onSaved();
    } catch (err: any) {
      window.alert(`Erro ao mover a ficha: ${err.message || err}`);
      setSaving(false);
    }
  };
  return (
    <Sheet
      title="Pasta da ficha"
      onClose={onClose}
      footer={
        <button className="og-btn full" disabled={saving || !name.trim()} onClick={() => save(name)}>
          {saving ? "Salvando..." : "Salvar"}
        </button>
      }
    >
      <p className="og-foot og-l2 mb-3 truncate">{plan.title}</p>
      {(folders.length > 0 || plan.folder) && (
        <div className="flex flex-wrap gap-2 mb-3">
          {folders.map((f) => (
            <button key={f} className={`og-chip ${name === f ? "on" : ""}`} onClick={() => setName(f)}>
              <Folder className="w-3.5 h-3.5" /> {f}
            </button>
          ))}
          {plan.folder && (
            <button className="og-chip" disabled={saving} onClick={() => save("")}>
              Tirar da pasta
            </button>
          )}
        </div>
      )}
      <input
        className="og-input"
        placeholder="Ou digite uma pasta nova (ex: Hipertrofia, Em casa)"
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
      />
    </Sheet>
  );
};

const ManualPlanSheet: React.FC<{
  exercises: WorkoutExercise[];
  folders: string[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}> = ({ exercises, folders, onClose, onSaved }) => {
  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState("");
  const [split, setSplit] = useState("ABC");
  const [days, setDays] = useState<string[]>([]);
  const [items, setItems] = useState<WorkoutPlanExerciseItem[]>([]);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!title.trim() || items.length === 0) return;
    setSaving(true);
    try {
      const muscles = Array.from(new Set(items.map((i) => i.muscle_group))).join(", ");
      await api.createWorkoutPlan({
        title: title.trim(),
        split_label: split,
        target_muscles: muscles || "Geral",
        goal: "Hipertrofia",
        scheduled_days: days.length ? WEEK_DAYS.filter(([c]) => days.includes(c)).map(([, l]) => l).join(", ") : undefined,
        estimated_duration_min: Math.max(20, Math.round(items.reduce((acc, i) => acc + i.sets * (1 + i.rest_seconds / 60), 0) + 5)),
        created_by_agent: "Criado pelo Usuário",
        exercises: items,
        active: true,
        folder: folder.trim() || null,
      });
      await onSaved();
    } catch (err: any) {
      window.alert(`Erro ao salvar ficha: ${err.message || err}`);
    } finally {
      setSaving(false);
    }
  };

  const patch = (i: number, p: Partial<WorkoutPlanExerciseItem>) => setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, ...p } : it)));

  /** Liga/desliga o superset entre o exercício i e o próximo; as letras são refeitas na ordem (A, B, C...). */
  const toggleLink = (i: number) =>
    setItems((prev) => {
      const linked = prev.map((_, k) => k < prev.length - 1 && !!prev[k].superset_group && prev[k].superset_group === prev[k + 1].superset_group);
      linked[i] = !linked[i];
      let letter = 0;
      const out = prev.map((it) => ({ ...it, superset_group: null as string | null }));
      for (let k = 0; k < out.length; k++) {
        if (linked[k]) {
          const g = out[k].superset_group || String.fromCharCode(65 + letter++);
          out[k].superset_group = g;
          out[k + 1].superset_group = g;
        }
      }
      return out;
    });

  if (picking) {
    return (
      <AddExerciseSheet
        exercises={exercises}
        title="Exercícios da ficha"
        onClose={() => setPicking(false)}
        onPick={(list) => {
          setItems((prev) => [
            ...prev,
            ...list.map((ex) => ({
              exercise_id: ex.id,
              exercise_name: ex.name,
              muscle_group: ex.muscle_group,
              equipment: ex.equipment,
              sets: ex.muscle_group === "Cardio" ? 1 : 3,
              reps: ex.muscle_group === "Cardio" ? "15 min" : "8-12",
              target_weight_kg: ex.last_weight_kg || 0,
              rest_seconds: ex.muscle_group === "Cardio" ? 0 : 90,
              rir: "1-2 RIR",
            })),
          ]);
          setPicking(false);
        }}
      />
    );
  }

  return (
    <Sheet
      title="Nova ficha"
      onClose={onClose}
      footer={
        <button className="og-btn full" disabled={saving || !title.trim() || items.length === 0} onClick={save}>
          {saving ? "Salvando..." : `Salvar ficha (${items.length})`}
        </button>
      }
    >
      <div className="space-y-3">
        <input className="og-input" placeholder="Nome (ex: Treino A — Peito e Tríceps)" value={title} onChange={(e) => setTitle(e.target.value)} />
        <input
          className="og-input"
          placeholder="Pasta (opcional)"
          list="plan-folders"
          maxLength={60}
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
        />
        <datalist id="plan-folders">
          {folders.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
        <div className="og-seg">
          {["ABC", "ABCD", "Upper/Lower", "Full Body"].map((s) => (
            <button key={s} className={split === s ? "on" : ""} onClick={() => setSplit(s)}>
              {s}
            </button>
          ))}
        </div>
        <div>
          <div className="og-label">Dias (opcional)</div>
          <div className="grid grid-cols-7 gap-1.5">
            {WEEK_DAYS.map(([code, label]) => {
              const on = days.includes(code);
              return (
                <button
                  key={code}
                  className={`og-chip justify-center ${on ? "on" : ""}`}
                  style={{ padding: "7px 0" }}
                  onClick={() => setDays((d) => (on ? d.filter((x) => x !== code) : [...d, code]))}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        {items.length > 0 && (
          <div className="og-list" style={{ background: "var(--surface)" }}>
            {items.map((it, i) => (
              <React.Fragment key={i}>
              <div className="og-row" style={{ alignItems: "flex-start", boxShadow: it.superset_group ? "inset 3px 0 0 var(--acc)" : undefined }}>
                <div className="min-w-0 flex-1">
                  <div className="og-subhead truncate flex items-center gap-2">
                    <MuscleDot group={it.muscle_group} /> {it.exercise_name}
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-2">
                    <label>
                      <span className="og-label">Séries</span>
                      <input className="og-input" type="number" min={1} max={10} value={it.sets} onChange={(e) => patch(i, { sets: Number(e.target.value) || 1 })} />
                    </label>
                    <label>
                      <span className="og-label">Reps</span>
                      <input className="og-input" value={it.reps} onChange={(e) => patch(i, { reps: e.target.value })} />
                    </label>
                    <label>
                      <span className="og-label">Descanso (s)</span>
                      <input
                        className="og-input"
                        type="number"
                        min={0}
                        step={15}
                        value={it.rest_seconds}
                        onChange={(e) => patch(i, { rest_seconds: Number(e.target.value) || 0 })}
                      />
                    </label>
                  </div>
                </div>
                <button className="og-icon-btn" aria-label="Remover" onClick={() => setItems((p) => p.filter((_, idx) => idx !== i))}>
                  <X className="w-4 h-4" />
                </button>
              </div>
              {i < items.length - 1 && (
                <div className="flex justify-center" style={{ margin: "-6px 0" }}>
                  <button
                    type="button"
                    className={`og-chip ${it.superset_group && it.superset_group === items[i + 1].superset_group ? "on" : ""}`}
                    style={{ fontSize: 12, padding: "3px 10px", position: "relative", zIndex: 1 }}
                    onClick={() => toggleLink(i)}
                  >
                    {it.superset_group && it.superset_group === items[i + 1].superset_group ? (
                      <>
                        <Link2 className="w-3 h-3" /> Superset {it.superset_group}
                      </>
                    ) : (
                      <>
                        <Unlink className="w-3 h-3" /> Juntar em superset
                      </>
                    )}
                  </button>
                </div>
              )}
              </React.Fragment>
            ))}
          </div>
        )}
        <button className="og-btn tint full" onClick={() => setPicking(true)}>
          <Plus className="w-4 h-4" /> Adicionar exercícios
        </button>
      </div>
    </Sheet>
  );
};
