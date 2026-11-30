import React, { useEffect, useMemo, useState } from "react";
import { Plus, Ruler, Target, Trash2 } from "lucide-react";
import { api } from "../../api";
import type { BodyGoal, BodyMetric } from "../../types";
import { LineChart } from "./charts";
import { Empty, SectionHeader, Sheet, Stat, formatDay, localIso, parseIso, relativeDay } from "./shared";

type MeasureKey = "body_fat_pct" | "neck_cm" | "chest_cm" | "waist_cm" | "hips_cm" | "arm_cm" | "thigh_cm" | "calf_cm";

const MEASURES: Array<{ key: MeasureKey; label: string; unit: string; lowerIsBetter?: boolean }> = [
  { key: "body_fat_pct", label: "Gordura corporal", unit: "%", lowerIsBetter: true },
  { key: "waist_cm", label: "Cintura", unit: "cm", lowerIsBetter: true },
  { key: "chest_cm", label: "Peito", unit: "cm" },
  { key: "arm_cm", label: "Braço", unit: "cm" },
  { key: "thigh_cm", label: "Coxa", unit: "cm" },
  { key: "hips_cm", label: "Quadril", unit: "cm" },
  { key: "calf_cm", label: "Panturrilha", unit: "cm" },
  { key: "neck_cm", label: "Pescoço", unit: "cm" },
];

const RANGES: Array<[string, number | null]> = [
  ["30 dias", 30],
  ["90 dias", 90],
  ["1 ano", 365],
  ["Tudo", null],
];

const fmt = (v: number | null | undefined, unit: string) =>
  v == null ? "—" : `${Number(v.toFixed(1)).toLocaleString("pt-BR")} ${unit}`;

