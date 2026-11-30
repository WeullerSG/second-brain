import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatDay, localIso, parseIso } from "./shared";

/** Linha simples em SVG com pontos tocáveis e linha de meta opcional. */
export const LineChart: React.FC<{
  points: Array<{ x: string; y: number; label?: string }>;
  goal?: number | null;
  unit?: string;
  height?: number;
  color?: string;
}> = ({ points, goal, unit = "kg", height = 180, color = "var(--acc)" }) => {
  const [active, setActive] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const gradId = useId();
  const [W, setW] = useState(320);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setW(Math.max(200, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = height;
  const pad = { l: 36, r: 12, t: 14, b: 22 };

  const geo = useMemo(() => {
    const ys = points.map((p) => p.y);
    if (goal != null) ys.push(goal);
    let min = Math.min(...ys);
    let max = Math.max(...ys);
    if (min === max) {
      min -= 1;
      max += 1;
    }
    const span = max - min;
    min -= span * 0.12;
    max += span * 0.12;
    const x = (i: number) => pad.l + (points.length <= 1 ? (W - pad.l - pad.r) / 2 : (i / (points.length - 1)) * (W - pad.l - pad.r));
    const y = (v: number) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
    const ticks = [min + (max - min) * 0.15, (min + max) / 2, max - (max - min) * 0.15];
    return { x, y, ticks, small: max - min < 8 };
  }, [points, goal, H, W]);

  if (points.length === 0) return null;
  const path = points.map((p, i) => `${i ? "L" : "M"}${geo.x(i).toFixed(1)},${geo.y(p.y).toFixed(1)}`).join(" ");
  const area = `${path} L${geo.x(points.length - 1).toFixed(1)},${H - pad.b} L${geo.x(0).toFixed(1)},${H - pad.b} Z`;
  const shown = active ?? points.length - 1;
  const ap = points[shown];
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(W / 85))));

  return (
    <div ref={boxRef}>
      <div className="flex items-baseline justify-between gap-2 mb-1">
        <span className="og-title2 og-num">
          {ap.y.toLocaleString("pt-BR")} <span className="og-subhead og-l2">{unit}</span>
        </span>
        <span className="og-foot og-l2">{ap.label || formatDay(ap.x)}</span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height={H}
        style={{ overflow: "visible", touchAction: "pan-y" }}
        onMouseLeave={() => setActive(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {geo.ticks.map((t, i) => (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={geo.y(t)} y2={geo.y(t)} stroke="var(--sep)" strokeWidth="0.5" />
            <text x={pad.l - 6} y={geo.y(t) + 4} textAnchor="end" fontSize="11" fill="var(--label-3)">
              {geo.small ? t.toFixed(1).replace(".", ",") : Math.round(t)}
            </text>
          </g>
        ))}
        {goal != null && (
          <g>
            <line
              x1={pad.l}
              x2={W - pad.r}
              y1={geo.y(goal)}
              y2={geo.y(goal)}
              stroke="var(--orange)"
              strokeWidth="1.2"
              strokeDasharray="5 5"
            />
            <text x={W - pad.r} y={geo.y(goal) - 5} textAnchor="end" fontSize="11" fill="var(--orange)">
              meta {goal.toLocaleString("pt-BR")}
            </text>
          </g>
        )}
        <path d={area} fill={`url(#${gradId})`} />
        <path d={path} fill="none" stroke={color} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {points.map((p, i) => (
          <g key={i}>
            <circle cx={geo.x(i)} cy={geo.y(p.y)} r={i === shown ? 5 : 2.6} fill={i === shown ? color : "var(--surface)"} stroke={color} strokeWidth="1.6" />
            <rect
              x={geo.x(i) - (W / Math.max(points.length, 1)) / 2}
              y={0}
              width={W / Math.max(points.length, 1)}
              height={H}
              fill="transparent"
              onMouseEnter={() => setActive(i)}
              onClick={() => setActive(i)}
            />
            {i % labelEvery === 0 && (
              <text x={geo.x(i)} y={H - 4} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} fontSize="10.5" fill="var(--label-3)">
                {formatDay(p.x)}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
};

/** Barras verticais (ex: volume por semana). */
export const Bars: React.FC<{
  data: Array<{ label: string; value: number; hint?: string }>;
  height?: number;
  highlightLast?: boolean;
  format?: (v: number) => string;
}> = ({ data, height = 120, highlightLast = true, format = (v) => String(Math.round(v)) }) => {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  const shown = active ?? data.length - 1;
  return (
    <div>
      <div className="flex items-baseline justify-between mb-2 px-1">
        <span className="og-title2 og-num">{format(data[shown]?.value || 0)}</span>
        <span className="og-foot og-l2">{data[shown]?.hint || data[shown]?.label}</span>
      </div>
      <div className="flex items-end gap-[5px]" style={{ height }} onMouseLeave={() => setActive(null)}>
        {data.map((d, i) => {
          const on = i === shown;
          const last = highlightLast && i === data.length - 1;
          return (
            <button
              key={i}
              type="button"
              onMouseEnter={() => setActive(i)}
              onClick={() => setActive(i)}
              className="flex-1 h-full flex items-end"
              aria-label={`${d.hint || d.label}: ${format(d.value)}`}
            >
              <span
                style={{
                  display: "block",
                  width: "100%",
                  height: `${Math.max(d.value > 0 ? 4 : 2, (d.value / max) * 100)}%`,
                  borderRadius: 5,
                  background: on || last ? "var(--acc)" : "var(--surface-3)",
                  opacity: on || last || active == null ? 1 : 0.7,
                  transition: "height 220ms cubic-bezier(.32,.72,0,1)",
                }}
              />
            </button>
          );
        })}
      </div>
      <div className="flex justify-between og-cap og-l3 mt-1.5 px-0.5">
        <span>{data[0]?.label}</span>
        <span>{data[data.length - 1]?.label}</span>
      </div>
    </div>
  );
};

/** Mapa de atividade estilo GitHub (semanas em colunas, de segunda a domingo). */
export const Heatmap: React.FC<{ values: Record<string, number>; weeks?: number }> = ({ values, weeks = 26 }) => {
  const today = parseIso(localIso());
  const start = new Date(today);
  const weekday = (today.getDay() + 6) % 7; // segunda = 0
  start.setDate(today.getDate() - weekday - (weeks - 1) * 7);
  const max = Math.max(1, ...Object.values(values));
  const cols: Array<Array<{ iso: string; v: number; future: boolean }>> = [];
  const cursor = new Date(start);
  for (let w = 0; w < weeks; w++) {
    const col = [];
    for (let d = 0; d < 7; d++) {
      const iso = localIso(cursor);
      col.push({ iso, v: values[iso] || 0, future: cursor > today });
      cursor.setDate(cursor.getDate() + 1);
    }
    cols.push(col);
  }
  const level = (v: number) => (v <= 0 ? 0 : v < max * 0.34 ? 1 : v < max * 0.67 ? 2 : 3);
  const fill = ["var(--surface-2)", "color-mix(in srgb, var(--acc) 38%, transparent)", "color-mix(in srgb, var(--acc) 68%, transparent)", "var(--acc)"];
  const active = Object.values(values).filter((v) => v > 0).length;

  return (
    <div>
      <div className="grid gap-[2px] sm:gap-[3px]" style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` }}>
        {cols.map((col, ci) => (
          <div key={ci} className="flex flex-col gap-[2px] sm:gap-[3px]">
            {col.map((c) => (
              <span
                key={c.iso}
                title={`${formatDay(c.iso, { day: "2-digit", month: "short", year: "numeric" })}: ${c.v ? `${c.v} séries` : "sem treino"}`}
                style={{
                  width: "100%",
                  aspectRatio: "1",
                  borderRadius: 3,
                  background: c.future ? "transparent" : fill[level(c.v)],
                  display: "block",
                }}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 og-cap og-l2 mt-3">
        <span>{active} dias treinados em {weeks} semanas</span>
        <span className="flex items-center gap-1">
          menos
          {fill.map((f, i) => (
            <span key={i} style={{ width: 10, height: 10, borderRadius: 3, background: f, display: "inline-block" }} />
          ))}
          mais
        </span>
      </div>
    </div>
  );
};

/** Barra horizontal fina com rótulo e valor. */
export const HBar: React.FC<{ label: React.ReactNode; value: number; max: number; right?: React.ReactNode; color?: string }> = ({
  label,
  value,
  max,
  right,
  color = "var(--acc)",
}) => (
  <div className="py-1.5">
    <div className="flex items-center justify-between og-subhead mb-1.5 gap-2">
      <span className="truncate flex items-center gap-2">{label}</span>
      <span className="og-l2 og-foot shrink-0">{right ?? value}</span>
    </div>
    <div className="og-progress" style={{ height: 6 }}>
      <span style={{ width: `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%`, background: color, transition: "width 220ms" }} />
    </div>
  </div>
);
