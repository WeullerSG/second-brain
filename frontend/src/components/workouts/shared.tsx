import React, { useEffect } from "react";
import { X } from "lucide-react";

export const MUSCLE_GROUPS = [
  "Peito",
  "Costas",
  "Pernas",
  "Glúteos",
  "Ombros",
  "Bíceps",
  "Tríceps",
  "Antebraço",
  "Abdômen",
  "Cardio",
];

export const EQUIPMENTS = ["Barra", "Halteres", "Máquina", "Polia / Cabo", "Peso Corporal", "Barra W"];

/** Cor de cada grupo muscular (variáveis do tema .og). */
export const MUSCLE_COLOR: Record<string, string> = {
  Peito: "var(--blue)",
  Costas: "var(--green)",
  Pernas: "var(--red)",
  Glúteos: "var(--pink)",
  Ombros: "var(--orange)",
  Bíceps: "var(--teal)",
  Tríceps: "var(--purple)",
  Antebraço: "var(--yellow)",
  Abdômen: "var(--indigo)",
  Cardio: "var(--pink)",
};

export const WEEK_DAYS: Array<[string, string]> = [
  ["mon", "Seg"],
  ["tue", "Ter"],
  ["wed", "Qua"],
  ["thu", "Qui"],
  ["fri", "Sex"],
  ["sat", "Sáb"],
  ["sun", "Dom"],
];

/** Data local no formato AAAA-MM-DD (toISOString usaria UTC e viraria o dia à noite). */
export function localIso(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseIso(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function formatDay(iso: string, opts: Intl.DateTimeFormatOptions = { day: "2-digit", month: "short" }): string {
  return parseIso(iso).toLocaleDateString("pt-BR", opts).replace(".", "");
}

export function relativeDay(iso: string): string {
  const today = parseIso(localIso());
  const diff = Math.round((today.getTime() - parseIso(iso).getTime()) / 86400000);
  if (diff === 0) return "Hoje";
  if (diff === 1) return "Ontem";
  if (diff > 1 && diff < 7) return `${diff} dias atrás`;
  return formatDay(iso, { day: "2-digit", month: "short", year: diff > 300 ? "2-digit" : undefined });
}

export function fmtKg(v: number | null | undefined, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${Number(v.toFixed(digits)).toLocaleString("pt-BR")} kg`;
}

export function fmtNum(v: number): string {
  return Math.round(v).toLocaleString("pt-BR");
}

export function fmtClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

export function epley(weight: number, reps: number): number {
  if (weight <= 0 || reps <= 0) return 0;
  return Math.round(weight * (1 + Math.min(reps, 15) / 30) * 10) / 10;
}

export const MuscleDot: React.FC<{ group: string; size?: number }> = ({ group, size = 8 }) => (
  <span
    aria-hidden
    style={{
      width: size,
      height: size,
      borderRadius: 999,
      background: MUSCLE_COLOR[group] || "var(--label-3)",
      display: "inline-block",
      flexShrink: 0,
    }}
  />
);

export const SectionHeader: React.FC<{ title: string; action?: React.ReactNode }> = ({ title, action }) => (
  <div className="flex items-center justify-between gap-3" style={{ margin: "18px 16px 4px", minHeight: 34 }}>
    <h4 className="og-sec" style={{ margin: 0 }}>
      {title}
    </h4>
    {action}
  </div>
);

export const Empty: React.FC<{ icon?: React.ReactNode; title: string; text?: string; action?: React.ReactNode }> = ({
  icon,
  title,
  text,
  action,
}) => (
  <div className="og-card text-center" style={{ padding: "28px 20px" }}>
    {icon && <div className="og-l3 flex justify-center mb-2">{icon}</div>}
    <div className="og-semibold og-callout">{title}</div>
    {text && <p className="og-foot og-l2 mt-1 max-w-sm mx-auto">{text}</p>}
    {action && <div className="mt-4 flex justify-center">{action}</div>}
  </div>
);

/** Folha que sobe de baixo (no desktop vira janela centralizada). */
export const Sheet: React.FC<{
  title?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
}> = ({ title, onClose, children, footer }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div className="og-overlay" onClick={onClose} role="presentation">
      <div className="og-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="og-grabber md:hidden" />
        {title && (
          <div className="flex items-center justify-between gap-3 mb-3">
            <h3 className="og-title3">{title}</h3>
            <button type="button" className="og-icon-btn" onClick={onClose} aria-label="Fechar">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {children}
        {footer && <div className="mt-4">{footer}</div>}
      </div>
    </div>
  );
};

/** Número com rótulo pequeno embaixo (blocos de métricas). */
export const Stat: React.FC<{ value: React.ReactNode; label: string; color?: string }> = ({ value, label, color }) => (
  <div className="min-w-0">
    <div className="og-title2 og-num truncate" style={color ? { color } : undefined}>
      {value}
    </div>
    <div className="og-cap og-l2 leading-snug">{label}</div>
  </div>
);