export const BodyView: React.FC = () => {
  const [metrics, setMetrics] = useState<BodyMetric[]>([]);
  const [goal, setGoal] = useState<BodyGoal>({});
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<number | null>(90);
  const [editing, setEditing] = useState<BodyMetric | "new" | null>(null);
  const [editingGoal, setEditingGoal] = useState(false);

  const reload = async () => {
    try {
      const [m, g] = await Promise.all([api.getBodyMetrics(), api.getBodyGoal()]);
      setMetrics(m);
      setGoal(g);
    } catch (err) {
      console.error("Erro ao carregar medidas:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    reload();
  }, []);

  const weights = useMemo(() => metrics.filter((m) => m.weight_kg != null), [metrics]);
  const latest = weights[weights.length - 1];
  const monthAgo = useMemo(() => {
    if (!latest) return null;
    const cutoff = parseIso(latest.measured_on);
    cutoff.setDate(cutoff.getDate() - 30);
    const iso = localIso(cutoff);
    return [...weights].reverse().find((w) => w.measured_on <= iso) || weights[0];
  }, [weights, latest]);
  const chartPoints = useMemo(() => {
    if (!range) return weights;
    const cutoff = parseIso(localIso());
    cutoff.setDate(cutoff.getDate() - range);
    const iso = localIso(cutoff);
    return weights.filter((w) => w.measured_on >= iso);
  }, [weights, range]);

  const delta30 = latest && monthAgo && monthAgo.id !== latest.id ? latest.weight_kg! - monthAgo.weight_kg! : null;
  const toGoal = latest && goal.target_weight_kg ? latest.weight_kg! - goal.target_weight_kg : null;
  const bmi = latest && goal.height_cm ? latest.weight_kg! / Math.pow(goal.height_cm / 100, 2) : null;

  const lastOf = (key: MeasureKey) => {
    const list = metrics.filter((m) => m[key] != null);
    return { last: list[list.length - 1], first: list[0], count: list.length };
  };

  if (loading) return <div className="px-4 pt-6 og-foot og-l2">Carregando...</div>;

  return (
    <div className="pb-28">
      <div className="px-4 pt-4">
        {!latest ? (
          <Empty
            icon={<Ruler className="w-8 h-8" />}
            title="Comece seu acompanhamento"
            text="Registre peso e medidas uma vez por semana, de preferência no mesmo horário, para ver a tendência."
            action={
              <button className="og-btn" onClick={() => setEditing("new")}>
                <Plus className="w-4 h-4" /> Primeiro check-in
              </button>
            }
          />
        ) : (
          <div className="og-card">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="og-cap og-l2">Peso atual · {relativeDay(latest.measured_on)}</div>
                <div className="og-large og-num mt-0.5">
                  {latest.weight_kg!.toLocaleString("pt-BR")}
                  <span className="og-title3 og-l2"> kg</span>
                </div>
              </div>
              <button className="og-btn sm" onClick={() => setEditing("new")}>
                <Plus className="w-4 h-4" /> Check-in
              </button>
            </div>
            <div className="og-hair my-3.5" />
            <div className="grid grid-cols-3 gap-3">
              <Stat
                value={delta30 == null ? "—" : `${delta30 > 0 ? "+" : ""}${delta30.toFixed(1).replace(".", ",")}`}
                label="kg em 30 dias"
                color={delta30 == null || delta30 === 0 ? undefined : goal.target_weight_kg && latest.weight_kg! > goal.target_weight_kg === delta30 < 0 ? "var(--green)" : undefined}
              />
              <button type="button" className="text-left" onClick={() => setEditingGoal(true)}>
                <Stat
                  value={goal.target_weight_kg ? goal.target_weight_kg.toLocaleString("pt-BR") : "Definir"}
                  label={toGoal != null ? `meta (faltam ${Math.abs(toGoal).toFixed(1).replace(".", ",")} kg)` : "meta de peso"}
                  color={goal.target_weight_kg ? undefined : "var(--acc-ink)"}
                />
              </button>
              <Stat value={bmi ? bmi.toFixed(1).replace(".", ",") : "—"} label={bmi ? "IMC" : "IMC (informe altura)"} />
            </div>
          </div>
        )}
      </div>

      {weights.length > 0 && (
        <>
          <SectionHeader
            title="Peso"
            action={
              <button className="og-btn plain sm" onClick={() => setEditingGoal(true)}>
                <Target className="w-3.5 h-3.5" /> Meta
              </button>
            }
          />
          <div className="px-4">
            <div className="og-card space-y-3">
              <div className="og-seg">
                {RANGES.map(([label, days]) => (
                  <button key={label} className={range === days ? "on" : ""} onClick={() => setRange(days)}>
                    {label}
                  </button>
                ))}
              </div>
              {chartPoints.length > 0 ? (
                <LineChart points={chartPoints.map((w) => ({ x: w.measured_on, y: w.weight_kg! }))} goal={goal.target_weight_kg} />
              ) : (
                <p className="og-foot og-l2">Sem pesagens nesse período.</p>
              )}
            </div>
          </div>
        </>
      )}

      {metrics.some((m) => MEASURES.some((ms) => m[ms.key] != null)) && (
        <>
          <SectionHeader title="Medidas" />
          <div className="px-4">
            <div className="og-list">
              {MEASURES.map((ms) => {
                const { last, first, count } = lastOf(ms.key);
                if (!last) return null;
                const diff = count > 1 ? (last[ms.key] as number) - (first[ms.key] as number) : null;
                const good = diff != null && diff !== 0 && (ms.lowerIsBetter ? diff < 0 : diff > 0);
                return (
                  <div key={ms.key} className="og-row">
                    <div className="min-w-0 flex-1">
                      <div className="og-subhead">{ms.label}</div>
                      <div className="og-cap og-l2">
                        {count > 1 ? `desde ${formatDay(first.measured_on)}` : relativeDay(last.measured_on)}
                      </div>
                    </div>
                    {diff != null && (
                      <span className="og-foot og-num" style={{ color: diff === 0 ? "var(--label-2)" : good ? "var(--green)" : "var(--orange)" }}>
                        {diff > 0 ? "+" : ""}
                        {diff.toFixed(1).replace(".", ",")}
                      </span>
                    )}
                    <span className="og-subhead og-semibold og-num" style={{ minWidth: 70, textAlign: "right" }}>
                      {fmt(last[ms.key] as number, ms.unit)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {metrics.length > 0 && (
        <>
          <SectionHeader title="Check-ins" />
          <div className="px-4">
            <div className="og-list">
              {[...metrics].reverse().map((m) => {
                const extras = MEASURES.filter((ms) => m[ms.key] != null).length;
                return (
                  <button key={m.id} type="button" className="og-row" onClick={() => setEditing(m)}>
                    <div className="min-w-0 flex-1">
                      <div className="og-subhead">{formatDay(m.measured_on, { day: "2-digit", month: "short", year: "numeric" })}</div>
                      <div className="og-cap og-l2 truncate">
                        {extras ? `${extras} medida${extras > 1 ? "s" : ""}` : "só peso"}
                        {m.notes ? ` · ${m.notes}` : ""}
                      </div>
                    </div>
                    <span className="og-subhead og-num">{fmt(m.weight_kg, "kg")}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      {editing && (
        <CheckInSheet
          existing={editing === "new" ? metrics.find((m) => m.measured_on === localIso()) || null : editing}
          lastWeight={latest?.weight_kg ?? null}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}
      {editingGoal && (
        <GoalSheet
          goal={goal}
          onClose={() => setEditingGoal(false)}
          onSaved={(g) => {
            setGoal(g);
            setEditingGoal(false);
          }}
        />
      )}
    </div>
  );
};

const num = (v: string): number | null => {
  const n = Number(v.replace(",", "."));
  return v.trim() && Number.isFinite(n) && n > 0 ? n : null;
};

const CheckInSheet: React.FC<{
  existing: BodyMetric | null;
  lastWeight: number | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}> = ({ existing, lastWeight, onClose, onSaved }) => {
  const [date, setDate] = useState(existing?.measured_on || localIso());
  const [weight, setWeight] = useState(existing?.weight_kg != null ? String(existing.weight_kg) : lastWeight ? String(lastWeight) : "");
  const [values, setValues] = useState<Record<MeasureKey, string>>(
    () => Object.fromEntries(MEASURES.map((m) => [m.key, existing?.[m.key] != null ? String(existing[m.key]) : ""])) as Record<MeasureKey, string>
  );
  const [notes, setNotes] = useState(existing?.notes || "");
  const [showMeasures, setShowMeasures] = useState(MEASURES.some((m) => existing?.[m.key] != null));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.saveBodyMetric({
        measured_on: date,
        weight_kg: num(weight),
        ...Object.fromEntries(MEASURES.map((m) => [m.key, num(values[m.key])])),
        notes: notes.trim() || null,
      });
      await onSaved();
    } catch (err: any) {
      setError(err.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      title={existing ? "Editar check-in" : "Novo check-in"}
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          {existing && (
            <button
              className="og-btn danger"
              aria-label="Excluir check-in"
              onClick={async () => {
                if (!window.confirm("Excluir este check-in?")) return;
                await api.deleteBodyMetric(existing.id);
                await onSaved();
              }}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button className="og-btn flex-1" disabled={saving} onClick={save}>
            {saving ? "Salvando..." : "Salvar"}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className="og-label">Data</span>
            <input type="date" className="og-input" value={date} max={localIso()} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            <span className="og-label">Peso (kg)</span>
            <input className="og-input og-num" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="80,5" />
          </label>
        </div>
        {showMeasures ? (
          <div className="grid grid-cols-2 gap-3">
            {MEASURES.map((m) => (
              <label key={m.key}>
                <span className="og-label">
                  {m.label} ({m.unit})
                </span>
                <input
                  className="og-input og-num"
                  inputMode="decimal"
                  value={values[m.key]}
                  onChange={(e) => setValues((v) => ({ ...v, [m.key]: e.target.value }))}
                />
              </label>
            ))}
          </div>
        ) : (
          <button className="og-btn tint full" onClick={() => setShowMeasures(true)}>
            <Ruler className="w-4 h-4" /> Adicionar medidas
          </button>
        )}
        <input className="og-input" placeholder="Observação (opcional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <p className="og-cap og-l3">Um check-in por dia: salvar de novo na mesma data atualiza o registro.</p>
        {error && <p className="og-foot og-red">{error}</p>}
      </div>
    </Sheet>
  );
};

const GoalSheet: React.FC<{ goal: BodyGoal; onClose: () => void; onSaved: (g: BodyGoal) => void }> = ({ goal, onClose, onSaved }) => {
  const [target, setTarget] = useState(goal.target_weight_kg ? String(goal.target_weight_kg) : "");
  const [height, setHeight] = useState(goal.height_cm ? String(goal.height_cm) : "");
  const [saving, setSaving] = useState(false);
  return (
    <Sheet
      title="Meta de peso"
      onClose={onClose}
      footer={
        <button
          className="og-btn full"
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            try {
              onSaved(await api.setBodyGoal({ target_weight_kg: num(target), height_cm: num(height) }));
            } catch (err: any) {
              window.alert(err.message || String(err));
            } finally {
              setSaving(false);
            }
          }}
        >
          Salvar
        </button>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="og-label">Peso alvo (kg)</span>
          <input className="og-input og-num" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
        </label>
        <label>
          <span className="og-label">Altura (cm)</span>
          <input className="og-input og-num" inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} />
        </label>
      </div>
      <p className="og-cap og-l3 mt-3">A altura é usada só para calcular o IMC.</p>
    </Sheet>
  );
};
