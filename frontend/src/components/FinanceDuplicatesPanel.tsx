import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Undo2 } from "lucide-react";
import { api, type FinanceDuplicates } from "../api";
import type { FinanceSummary } from "../types";

type Props = {
  finance: FinanceSummary;
  darkMode: boolean;
  onChanged: () => Promise<void> | void;
  onMessage: (msg: string) => void;
};

const CONFIDENCE = {
  high: { label: "Quase certo", cls: "bg-[#ea4d4d]/15 text-[#ea4d4d]" },
  medium: { label: "Provável", cls: "bg-[#ffa21d]/15 text-[#ffa21d]" },
  low: { label: "Confira", cls: "bg-slate-500/15 text-slate-400" },
};

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const day = (d?: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "sem data");

/** Possíveis duplicidades: nada é apagado, só sai (ou volta) dos cálculos. */
export function FinanceDuplicatesPanel({ finance, darkMode, onChanged, onMessage }: Props) {
  const [data, setData] = useState<FinanceDuplicates | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [showExcluded, setShowExcluded] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api.getFinanceDuplicates();
      setData(d);
      setSelected(new Set(d.suggestions.filter((s) => s.confidence === "high").map((s) => s.record.id)));
    } catch (err) {
      console.warn("Duplicidades indisponíveis:", err);
    }
  }, []);

  // Reavalia sempre que o resumo financeiro muda (sync, edição, exclusão...)
  useEffect(() => {
    load();
  }, [finance, load]);

  const act = async (fn: () => Promise<{ count: number }>, msg: (n: number) => string) => {
    setBusy(true);
    try {
      const { count } = await fn();
      await onChanged();
      await load();
      onMessage(msg(count));
    } catch (err: any) {
      onMessage(`❌ Não consegui atualizar: ${err.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  if (!data || (data.suggestions.length === 0 && data.excluded.length === 0)) return null;

  const surface = darkMode ? "bg-[#182235] border-slate-800 text-slate-100" : "bg-white border-slate-200/90 text-[#283c50]";
  const row = darkMode ? "border-slate-800" : "border-slate-100";
  const ids = [...selected];

  return (
    <div className={`duralux-card rounded-xl border p-4 md:p-5 space-y-3 ${surface}`}>
      {data.suggestions.length > 0 && (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h4 className="font-bold text-sm flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#ffa21d] shrink-0" />
                Possíveis duplicidades ({data.suggestions.length})
              </h4>
              <p className="text-xs text-slate-400">Tirar do cálculo não apaga o lançamento. Você pode restaurar depois.</p>
            </div>
            <button
              disabled={busy || ids.length === 0}
              onClick={() =>
                act(() => api.excludeFinanceDuplicates(ids), (n) => `✅ ${n} lançamento(s) fora do cálculo.`)
              }
              className="px-4 py-2 rounded-lg bg-[#3454d1] hover:brightness-95 text-white text-xs font-bold disabled:opacity-50"
            >
              Tirar do cálculo ({ids.length})
            </button>
          </div>

          <ul>
            {data.suggestions.map(({ record: r, reason, confidence, kept }) => (
              <li key={r.id} className={`flex items-start gap-3 py-2.5 border-t ${row}`}>
                <input
                  type="checkbox"
                  aria-label={`Selecionar ${r.title}`}
                  className="mt-1 shrink-0"
                  checked={selected.has(r.id)}
                  onChange={(e) =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(r.id);
                      else next.delete(r.id);
                      return next;
                    })
                  }
                />
                <div className="min-w-0 flex-1 text-xs">
                  <div className="font-bold break-words">
                    {r.title} <span className="whitespace-nowrap">{brl(r.amount)}</span>
                  </div>
                  <div className="text-slate-400">
                    {day(r.due_date)}, {r.account_name}. {reason}.
                    {kept && ` Fica: ${kept.title} (${brl(kept.amount)}).`}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${CONFIDENCE[confidence].cls}`}>
                    {CONFIDENCE[confidence].label}
                  </span>
                  <button
                    disabled={busy}
                    onClick={() => act(() => api.keepFinanceRecords([r.id]), () => "✅ Mantido no cálculo.")}
                    className="text-[11px] underline text-slate-400 hover:text-[#3454d1]"
                  >
                    Não é duplicado
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {data.excluded.length > 0 && (
        <div>
          <button onClick={() => setShowExcluded(!showExcluded)} className="text-xs underline text-slate-400">
            {showExcluded ? "Ocultar" : "Ver"} fora do cálculo ({data.excluded.length})
          </button>
          {showExcluded && (
            <ul className="mt-2">
              {data.excluded.map((r) => (
                <li key={r.id} className={`flex items-center justify-between gap-3 py-2 border-t text-xs ${row}`}>
                  <div className="min-w-0">
                    <div className="font-bold break-words">
                      {r.title} {brl(r.amount)}
                    </div>
                    <div className="text-slate-400">
                      {day(r.due_date)}. {r.excluded_reason}
                    </div>
                  </div>
                  <button
                    disabled={busy}
                    onClick={() => act(() => api.keepFinanceRecords([r.id]), () => "✅ Restaurado no cálculo.")}
                    className="shrink-0 flex items-center gap-1 font-bold text-[#3454d1]"
                  >
                    <Undo2 className="w-3.5 h-3.5" /> Restaurar
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
