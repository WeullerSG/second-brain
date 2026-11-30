import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ChevronRight, Undo2 } from "lucide-react";
import { api, type FinanceDuplicates } from "../api";
import type { FinanceSummary } from "../types";
import { money } from "./finances/shared";
import { SectionHeader } from "./workouts/shared";

type Props = {
  finance: FinanceSummary;
  onChanged: () => Promise<void> | void;
  onMessage: (msg: string) => void;
  /** Só um aviso com atalho para a revisão completa. */
  compact?: boolean;
  onReview?: () => void;
};

const CONFIDENCE = {
  high: { label: "Quase certo", cls: "red" },
  medium: { label: "Provável", cls: "gold" },
  low: { label: "Confira", cls: "" },
};

const day = (d?: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "sem data");

/** Possíveis duplicidades: nada é apagado, só sai (ou volta) dos cálculos. */
export function FinanceDuplicatesPanel({ finance, onChanged, onMessage, compact, onReview }: Props) {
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

  if (compact) {
    if (data.suggestions.length === 0) return null;
    return (
      <div className="px-4 pt-2">
        <button type="button" className="og-card og-card-press w-full flex items-center gap-3 text-left" onClick={onReview}>
          <AlertTriangle className="w-4 h-4 og-orange shrink-0" aria-hidden />
          <span className="og-subhead flex-1">
            {data.suggestions.length === 1 ? "1 possível duplicidade para revisar" : `${data.suggestions.length} possíveis duplicidades para revisar`}
          </span>
          <ChevronRight className="w-4 h-4 og-l3 shrink-0" aria-hidden />
        </button>
      </div>
    );
  }

  const ids = [...selected];
  return (
    <>
      <SectionHeader title={data.suggestions.length ? `Possíveis duplicidades (${data.suggestions.length})` : "Duplicidades"} />
      <div className="px-4">
        {data.suggestions.length > 0 && (
          <>
            <div className="og-list">
              {data.suggestions.map(({ record: r, reason, confidence, kept }) => (
                <div key={r.id} className="og-row" style={{ alignItems: "flex-start" }}>
                  <input
                    type="checkbox"
                    className="mt-1 shrink-0"
                    aria-label={`Selecionar ${r.title}`}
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
                  <div className="min-w-0 flex-1">
                    <div className="og-subhead break-words">
                      {r.title} <span className="og-semibold og-num whitespace-nowrap">{money(r.amount)}</span>
                    </div>
                    <div className="og-cap og-l2 break-words">
                      {day(r.due_date)}, {r.account_name}. {reason}.{kept && ` Fica: ${kept.title} (${money(kept.amount)}).`}
                    </div>
                    <div className="flex items-center gap-3 mt-1.5">
                      <span className={`og-badge ${CONFIDENCE[confidence].cls}`}>{CONFIDENCE[confidence].label}</span>
                      <button
                        type="button"
                        className="og-cap og-acc"
                        disabled={busy}
                        onClick={() => act(() => api.keepFinanceRecords([r.id]), () => "✅ Mantido no cálculo.")}
                      >
                        Não é duplicado
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              className="og-btn full mt-2"
              disabled={busy || ids.length === 0}
              onClick={() => act(() => api.excludeFinanceDuplicates(ids), (n) => `✅ ${n} lançamento(s) fora do cálculo.`)}
            >
              Tirar do cálculo ({ids.length})
            </button>
            <p className="og-foot og-l2 mt-2 px-1">Não apaga o lançamento. Você pode restaurar depois.</p>
          </>
        )}

        {data.excluded.length > 0 && (
          <>
            <button type="button" className="og-btn gray sm full mt-2" onClick={() => setShowExcluded(!showExcluded)} aria-expanded={showExcluded}>
              {showExcluded ? "Ocultar" : "Ver"} fora do cálculo ({data.excluded.length})
            </button>
            {showExcluded && (
              <div className="og-list mt-2">
                {data.excluded.map((r) => (
                  <div key={r.id} className="og-row">
                    <div className="min-w-0 flex-1">
                      <div className="og-subhead break-words">
                        {r.title} <span className="og-num">{money(r.amount)}</span>
                      </div>
                      <div className="og-cap og-l2 break-words">
                        {day(r.due_date)}. {r.excluded_reason}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="og-btn plain sm"
                      disabled={busy}
                      onClick={() => act(() => api.keepFinanceRecords([r.id]), () => "✅ Restaurado no cálculo.")}
                    >
                      <Undo2 className="w-3.5 h-3.5" /> Restaurar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
