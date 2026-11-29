import React, { useMemo, useState } from "react";
import { Plus, Search, Trash2 } from "lucide-react";
import { api } from "../../api";
import type { WorkoutExercise } from "../../types";
import { ExerciseAnimation } from "../ExerciseAnimation";
import { EQUIPMENTS, MUSCLE_GROUPS, MuscleDot, Sheet } from "./shared";

interface Props {
  exercises: WorkoutExercise[];
  hasLiveWorkout: boolean;
  onOpenDetail: (id: number) => void;
  onUse: (ex: WorkoutExercise) => void;
  onRefresh: () => Promise<void>;
}

export const LibraryView: React.FC<Props> = ({ exercises, hasLiveWorkout, onOpenDetail, onUse, onRefresh }) => {
  const [q, setQ] = useState("");
  const [muscle, setMuscle] = useState<string | null>(null);
  const [equipment, setEquipment] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return exercises.filter(
      (ex) =>
        (!muscle || ex.muscle_group === muscle) &&
        (!equipment || ex.equipment === equipment) &&
        (!term || `${ex.name} ${ex.muscle_group} ${ex.equipment} ${ex.secondary_muscles || ""}`.toLowerCase().includes(term))
    );
  }, [exercises, q, muscle, equipment]);

  const grouped = useMemo(() => {
    const map = new Map<string, WorkoutExercise[]>();
    for (const ex of filtered) {
      if (!map.has(ex.muscle_group)) map.set(ex.muscle_group, []);
      map.get(ex.muscle_group)!.push(ex);
    }
    const order = [...MUSCLE_GROUPS, ...Array.from(map.keys()).filter((k) => !MUSCLE_GROUPS.includes(k))];
    return order.filter((k) => map.has(k)).map((k) => [k, map.get(k)!.sort((a, b) => a.name.localeCompare(b.name))] as const);
  }, [filtered]);

  return (
    <div className="pb-28">
      <div className="og-glass sticky z-10 px-4 pt-3 pb-2" style={{ top: 49 }}>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 og-l3 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              className="og-input"
              style={{ paddingLeft: 34 }}
              placeholder={`Buscar em ${exercises.length} exercícios`}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <button className="og-icon-btn" style={{ width: 42, height: 42, borderRadius: 10 }} aria-label="Novo exercício" onClick={() => setShowNew(true)}>
            <Plus className="w-5 h-5" />
          </button>
        </div>
        <div className="og-scroll-x mt-2.5">
          <button className={`og-chip ${!muscle ? "on" : ""}`} onClick={() => setMuscle(null)}>
            Todos
          </button>
          {MUSCLE_GROUPS.map((m) => (
            <button key={m} className={`og-chip ${muscle === m ? "on" : ""}`} onClick={() => setMuscle(muscle === m ? null : m)}>
              {m}
            </button>
          ))}
        </div>
        <div className="og-scroll-x mt-2">
          {EQUIPMENTS.map((e) => (
            <button
              key={e}
              className={`og-chip ${equipment === e ? "on" : ""}`}
              style={{ fontSize: 12, padding: "4px 10px" }}
              onClick={() => setEquipment(equipment === e ? null : e)}
            >
              {e}
            </button>
          ))}
        </div>
      </div>

      {grouped.length === 0 && <p className="og-foot og-l2 px-4 pt-6 text-center">Nenhum exercício encontrado.</p>}

      {grouped.map(([group, list]) => (
        <div key={group}>
          <h4 className="og-sec flex items-center gap-2">
            <MuscleDot group={group} /> {group} · {list.length}
          </h4>
          <div className="px-4">
            <div className="og-list">
              {list.map((ex) => (
                <div key={ex.id} className="og-row has-thumb" style={{ paddingTop: 9, paddingBottom: 9 }}>
                  <button type="button" className="flex items-center gap-3 min-w-0 flex-1 text-left" onClick={() => onOpenDetail(ex.id)}>
                    <ExerciseAnimation images={ex.image_urls} alt={ex.name} className="w-11 h-11 rounded-[9px] shrink-0" intervalMs={1500} />
                    <div className="min-w-0 flex-1">
                      <div className="og-subhead truncate">{ex.name}</div>
                      <div className="og-cap og-l2 truncate">
                        {ex.equipment} · {ex.mechanic}
                        {ex.personal_record_kg > 0 ? ` · PR ${ex.personal_record_kg} kg` : ""}
                        {ex.times_trained > 0 ? ` · ${ex.times_trained}×` : ""}
                      </div>
                    </div>
                  </button>
                  {ex.is_custom && (
                    <button
                      className="og-icon-btn"
                      style={{ background: "transparent" }}
                      aria-label={`Excluir ${ex.name}`}
                      onClick={async () => {
                        if (!window.confirm(`Excluir o exercício "${ex.name}"?`)) return;
                        await api.deleteWorkoutExercise(ex.id);
                        await onRefresh();
                      }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    className="og-icon-btn"
                    style={{ background: "var(--acc-soft)", color: "var(--acc-ink)" }}
                    aria-label={hasLiveWorkout ? `Adicionar ${ex.name} ao treino` : `Começar treino com ${ex.name}`}
                    title={hasLiveWorkout ? "Adicionar ao treino em andamento" : "Começar um treino com este exercício"}
                    onClick={() => onUse(ex)}
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      ))}

      {showNew && (
        <NewExerciseSheet
          onClose={() => setShowNew(false)}
          onSaved={async () => {
            setShowNew(false);
            await onRefresh();
          }}
        />
      )}
    </div>
  );
};

const NewExerciseSheet: React.FC<{ onClose: () => void; onSaved: () => Promise<void> }> = ({ onClose, onSaved }) => {
  const [name, setName] = useState("");
  const [muscle, setMuscle] = useState("Peito");
  const [secondary, setSecondary] = useState("");
  const [equipment, setEquipment] = useState("Halteres");
  const [mechanic, setMechanic] = useState("Composto");
  const [difficulty, setDifficulty] = useState("Intermediário");
  const [instructions, setInstructions] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!name.trim() || !instructions.trim()) return;
    setSaving(true);
    try {
      await api.createWorkoutExercise({
        name: name.trim(),
        muscle_group: muscle,
        secondary_muscles: secondary.trim() || undefined,
        equipment,
        difficulty,
        mechanic,
        instructions: instructions.trim(),
      });
      await onSaved();
    } catch (err: any) {
      window.alert(`Erro ao salvar exercício: ${err.message || err}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      title="Novo exercício"
      onClose={onClose}
      footer={
        <button className="og-btn block" disabled={saving || !name.trim() || !instructions.trim()} onClick={save}>
          {saving ? "Salvando..." : "Salvar na biblioteca"}
        </button>
      }
    >
      <div className="space-y-3">
        <input className="og-input" placeholder="Nome (ex: Supino declinado com barra)" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className="og-label">Grupo muscular</span>
            <select className="og-select" value={muscle} onChange={(e) => setMuscle(e.target.value)}>
              {MUSCLE_GROUPS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="og-label">Equipamento</span>
            <select className="og-select" value={equipment} onChange={(e) => setEquipment(e.target.value)}>
              {EQUIPMENTS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
        </div>
        <input className="og-input" placeholder="Músculos secundários (opcional)" value={secondary} onChange={(e) => setSecondary(e.target.value)} />
        <div className="og-seg">
          {["Composto", "Isolado"].map((m) => (
            <button key={m} className={mechanic === m ? "on" : ""} onClick={() => setMechanic(m)}>
              {m}
            </button>
          ))}
        </div>
        <div className="og-seg">
          {["Iniciante", "Intermediário", "Avançado"].map((m) => (
            <button key={m} className={difficulty === m ? "on" : ""} onClick={() => setDifficulty(m)}>
              {m}
            </button>
          ))}
        </div>
        <textarea className="og-textarea" rows={3} placeholder="Como executar (postura, amplitude, respiração)" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
      </div>
    </Sheet>
  );
};
