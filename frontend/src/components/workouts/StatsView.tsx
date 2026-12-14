import React, { useEffect, useMemo, useState } from "react";
import { BarChart3, ChevronRight } from "lucide-react";
import { api } from "../../api";
import type { ExerciseProgress, WorkoutSession, WorkoutStats, WorkoutsSummary } from "../../types";
import { BodyHeat } from "./BodyMap";
import { GROUP_MUSCLES } from "./muscles";
import { Bars, HBar, Heatmap, LineChart } from "./charts";
import { CalendarView, DataCard, RepRecordsTable, ReportView } from "./ProgressViews";
import { Empty, MUSCLE_COLOR, MuscleDot, SectionHeader, Stat, fmtKg, fmtNum, formatDay, relativeDay } from "./shared";

type WeekMetric = "volume_kg" | "sets" | "sessions";
type ExMetric = "max_weight_kg" | "est_1rm_kg" | "volume_kg";

export const StatsView: React.FC<{
  stats: WorkoutStats | null;
  summary: WorkoutsSummary | null;
  onOpenSession: (s: WorkoutSession) => void;
  onRefresh: () => Promise<void>;
}> = ({ stats, summary, onOpenSession, onRefresh }) => {
  const [view, setView] = useState<"overview" | "calendar" | "report">("overview");
  const [weekMetric, setWeekMetric] = useState<WeekMetric>("volume_kg");
  const [exMetric, setExMetric] = useState<ExMetric>("max_weight_kg");
  const [muscleRange, setMuscleRange] = useState<"7d" | "28d">("7d");
  const [exercise, setExercise] = useState<string>("");
  const [progress, setProgress] = useState<ExerciseProgress | null>(null);

  useEffect(() => {
    if (!exercise && stats?.exercise_options?.length) setExercise(stats.exercise_options[0].exercise_name);
  }, [stats, exercise]);

  useEffect(() => {
    if (!exercise) return;
    let alive = true;
    api
      .getExerciseProgress(exercise)
      .then((p) => alive && setProgress(p))
      .catch(() => alive && setProgress(null));
    return () => {
      alive = false;
    };
  }, [exercise, summary]);

  const muscles = useMemo(() => {
    const src = muscleRange === "7d" ? stats?.muscle_sets_7d : stats?.muscle_sets_28d;
    const entries = Object.entries(src || {});
    const weekly = muscleRange === "7d" ? entries : entries.map(([k, v]) => [k, Math.round((v / 4) * 10) / 10] as [string, number]);
    return weekly;
  }, [stats, muscleRange]);

  const switcher = (
    <div className="px-4 pt-4">
      <div className="og-seg">
        {(
          [
            ["overview", "Geral"],
            ["calendar", "Calendário"],
            ["report", "Relatórios"],
          ] as const
        ).map(([k, l]) => (
          <button key={k} className={view === k ? "on" : ""} onClick={() => setView(k)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );

  const empty = !stats || stats.total_sessions === 0;
  // O cartão de importação fica sempre na mesma posição: assim o resumo da importação
  // continua aberto quando a tela troca de "sem dados" para "com dados".
  return (
    <div>
      {empty ? (
        <div className="px-4 pt-4">
          <Empty
            icon={<BarChart3 className="w-8 h-8" />}
            title="Sem dados ainda"
            text="Finalize seu primeiro treino, ou importe seu histórico do Hevy abaixo, para ver calendário, relatórios e recordes."
          />
        </div>
      ) : view === "overview" ? (
        overview()
      ) : (
        <div>
          {switcher}
          {view === "calendar" ? (
            <CalendarView onOpenSession={onOpenSession} refreshKey={summary} />
          ) : (
            <ReportView onOpenSession={onOpenSession} refreshKey={summary} />
          )}
        </div>
      )}
      <div className={empty || view === "overview" ? "pb-28" : "hidden"}>
        <DataCard onImported={onRefresh} />
      </div>
    </div>
  );

  // Chamada como função (não como componente) para não recriar a tela a cada render
  function overview() {
    if (!stats) return null;

  const weekFmt = (v: number) => (weekMetric === "volume_kg" ? `${fmtNum(v)} kg` : weekMetric === "sets" ? `${v} séries` : `${v} treinos`);
  const exUnit = exMetric === "volume_kg" ? "kg vol." : "kg";

  return (
    <div>
      {switcher}
      <div className="px-4 pt-3">
        <div className="og-card grid grid-cols-3 gap-3">
          <Stat value={stats.total_sessions} label="treinos" />
          <Stat value={`${fmtNum(stats.lifetime_volume_kg / 1000)} t`} label="volume total" />
          <Stat value={`${stats.avg_duration_min}′`} label="duração média" />
        </div>
      </div>

      <SectionHeader title="Atividade" />
      <div className="px-4">
        <div className="og-card">
          <Heatmap values={stats.heatmap} />
        </div>
      </div>

      <SectionHeader title="Por semana" />
      <div className="px-4">
        <div className="og-card space-y-3">
          <div className="og-seg">
            {(
              [
                ["volume_kg", "Volume"],
                ["sets", "Séries"],
                ["sessions", "Treinos"],
              ] as Array<[WeekMetric, string]>
            ).map(([k, l]) => (
              <button key={k} className={weekMetric === k ? "on" : ""} onClick={() => setWeekMetric(k)}>
                {l}
              </button>
            ))}
          </div>
          <Bars
            data={stats.weekly.map((w) => ({
              label: formatDay(w.week_start),
              value: w[weekMetric],
              hint: `Semana de ${formatDay(w.week_start)}`,
            }))}
            format={weekFmt}
          />
        </div>
      </div>

      <SectionHeader title="Evolução por exercício" />
      <div className="px-4">
        <div className="og-card space-y-3">
          <select className="og-select" value={exercise} onChange={(e) => setExercise(e.target.value)} aria-label="Exercício">
            {stats.exercise_options.map((o) => (
              <option key={o.exercise_name} value={o.exercise_name}>
                {o.exercise_name} ({o.times_trained}×)
              </option>
            ))}
          </select>
          <div className="og-seg">
            {(
              [
                ["max_weight_kg", "Carga máx."],
                ["est_1rm_kg", "1RM est."],
                ["volume_kg", "Volume"],
              ] as Array<[ExMetric, string]>
            ).map(([k, l]) => (
              <button key={k} className={exMetric === k ? "on" : ""} onClick={() => setExMetric(k)}>
                {l}
              </button>
            ))}
          </div>
          {progress && progress.points.length > 0 ? (
            <>
              <LineChart
                points={progress.points.map((p) => ({ x: p.date, y: p[exMetric], label: `${formatDay(p.date)} · ${p.best_set || ""}` }))}
                unit={exUnit}
              />
              <div className="grid grid-cols-3 gap-3 pt-1">
                <Stat value={fmtKg(progress.pr_kg)} label="recorde" color="var(--orange)" />
                <Stat value={fmtKg(progress.best_1rm_kg)} label="melhor 1RM" />
                <Stat value={progress.points.length} label="treinos" />
              </div>
              {progress.points.length === 1 && <p className="og-cap og-l2">Treine este exercício mais vezes para ver a curva.</p>}
              {progress.records && (
                <>
                  <div className="og-hair my-1" />
                  <RepRecordsTable records={progress.records} />
                </>
              )}
            </>
          ) : (
            <p className="og-foot og-l2">Sem registros deste exercício.</p>
          )}
        </div>
      </div>

      <SectionHeader
        title="Séries por músculo"
        action={
          <div className="og-seg" style={{ width: 150 }}>
            <button className={muscleRange === "7d" ? "on" : ""} onClick={() => setMuscleRange("7d")}>
              7 dias
            </button>
            <button className={muscleRange === "28d" ? "on" : ""} onClick={() => setMuscleRange("28d")}>
              Média 4 sem.
            </button>
          </div>
        }
      />
      <div className="px-4">
        <div className="og-card">
          {muscles.length === 0 ? (
            <p className="og-foot og-l2">Nenhuma série nesse período.</p>
          ) : (
            muscles.map(([mg, sets]) => (
              <HBar
                key={mg}
                label={
                  <>
                    <MuscleDot group={mg} /> {mg}
                  </>
                }
                value={sets}
                max={20}
                color={MUSCLE_COLOR[mg] || "var(--acc)"}
                right={
                  <span className={sets >= 10 ? "og-green" : undefined}>
                    {sets} séries{muscleRange === "28d" ? "/sem." : ""}
                  </span>
                }
              />
            ))
          )}
          <p className="og-cap og-l3 mt-2">Referência para hipertrofia: 10 a 20 séries por músculo na semana.</p>
        </div>
      </div>

      {stats.recovery.length > 0 && (
        <>
          <SectionHeader title="Recuperação" />
          <div className="px-4">
            <div className="og-card">
              <BodyHeat
                label="Recuperação de cada músculo no corpo"
                fills={stats.recovery.flatMap((r) =>
                  (GROUP_MUSCLES[r.muscle_group] || []).map((m): [string, string] => [
                    m,
                    r.status === "recuperado" ? "var(--green)" : r.status === "recuperando" ? "var(--orange)" : "var(--red)",
                  ])
                )}
              />
              <div className="og-hair my-3" />
              {stats.recovery.map((r) => {
                const color = r.status === "recuperado" ? "var(--green)" : r.status === "recuperando" ? "var(--orange)" : "var(--red)";
                return (
                  <HBar
                    key={r.muscle_group}
                    label={
                      <>
                        <MuscleDot group={r.muscle_group} /> {r.muscle_group}
                      </>
                    }
                    value={r.recovery_pct}
                    max={100}
                    color={color}
                    right={
                      <span style={{ color }}>
                        {r.status} · {r.days_since === 0 ? "hoje" : `${r.days_since}d`}
                      </span>
                    }
                  />
                );
              })}
            </div>
          </div>
        </>
      )}

      <SectionHeader title="Histórico" />
      <div className="px-4">
        <div className="og-list">
          {(summary?.recent_sessions || []).map((s) => (
            <button key={s.id} type="button" className="og-row" onClick={() => onOpenSession(s)}>
              <div className="min-w-0 flex-1">
                <div className="og-subhead og-semibold truncate">{s.title}</div>
                <div className="og-cap og-l2 truncate">
                  {relativeDay(s.session_date)} · {s.muscle_groups || "Geral"}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="og-foot og-num">{fmtNum(s.total_volume_kg)} kg</div>
                <div className="og-cap og-l2">{s.total_sets} séries</div>
              </div>
              <ChevronRight className="w-4 h-4 og-l3 shrink-0" />
            </button>
          ))}
        </div>
        {(summary?.total_sessions || 0) > (summary?.recent_sessions?.length || 0) && (
          <p className="og-cap og-l3 text-center mt-2">
            Mostrando os {summary?.recent_sessions.length} treinos mais recentes. Os outros estão no Calendário.
          </p>
        )}
      </div>
    </div>
  );
  }
};
