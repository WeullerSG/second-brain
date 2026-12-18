/**
 * Recursos do celular no app Android (Capacitor). No navegador/PWA tudo aqui é ignorado,
 * então o mesmo código serve para o site e para o APK.
 */
import { Capacitor, registerPlugin } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { getViewAccount } from "./api";
import { formatReminderOffset, getUpcomingReminders } from "./reminders";
import type { ScheduleNotificationItem } from "./types";

export const isNativeApp = Capacitor.isNativePlatform();

const CHANNEL_ID = "lembretes";
const TEST_ID = 1;
/** O Android limita os alarmes por app; os mais próximos entram primeiro. */
const MAX_REMINDERS = 300;
const DAYS_AHEAD = 60;

/** Id numérico fixo para cada aviso: agendar de novo substitui em vez de duplicar. */
function reminderId(stamp: string): number {
  let h = 2166136261;
  for (let i = 0; i < stamp.length; i++) h = Math.imul(h ^ stamp.charCodeAt(i), 16777619);
  return ((h >>> 0) % 2147483000) + 100;
}

function toPermission(display: string): NotificationPermission {
  return display === "granted" ? "granted" : display === "denied" ? "denied" : "default";
}

export async function nativePermission(): Promise<NotificationPermission> {
  return toPermission((await LocalNotifications.checkPermissions()).display);
}

export async function requestNativePermission(): Promise<NotificationPermission> {
  return toPermission((await LocalNotifications.requestPermissions()).display);
}

async function ensureChannel(): Promise<void> {
  await LocalNotifications.createChannel({
    id: CHANNEL_ID,
    name: "Lembretes",
    description: "Aulas, entrevistas e compromissos da agenda",
    importance: 5,
    visibility: 1, // mostra o conteúdo na tela bloqueada
    vibration: true,
  });
}

async function runSync(schedules: ScheduleNotificationItem[]): Promise<void> {
  if ((await nativePermission()) !== "granted") return;
  await ensureChannel();

  const wanted = new Map(
    getUpcomingReminders(schedules, new Date(), DAYS_AHEAD, MAX_REMINDERS).map((r) => {
      const when =
        r.offset === 0 ? `agora, ${r.item.notify_time}` : `${formatReminderOffset(r.offset)}, às ${r.item.notify_time}`;
      const place = r.item.location_or_link ? ` • ${r.item.location_or_link}` : "";
      const body = `${r.item.message} (${when})${place}`;
      const id = reminderId(`${r.item.id}_${r.stamp}`);
      const signature = `${r.fireAt.getTime()}|${r.item.title}|${body}`;
      return [id, { id, title: r.item.title, body, at: r.fireAt, signature }] as const;
    })
  );

  const pending = (await LocalNotifications.getPending()).notifications.filter((n) => n.id !== TEST_ID);
  const unchanged = new Set(
    pending.filter((n) => wanted.get(n.id)?.signature === n.extra?.signature).map((n) => n.id)
  );
  const stale = pending.filter((n) => !unchanged.has(n.id));
  if (stale.length) {
    await LocalNotifications.cancel({ notifications: stale.map((n) => ({ id: n.id })) });
  }

  const fresh = [...wanted.values()].filter((n) => !unchanged.has(n.id));
  if (fresh.length) {
    await LocalNotifications.schedule({
      notifications: fresh.map((n) => ({
        id: n.id,
        title: n.title,
        body: n.body,
        channelId: CHANNEL_ID,
        schedule: { at: n.at, allowWhileIdle: true },
        extra: { signature: n.signature },
      })),
    });
  }
}

let queue: Promise<void> = Promise.resolve();

/** Deixa os avisos agendados no próprio Android: tocam com o app fechado e a tela bloqueada. */
export function syncNativeReminders(schedules: ScheduleNotificationItem[]): void {
  if (!isNativeApp || getViewAccount()) return; // dentro de outra conta, não agenda no seu celular
  queue = queue.then(() => runSync(schedules)).catch((err) => console.error("Erro ao agendar lembretes:", err));
}

/** Ao sair da conta, os lembretes dela não devem continuar aparecendo no aparelho. */
export function clearNativeReminders(): void {
  if (!isNativeApp) return;
  queue = queue
    .then(async () => {
      const { notifications } = await LocalNotifications.getPending();
      if (notifications.length) {
        await LocalNotifications.cancel({ notifications: notifications.map((n) => ({ id: n.id })) });
      }
    })
    .catch((err) => console.error("Erro ao limpar lembretes:", err));
}

/** Teste com 15 s de espera, para dar tempo de bloquear a tela. */
export async function scheduleNativeTest(title: string, body: string): Promise<void> {
  if ((await nativePermission()) !== "granted" && (await requestNativePermission()) !== "granted") {
    throw new Error("Permita as notificações do app nas configurações do celular.");
  }
  await ensureChannel();
  await LocalNotifications.schedule({
    notifications: [
      {
        id: TEST_ID,
        title,
        body,
        channelId: CHANNEL_ID,
        schedule: { at: new Date(Date.now() + 15000), allowWhileIdle: true },
      },
    ],
  });
}

/** Chama `open` quando o usuário toca em um lembrete. Retorna a função que desliga. */
export function onReminderTap(open: () => void): () => void {
  if (!isNativeApp) return () => {};
  const handle = LocalNotifications.addListener("localNotificationActionPerformed", open);
  return () => {
    handle.then((h) => h.remove());
  };
}

// ---------------------------------------------------------------- timer de sono

export interface SleepTimerState {
  active: boolean;
  /** Horário em que dispara (ms desde 1970); 0 sem timer. */
  endAt: number;
  pauseMedia: boolean;
  lock: boolean;
  /** O Android deste celular permite bloquear a tela por app (9 ou mais novo). */
  lockSupported: boolean;
  /** O bloqueio do Second Brain está ligado em Acessibilidade. */
  lockEnabled: boolean;
}

interface SleepTimerPlugin {
  status(): Promise<SleepTimerState>;
  start(options: { minutes: number; pauseMedia: boolean; lock: boolean }): Promise<SleepTimerState>;
  extend(): Promise<SleepTimerState>;
  cancel(): Promise<SleepTimerState>;
  openLockSettings(): Promise<void>;
}

/** Só existe no app Android; no navegador não chame (confira isNativeApp antes). */
export const SleepTimer = registerPlugin<SleepTimerPlugin>("SleepTimer");

/** Pede a permissão de notificação (para mostrar a contagem); o timer funciona mesmo sem ela. */
export async function ensureSleepTimerNotification(): Promise<void> {
  try {
    if ((await LocalNotifications.checkPermissions()).display !== "granted") await LocalNotifications.requestPermissions();
  } catch {
    // sem notificação: segue sem a contagem na barra
  }
}
