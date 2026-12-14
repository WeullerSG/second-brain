import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Flame, Trophy, Upload } from "lucide-react";
import { api } from "../../api";
import type { HevyImportResult, RepRecords, WorkoutCalendar, WorkoutReport, WorkoutSession } from "../../types";
import { Bars, HBar } from "./charts";
import { MUSCLE_COLOR, MuscleDot, SectionHeader, Sheet, Stat, fmtKg, fmtNum, formatDay, localIso } from "./shared";

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const WEEK = ["S", "T", "Q", "Q", "S", "S", "D"];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Busca o treino completo pelo id (o calendário e o relatório só trazem o resumo). */
function useSessionLookup(onOpenSession: (s: WorkoutSession) => void, refreshKey: unknown) {
  const cache = useRef<WorkoutSession[] | null>(null);
  useEffect(() => {
    cache.current = null;
  }, [refreshKey]);
  return async (id: number) => {
    if (!cache.current) cache.current = await api.getWorkoutSessions();
    const found = cache.current.find((s) => s.id === id);
    if (found) onOpenSession(found);
  };
}

// ---------------------------------------------------------------- calendário

export const CalendarView: React.FC<{ onOpenSession: (s: WorkoutSession) => void; refreshKey: unknown }> = ({ onOpenSession, refreshKey }) => {
  const today = localIso();
  const [cursor, setCursor] = useState(() => ({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) }));
  const [mode, setMode] = useState<"month" | "year">("month");
  const [data, setData] = useState<WorkoutCalendar | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const open = useSessionLookup(onOpenSession, refreshKey);

  useEffect(() => {
    let alive = true;
    setError(null);
    api
      .getWorkoutCalendar(cursor.y)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message || String(e)));
    return () => {
      alive = false;
    };
  }, [cursor.y, refreshKey]);

  const move = (delta: number) => {
    setPicked(null);
    setCursor((c) => {
      if (mode === "year") return { y: c.y + delta, m: c.m };
      const idx = c.y * 12 + (c.m - 1) + delta;
      return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
    });
  };

  const monthCells = (y: number, m: number) => {
    const first = new Date(y, m - 1, 1);
    const lead = (first.getDay() + 6) % 7; // segunda primeiro
    const days = new Date(y, m, 0).getDate();
    return [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${y}-${String(m).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`)];
  };

  const days = data?.year === cursor.y ? data.days : {};
  const monthKey = `${cursor.y}-${String(cursor.m).padStart(2, "0")}`;
  const monthActive = Object.keys(days).filter((d) => d.startsWith(monthKey)).length;
  const chosen = picked ? days[picked] || [] : [];

  return (
    <div className="pb-28">
      <div className="px-4 pt-4">
        <div className="og-card grid grid-cols-3 gap-3">
          <Stat value={data?.week_streak ?? "—"} label="semanas seguidas" color={(data?.week_streak || 0) > 1 ? "var(--orange)" : undefined} />
          <Stat value={data?.best_week_streak ?? "—"} label="maior sequência" />
          <Stat value={data?.active_days ?? "—"} label={`dias em ${cursor.y}`} />
        </div>
      </div>

      <div className="px-4 mt-4">
        <div className="og-card">
          <div className="flex items-center justify-between gap-2 mb-3">
            <button className="og-icon-btn" onClick={() => move(-1)} aria-label="Anterior">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="text-center">
              <div className="og-callout og-semibold">{mode === "month" ? `${cap(MONTHS[cursor.m - 1])} de ${cursor.y}` : cursor.y}</div>
              {mode === "month" && <div className="og-cap og-l2">{monthActive} dias treinados</div>}
            </div>
            <button className="og-icon-btn" onClick={() => move(1)} aria-label="Próximo" disabled={mode === "month" ? monthKey >= today.slice(0, 7) : cursor.y >= Number(today.slice(0, 4))}>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <div className="og-seg mb-3">
            <button className={mode === "month" ? "on" : ""} onClick={() => setMode("month")}>
              Mês
            </button>
            <button className={mode === "year" ? "on" : ""} onClick={() => setMode("year")}>
              Ano
            </button>
          </div>
          {error && <p className="og-foot og-red">{error}</p>}

          {mode === "month" ? (
            <div className="grid grid-cols-7 gap-1 text-center">
              {WEEK.map((w, i) => (
                <span key={i} className="og-cap og-l3 pb-1">
                  {w}
                </span>
              ))}
              {monthCells(cursor.y, cursor.m).map((iso, i) => {
                if (!iso) return <span key={`e${i}`} />;
                const trained = !!days[iso]?.length;
                const isToday = iso === today;
                const on = picked === iso;
                return (
                  <button
                    key={iso}
                    type="button"
                    disabled={iso > today}
                    onClick={() => setPicked(on ? null : iso)}
                    className="flex items-center justify-center mx-auto og-subhead og-num"
                    aria-label={`${formatDay(iso, { day: "numeric", month: "long" })}${trained ? `: ${days[iso].length} treino(s)` : ""}`}
                    aria-pressed={on}
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 999,
                      background: trained ? "var(--acc)" : on ? "var(--surface-2)" : "transparent",
                      color: trained ? "var(--on-acc)" : iso > today ? "var(--label-4)" : "var(--label)",
                      fontWeight: trained || isToday ? 600 : 400,
                      boxShadow: on ? "0 0 0 2px var(--label)" : isToday && !trained ? "inset 0 0 0 1.5px var(--acc)" : undefined,
                    }}
                  >
                    {Number(iso.slice(8))}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-x-4 gap-y-5">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <button
                  key={m}
                  type="button"
                  className="text-left"
                  onClick={() => {
                    setCursor({ y: cursor.y, m });
                    setMode("month");
                  }}
                >
                  <div className="og-cap og-semibold mb-1.5">
                    {cap(MONTHS[m - 1]).slice(0, 3)}{" "}
                    <span className="og-l3" style={{ fontWeight: 400 }}>
                      {data?.months[m - 1]?.active_days || ""}
                    </span>
                  </div>
                  <div className="grid grid-cols-7 gap-[3px]">
                    {monthCells(cursor.y, m).map((iso, i) => (
                      <span
                        key={i}
                        style={{
                          aspectRatio: "1",
                          borderRadius: 2,
                          background: !iso ? "transparent" : days[iso]?.length ? "var(--acc)" : iso > today ? "transparent" : "var(--surface-2)",
                        }}
                      />
                    ))}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {mode === "month" && picked && (
        <>
          <SectionHeader title={formatDay(picked, { weekday: "long", day: "numeric", month: "long" })} />
          <div className="px-4">
            {chosen.length === 0 ? (
              <div className="og-card og-foot og-l2">Nenhum treino neste dia.</div>
            ) : (
              <div className="og-list">
                {chosen.map((s) => (
                  <button key={s.id} type="button" className="og-row" onClick={() => open(s.id)}>
                    <div className="min-w-0 flex-1">
                      <div className="og-subhead og-semibold truncate">{s.title}</div>
                      <div className="og-cap og-l2">
                        {s.sets} séries · {s.duration_minutes} min
                      </div>
                    </div>
                    <span className="og-foot og-num og-l2">{fmtNum(s.volume_kg)} kg</span>
                    <ChevronRight className="w-4 h-4 og-l3 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

// ---------------------------------------------------------------- relatório

const Delta: React.FC<{ now: number; before: number; unit?: string }> = ({ now, before, unit = "" }) => {
  if (!before) return null;
  const diff = now - before;
  const pct = Math.round((diff / before) * 100);
  if (pct === 0) return <span className="og-cap og-l3">igual ao anterior</span>;
  return (
    <span className="og-cap og-num" style={{ color: diff > 0 ? "var(--green)" : "var(--label-2)" }}>
      {diff > 0 ? "▲" : "▼"} {Math.abs(pct)}%{unit}
    </span>
  );
};

const Metric: React.FC<{ value: React.ReactNode; label: string; now: number; before: number }> = ({ value, label, now, before }) => (
  <div className="min-w-0">
    <div className="og-title3 og-num truncate">{value}</div>
    <div className="og-cap og-l2">{label}</div>
    <Delta now={now} before={before} />
  </div>
);

export const ReportView: React.FC<{ onOpenSession: (s: WorkoutSession) => void; refreshKey: unknown }> = ({ onOpenSession, refreshKey }) => {
  const today = localIso();
  const [period, setPeriod] = useState<"month" | "year">("month");
  const [key, setKey] = useState(today.slice(0, 7));
  const [data, setData] = useState<WorkoutReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = useSessionLookup(onOpenSession, refreshKey);

  useEffect(() => {
    let alive = true;
    setError(null);
    api
      .getWorkoutReport(period, key)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message || String(e)));
    return () => {
      alive = false;
    };
  }, [period, key, refreshKey]);

  const switchTo = (p: "month" | "year") => {
    setPeriod(p);
    setKey(p === "month" ? today.slice(0, 7) : today.slice(0, 4));
  };
  const move = (delta: number) => {
    if (period === "year") return setKey(String(Number(key) + delta));
    const idx = Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1 + delta;
    setKey(`${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`);
  };
  const atEnd = period === "month" ? key >= today.slice(0, 7) : key >= today.slice(0, 4);
  const prevLabel = period === "month" ? "mês anterior" : "ano anterior";
  const muscles = useMemo(() => Object.entries(data?.muscle_sets || {}), [data]);
  const maxMuscle = Math.max(1, ...muscles.map(([, v]) => v));

  return (
    <div className="pb-28">
      <div className="px-4 pt-4">
        <div className="og-seg">
          <button className={period === "month" ? "on" : ""} onClick={() => switchTo("month")}>
            Mensal
          </button>
          <button className={period === "year" ? "on" : ""} onClick={() => switchTo("year")}>
            Retrospectiva do ano
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 mt-3">
          <button className="og-icon-btn" onClick={() => move(-1)} aria-label="Período anterior">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="text-center">
            <div className="og-title3">{data ? cap(data.label) : "…"}</div>
            {data?.in_progress && <span className="og-badge acc mt-1">em andamento</span>}
          </div>
          <button className="og-icon-btn" onClick={() => move(1)} aria-label="Próximo período" disabled={atEnd}>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
      {error && <p className="og-foot og-red px-4 mt-3">{error}</p>}

      {data && data.workouts === 0 ? (
        <div className="px-4 mt-4">
          <div className="og-card og-foot og-l2 text-center">Nenhum treino neste período.</div>
        </div>
      ) : (
        data && (
          <>
            <div className="px-4 mt-4">
              <div className="og-card grid grid-cols-3 gap-x-3 gap-y-4">
                <Metric value={data.workouts} label="treinos" now={data.workouts} before={data.previous.workouts} />
                <Metric value={`${fmtNum(data.volume_kg)} kg`} label="volume" now={data.volume_kg} before={data.previous.volume_kg} />
                <Metric value={data.sets} label="séries" now={data.sets} before={data.previous.sets} />
                <Metric value={`${(Math.round(data.duration_min / 6) / 10).toLocaleString("pt-BR")} h`} label="treinando" now={data.duration_min} before={data.previous.duration_min} />
                <Metric value={data.active_days} label="dias ativos" now={data.active_days} before={data.previous.active_days} />
                <div className="min-w-0">
                  <div className="og-title3 og-num flex items-center gap-1">
                    {data.week_streak}
                    {data.week_streak > 1 && <Flame className="w-4 h-4 og-orange" />}
                  </div>
                  <div className="og-cap og-l2">semanas seguidas</div>
                </div>
              </div>
              <p className="og-cap og-l3 mt-1.5 px-1">Porcentagens em relação ao {prevLabel}.</p>
            </div>

            {period === "year" && (data.best_month || data.favorite_exercise) && (
              <div className="px-4 mt-3 grid grid-cols-2 gap-2">
                {data.best_month && (
                  <div className="og-card">
                    <div className="og-cap og-l2">Mês mais forte</div>
                    <div className="og-callout og-semibold mt-0.5">{cap(data.best_month.label)}</div>
                    <div className="og-cap og-l2">{data.best_month.workouts} treinos</div>
                  </div>
                )}
                {data.favorite_exercise && (
                  <div className="og-card">
                    <div className="og-cap og-l2">Exercício favorito</div>
                    <div className="og-callout og-semibold mt-0.5 line-clamp-2">{data.favorite_exercise.exercise_name}</div>
                    <div className="og-cap og-l2">{data.favorite_exercise.sets} séries</div>
                  </div>
                )}
              </div>
            )}

            <SectionHeader title={period === "month" ? "Treinos por semana" : "Treinos por mês"} />
            <div className="px-4">
              <div className="og-card">
                <Bars
                  data={data.series.map((s) => ({
                    label: period === "month" ? formatDay(s.key) : cap(MONTHS[Number(s.key.slice(5, 7)) - 1]).slice(0, 3),
                    value: s.workouts,
                    hint: period === "month" ? `Semana de ${formatDay(s.key)} · ${fmtNum(s.volume_kg)} kg` : `${cap(MONTHS[Number(s.key.slice(5, 7)) - 1])} · ${fmtNum(s.volume_kg)} kg`,
                  }))}
                  highlightLast={false}
                  format={(v) => `${v} treino${v === 1 ? "" : "s"}`}
                />
              </div>
            </div>

            <SectionHeader title={`Recordes (${data.pr_count})`} />
            <div className="px-4">
              {data.prs.length === 0 ? (
                <div className="og-card og-foot og-l2">Nenhum recorde novo neste período.</div>
              ) : (
                <div className="og-list">
                  {[...data.prs].reverse().slice(0, 12).map((pr, i) => (
                    <button key={i} type="button" className="og-row" onClick={() => open(pr.session_id)}>
                      <Trophy className="w-4 h-4 og-orange shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="og-subhead truncate">{pr.exercise_name}</div>
                        <div className="og-cap og-l2">
                          {formatDay(pr.date)} · {pr.kind === "carga" ? "maior carga" : "1RM estimado"} · antes {fmtKg(pr.previous)}
                        </div>
                      </div>
                      <span className="og-subhead og-semibold og-num shrink-0">{fmtKg(pr.value)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {data.top_exercises.length > 0 && (
              <>
                <SectionHeader title="Mais treinados" />
                <div className="px-4">
                  <div className="og-list">
                    {data.top_exercises.map((e, i) => (
                      <div key={e.exercise_name} className="og-row">
                        <span className="og-foot og-l3 og-num w-4 shrink-0">{i + 1}</span>
                        <div className="og-subhead truncate flex-1 min-w-0">{e.exercise_name}</div>
                        <span className="og-cap og-l2 og-num shrink-0">
                          {e.sets} séries · {fmtNum(e.volume_kg)} kg
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            {muscles.length > 0 && (
              <>
                <SectionHeader title="Séries por músculo" />
                <div className="px-4">
                  <div className="og-card">
                    {muscles.map(([mg, sets]) => (
                      <HBar
                        key={mg}
                        label={
                          <>
                            <MuscleDot group={mg} /> {mg}
                          </>
                        }
                        value={sets}
                        max={maxMuscle}
                        color={MUSCLE_COLOR[mg] || "var(--acc)"}
                        right={`${sets} séries`}
                      />
                    ))}
                  </div>
                </div>
              </>
            )}

            {data.best_session && (
              <>
                <SectionHeader title="Treino de maior volume" />
                <div className="px-4">
                  <button type="button" className="og-list og-row w-full" onClick={() => open(data.best_session!.id)}>
                    <div className="min-w-0 flex-1">
                      <div className="og-subhead og-semibold truncate">{data.best_session.title}</div>
                      <div className="og-cap og-l2">{formatDay(data.best_session.date, { day: "numeric", month: "long" })}</div>
                    </div>
                    <span className="og-foot og-num">{fmtNum(data.best_session.volume_kg)} kg</span>
                    <ChevronRight className="w-4 h-4 og-l3 shrink-0" />
                  </button>
                </div>
              </>
            )}
          </>
        )
      )}
    </div>
  );
};

// ---------------------------------------------------------------- recordes do exercício

export const RepRecordsTable: React.FC<{ records: RepRecords }> = ({ records }) => {
  const rows: Array<[string, React.ReactNode]> = [];
  if (records.heaviest) rows.push(["Maior carga", `${fmtKg(records.heaviest.weight_kg)} × ${records.heaviest.reps}`]);
  if (records.best_1rm) rows.push(["Melhor 1RM estimado", fmtKg(records.best_1rm.value)]);
  if (records.best_set_volume) rows.push(["Melhor série (carga × reps)", `${fmtNum(records.best_set_volume.value)} kg`]);
  if (records.best_session_volume) rows.push(["Maior volume num treino", `${fmtNum(records.best_session_volume.value)} kg`]);
  if (records.most_reps) rows.push(["Mais repetições", `${records.most_reps.reps} reps com ${fmtKg(records.most_reps.weight_kg)}`]);
  if (!rows.length) return null;
  return (
    <div className="space-y-3">
      <div className="og-list" style={{ background: "var(--surface-2)" }}>
        {rows.map(([label, value]) => (
          <div key={label} className="og-row" style={{ padding: "9px 12px", minHeight: 0 }}>
            <span className="og-foot og-l2 flex-1">{label}</span>
            <span className="og-foot og-semibold og-num">{value}</span>
          </div>
        ))}
      </div>
      {records.by_reps.length > 0 && (
        <div>
          <div className="og-label">Maior carga por número de repetições</div>
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {records.by_reps.map((r) => (
              <div key={r.reps} className="rounded-[10px] px-2.5 py-2" style={{ background: "var(--surface-2)" }} title={`${formatDay(r.date)}: ${r.actual_reps} reps`}>
                <div className="og-cap og-l2">{r.reps} {r.reps === 1 ? "rep" : "reps"}</div>
                <div className="og-subhead og-semibold og-num">{fmtKg(r.weight_kg)}</div>
              </div>
            ))}
          </div>
          <p className="og-cap og-l3 mt-1.5">Carga mais alta feita com pelo menos esse número de repetições.</p>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------- importar e exportar

export const DataCard: React.FC<{ onImported: () => Promise<void> }> = ({ onImported }) => {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<HevyImportResult | null>(null);
  const [done, setDone] = useState<HevyImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    setDone(null);
    setError(null);
    setBusy(true);
    try {
      setPreview(await api.importHevy(f, true));
    } catch (e: any) {
      setPreview(null);
      setError(e.message || String(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const confirm = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      setDone(await api.importHevy(file, false));
      await onImported();
    } catch (e: any) {
      setError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    setFile(null);
    setPreview(null);
    setDone(null);
    setError(null);
  };
  const r = done || preview;

  return (
    <>
      <SectionHeader title="Seus dados" />
      <div className="px-4">
        <div className="og-card space-y-3">
          <p className="og-foot og-l2">
            Traga seu histórico do Hevy: nas configurações do Hevy, use a opção de exportar os treinos em CSV e escolha o
            arquivo aqui. Antes de gravar, o app mostra o que vai entrar. Treinos já importados não entram de novo.
          </p>
          <input ref={input} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          <div className="grid grid-cols-2 gap-2">
            <button className="og-btn tint" disabled={busy} onClick={() => input.current?.click()}>
              <Upload className="w-4 h-4" /> {busy && !preview ? "Lendo..." : "Importar do Hevy"}
            </button>
            <button
              className="og-btn gray"
              onClick={() => api.downloadWorkoutsCsv().catch((e) => setError(e.message || String(e)))}
            >
              <Download className="w-4 h-4" /> Exportar CSV
            </button>
          </div>
          {error && !file && <p className="og-foot og-red">{error}</p>}
        </div>
      </div>

      {file && (r || error) && (
        <Sheet title={done ? "Importação concluída" : "Importar do Hevy"} onClose={close}>
          {error && <p className="og-foot og-red mb-3">{error}</p>}
          {r && (
            <div className="space-y-3">
              <div className="og-card grid grid-cols-3 gap-3 text-center" style={{ background: "var(--surface)" }}>
                <div>
                  <div className="og-title3 og-num">{done ? done.new_workouts : r.new_workouts}</div>
                  <div className="og-cap og-l2">{done ? "importados" : "treinos novos"}</div>
                </div>
                <div>
                  <div className="og-title3 og-num">{r.already_imported}</div>
                  <div className="og-cap og-l2">já estavam</div>
                </div>
                <div>
                  <div className="og-title3 og-num">{r.exercises_matched}</div>
                  <div className="og-cap og-l2">exercícios ligados</div>
                </div>
              </div>
              {r.first_date && (
                <p className="og-foot og-l2">
                  Treinos de {formatDay(r.first_date, { day: "2-digit", month: "short", year: "numeric" })} a{" "}
                  {formatDay(r.last_date!, { day: "2-digit", month: "short", year: "numeric" })}.
                </p>
              )}
              {r.unmapped_exercises.length > 0 && (
                <div className="og-foot">
                  <div className="og-l2">
                    {r.unmapped_exercises.length} exercícios não existem na sua biblioteca e entram com o nome original:
                  </div>
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {r.unmapped_exercises.slice(0, 20).map((n) => (
                      <span key={n} className="og-badge">
                        {n}
                      </span>
                    ))}
                    {r.unmapped_exercises.length > 20 && <span className="og-badge">+{r.unmapped_exercises.length - 20}</span>}
                  </div>
                </div>
              )}
              {r.warnings.map((w) => (
                <p key={w} className="og-cap og-orange">
                  {w}
                </p>
              ))}
              {done ? (
                <button className="og-btn full" onClick={close}>
                  Concluir
                </button>
              ) : (
                <button className="og-btn full glow" disabled={busy || r.new_workouts === 0} onClick={confirm}>
                  {busy ? "Importando..." : r.new_workouts === 0 ? "Nada novo para importar" : `Importar ${r.new_workouts} treinos`}
                </button>
              )}
            </div>
          )}
        </Sheet>
      )}
    </>
  );
};

