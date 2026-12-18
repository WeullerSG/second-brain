import React, { useCallback, useEffect, useState } from "react";
import { Hourglass, Lock, Music, X } from "lucide-react";
import { SleepTimer, ensureSleepTimerNotification, type SleepTimerState } from "../native";

const PRESETS = [15, 30, 45, 60, 90, 120];
const PREF_KEY = "sb_sleep_timer_prefs";

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(s % 60).padStart(2, "0")}`;
};

function loadPrefs(): { minutes: number; pauseMedia: boolean; lock: boolean } {
  try {
    return { minutes: 30, pauseMedia: true, lock: true, ...JSON.parse(localStorage.getItem(PREF_KEY) || "{}") };
  } catch {
    return { minutes: 30, pauseMedia: true, lock: true };
  }
}

/** Tempo que falta no timer de sono, atualizado a cada segundo (null sem timer). */
export function useSleepTimer(enabled: boolean) {
  const [state, setState] = useState<SleepTimerState | null>(null);
  const [now, setNow] = useState(Date.now());
  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      setState(await SleepTimer.status());
    } catch {
      setState(null);
    }
  }, [enabled]);

  useEffect(() => {
    refresh();
    // Voltou para o app (ex.: depois de ligar a acessibilidade): confere de novo
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  useEffect(() => {
    if (!state?.active) return;
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() > state.endAt + 1500) refresh();
    }, 1000);
    return () => clearInterval(t);
  }, [state, refresh]);

  const left = state?.active ? Math.max(0, state.endAt - now) : null;
  return { state, setState, left, refresh };
}

export const SleepTimerSheet: React.FC<{
  timer: ReturnType<typeof useSleepTimer>;
  cardSurface: string;
  inputSurface: string;
  onClose: () => void;
}> = ({ timer, cardSurface, inputSurface, onClose }) => {
  const { state, setState, left } = timer;
  const [prefs, setPrefs] = useState(loadPrefs);
  const [custom, setCustom] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<SleepTimerState>) => {
    setBusy(true);
    setError(null);
    try {
      setState(await fn());
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  const minutes = custom.trim() ? Number(custom.replace(",", ".")) : prefs.minutes;
  const start = async () => {
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 720) {
      setError("Escolha um tempo entre 1 minuto e 12 horas.");
      return;
    }
    const next = { ...prefs, minutes };
    localStorage.setItem(PREF_KEY, JSON.stringify(next));
    await ensureSleepTimerNotification();
    await run(() => SleepTimer.start(next));
  };

  const needsLockSetup = !!state && prefs.lock && state.lockSupported && !state.lockEnabled;
  const chip = (on: boolean) =>
    `px-3 py-2 rounded-lg border text-xs font-bold ${on ? "border-acc bg-acc text-on-acc" : "border-slate-300 dark:border-slate-700"}`;
  const toggle = (on: boolean) =>
    `w-full flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-xs ${on ? "border-acc bg-acc/10" : "border-slate-200 dark:border-slate-700"}`;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-3" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Timer de sono"
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-md max-h-[88dvh] overflow-y-auto rounded-xl border p-5 space-y-4 shadow-2xl ${cardSurface}`}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm flex items-center gap-2">
            <Hourglass className="w-4 h-4 text-acc-ink" /> Timer de sono
          </h3>
          <button type="button" onClick={onClose} aria-label="Fechar" className="text-slate-400 p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        {state?.active && left != null ? (
          <div className="space-y-3 text-center">
            <div className="text-4xl font-bold tabular-nums" role="timer" aria-live="off">
              {clock(left)}
            </div>
            <p className="text-xs text-slate-400">
              {state.pauseMedia && state.lock
                ? "Quando acabar, pausa a música e os vídeos e bloqueia a tela."
                : state.pauseMedia
                ? "Quando acabar, pausa a música e os vídeos."
                : "Quando acabar, bloqueia a tela."}{" "}
              Pode fechar o app: o timer continua.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" disabled={busy} className={chip(false)} onClick={() => run(SleepTimer.extend)}>
                +15 min
              </button>
              <button type="button" disabled={busy} className="px-3 py-2 rounded-lg border border-danger/40 text-danger-ink text-xs font-bold" onClick={() => run(SleepTimer.cancel)}>
                Cancelar timer
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">Daqui a quanto tempo</span>
              <div className="grid grid-cols-3 gap-2">
                {PRESETS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={chip(!custom.trim() && prefs.minutes === m)}
                    onClick={() => {
                      setCustom("");
                      setPrefs((p) => ({ ...p, minutes: m }));
                    }}
                  >
                    {m < 60 ? `${m} min` : `${m / 60} h`.replace(".", ",")}
                  </button>
                ))}
              </div>
              <input
                className={`w-full rounded-lg px-3 py-2 text-xs border ${inputSurface}`}
                inputMode="numeric"
                placeholder="Outro tempo, em minutos"
                aria-label="Outro tempo, em minutos"
                value={custom}
                onChange={(e) => setCustom(e.target.value.replace(/[^\d.,]/g, ""))}
              />
            </div>

            <div className="space-y-2">
              <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">Quando o tempo acabar</span>
              <button type="button" className={toggle(prefs.pauseMedia)} aria-pressed={prefs.pauseMedia} onClick={() => setPrefs((p) => ({ ...p, pauseMedia: !p.pauseMedia }))}>
                <Music className="w-4 h-4 shrink-0" />
                <span>
                  <span className="font-bold block">Pausar música e vídeos</span>
                  <span className="text-slate-400">Spotify, YouTube e outros players param de tocar.</span>
                </span>
              </button>
              {state?.lockSupported !== false && (
                <button type="button" className={toggle(prefs.lock)} aria-pressed={prefs.lock} onClick={() => setPrefs((p) => ({ ...p, lock: !p.lock }))}>
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>
                    <span className="font-bold block">Bloquear a tela</span>
                    <span className="text-slate-400">Ao acordar, o Android pode pedir a senha ou o PIN em vez da digital.</span>
                  </span>
                </button>
              )}
            </div>

            {needsLockSetup && (
              <div className="rounded-lg border border-warn/40 bg-warn/10 p-3 space-y-2 text-xs">
                <p>
                  Para bloquear a tela, o Android pede uma autorização, uma vez só. A única coisa que ela permite é bloquear a tela.
                  Sem ela, o timer só pausa a música e a tela apaga sozinha depois.
                </p>
                <button type="button" className={chip(false)} onClick={() => SleepTimer.openLockSettings()}>
                  Autorizar bloqueio
                </button>
              </div>
            )}

            {state?.lockEnabled && (
              <p className="text-[11px] text-slate-400">
                Bloqueio autorizado. Para desinstalar o app, retire a autorização antes:{" "}
                <button type="button" className="underline font-bold" onClick={() => run(SleepTimer.disableLock)}>
                  retirar
                </button>
                .
              </p>
            )}

            <button
              type="button"
              disabled={busy || (!prefs.pauseMedia && !prefs.lock)}
              className="w-full px-3 py-3 rounded-lg bg-acc text-on-acc text-sm font-bold disabled:opacity-40"
              onClick={start}
            >
              Iniciar timer{Number.isFinite(minutes) && minutes > 0 ? ` de ${minutes} min` : ""}
            </button>
          </div>
        )}
        {error && (
          <p className="text-[11px] text-danger-ink" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
};
