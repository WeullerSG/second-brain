import React, { useState } from "react";
import { ArrowLeftRight, Check, Minus, Pencil, Plus, Sparkles } from "lucide-react";
import { api, type AgentEditResult, type AgentEditItem } from "../../api";
import type { WorkoutPlanExerciseItem } from "../../types";
import { MuscleDot, Sheet } from "./shared";

const EXAMPLES = ["Só com barra e halter", "Sem máquina", "Deixa em 30 minutos", "Faz tudo 3x12", "Adiciona um exercício de abdômen"];

const ICON = {
  swap: <ArrowLeftRight className="w-4 h-4 og-acc" aria-label="Troca" />,
  add: <Plus className="w-4 h-4 og-green" aria-label="Adiciona" />,
  remove: <Minus className="w-4 h-4 og-red" aria-label="Retira" />,
  change: <Pencil className="w-4 h-4 og-l2" aria-label="Muda" />,
};

interface Props {
  title: string;
  items: WorkoutPlanExerciseItem[];
  /** Posições já feitas (treino ao vivo): o agente não mexe nelas. */
  locked?: number[];
  applyLabel?: string;
  onApply: (result: AgentEditResult) => Promise<void> | void;
  onClose: () => void;
}

/** Pede uma mudança ao agente, mostra o que vai mudar e só aplica com a confirmação. */
export const AgentEditSheet: React.FC<Props> = ({ title, items, locked = [], applyLabel = "Aplicar", onApply, onClose }) => {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AgentEditResult | null>(null);
  const [changes, setChanges] = useState<AgentEditResult["changes"]>([]);
  const [base, setBase] = useState<AgentEditItem[]>(() => items.map((it, i) => ({ ...it, ref: i })));

  const ask = async (request: string) => {
    if (!request.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.editWorkoutWithAgent({
        text: request.trim(),
        title: result?.title || title,
        exercises: base.map(({ ref: _ref, ...it }) => it),
        // Posições feitas, na ordem do treino que está sendo editado agora
        locked: base.flatMap((it, i) => (it.ref != null && locked.includes(it.ref) ? [i] : [])),
      });
      // Pedidos em sequência: cada item continua apontando para o treino original
      const exercises = res.exercises.map((it) => ({ ...it, ref: it.ref != null ? base[it.ref]?.ref ?? null : null }));
      setResult({ ...res, exercises });
      if (res.changes.length) {
        setChanges((prev) => [...prev, ...res.changes]);
        setBase(exercises);
        setText("");
      }
    } catch (err: any) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!result) return;
    setBusy(true);
    setError(null);
    try {
      await onApply({ ...result, exercises: base });
      onClose();
    } catch (err: any) {
      setError(err.message || String(err));
      setBusy(false);
    }
  };

  const undo = () => {
    setBase(items.map((it, i) => ({ ...it, ref: i })));
    setChanges([]);
    setResult(null);
  };

  return (
    <Sheet title="Editar com o agente" onClose={onClose}>
      <div className="space-y-3">
        <p className="og-foot og-l2">{title}</p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            ask(text);
          }}
        >
          <input
            className="og-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={changes.length ? "Mais alguma mudança?" : "Ex: troca o supino por um com halteres"}
            aria-label="O que mudar no treino"
            maxLength={600}
          />
          <button className="og-btn" disabled={busy || text.trim().length < 2}>
            <Sparkles className="w-4 h-4" /> {busy ? "..." : "Pedir"}
          </button>
        </form>
        {changes.length === 0 && (
          <div className="og-scroll-x">
            {EXAMPLES.map((ex) => (
              <button key={ex} type="button" className="og-chip" disabled={busy} onClick={() => ask(ex)}>
                {ex}
              </button>
            ))}
          </div>
        )}
        {busy && <p className="og-foot og-l2">Pensando na mudança...</p>}
        {error && <p className="og-foot og-red">{error}</p>}

        {result && !busy && (
          <>
            {result.understood.length > 0 && (
              <div className="flex flex-wrap gap-1.5 items-center">
                <span className="og-cap og-l2">Entendi:</span>
                {result.understood.map((u) => (
                  <span key={u} className="og-badge acc">
                    {u}
                  </span>
                ))}
              </div>
            )}
            {result.summary && <p className="og-subhead">{result.summary}</p>}
            {result.warnings.map((w) => (
              <p key={w} className="og-foot og-orange">
                {w}
              </p>
            ))}
          </>
        )}

        {changes.length > 0 && (
          <>
            <div className="og-sec" style={{ margin: "14px 0 6px" }}>
              O que muda
            </div>
            <div className="og-list" style={{ background: "var(--surface-2)" }}>
              {changes.map((c, i) => (
                <div key={i} className="og-row" style={{ minHeight: 40, padding: "8px 12px" }}>
                  <span className="shrink-0">{ICON[c.type]}</span>
                  <span className="og-subhead min-w-0 break-words" style={c.type === "remove" ? { textDecoration: "line-through" } : undefined}>
                    {c.text}
                  </span>
                </div>
              ))}
            </div>
            <div className="og-sec" style={{ margin: "14px 0 6px" }}>
              Como fica (~{result?.minutes} min)
            </div>
            <div className="og-list" style={{ background: "var(--surface-2)" }}>
              {base.map((it, i) => (
                <div key={i} className="og-row" style={{ minHeight: 40, padding: "8px 12px" }}>
                  <MuscleDot group={it.muscle_group} />
                  <div className="min-w-0 flex-1">
                    <div className="og-subhead truncate">{it.exercise_name}</div>
                    <div className="og-cap og-l2">{it.equipment}</div>
                  </div>
                  <span className="og-foot og-l2 og-num shrink-0">
                    {it.ref != null && locked.includes(it.ref) ? "feito" : it.muscle_group === "Cardio" ? it.reps : `${it.sets}×${it.reps}`}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <button type="button" className="og-btn gray" disabled={busy} onClick={undo}>
                Desfazer
              </button>
              <button type="button" className="og-btn full" disabled={busy || base.length === 0} onClick={apply}>
                <Check className="w-4 h-4" /> {applyLabel}
              </button>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
};
