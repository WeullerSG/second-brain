package br.com.weuller.secondbrain;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.SystemClock;
import android.view.KeyEvent;
import androidx.core.app.NotificationCompat;

/**
 * Timer de sono: no horário marcado pausa o que estiver tocando (música, vídeo) e bloqueia a tela.
 * Usa um alarme exato do sistema, então funciona com o app fechado. Enquanto conta, fica uma
 * notificação fixa com o tempo restante e os botões "+15 min" e "Cancelar".
 */
final class SleepTimer {

    static final String ACTION_FIRE = "br.com.weuller.secondbrain.SLEEP_FIRE";
    static final String ACTION_CANCEL = "br.com.weuller.secondbrain.SLEEP_CANCEL";
    static final String ACTION_EXTEND = "br.com.weuller.secondbrain.SLEEP_EXTEND";

    private static final String PREFS = "sleep_timer";
    private static final String CHANNEL = "sleep_timer";
    private static final int NOTIFICATION_ID = 7301;
    private static final int RESULT_ID = 7302;
    private static final long EXTEND_MS = 15 * 60 * 1000L;

    private SleepTimer() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** Horário (relógio do sistema, ms) em que o timer dispara; 0 se não há timer. */
    static long endAt(Context c) {
        long end = prefs(c).getLong("endAt", 0);
        if (end > 0 && end < System.currentTimeMillis() - 60_000) {
            // Alarme perdido (ex.: celular reiniciado): não deixa um timer fantasma
            clear(c);
            return 0;
        }
        return end;
    }

    static void start(Context c, long durationMs, boolean pauseMedia, boolean lock) {
        long end = System.currentTimeMillis() + durationMs;
        prefs(c).edit().putLong("endAt", end).putBoolean("pauseMedia", pauseMedia).putBoolean("lock", lock).apply();
        schedule(c, end);
        showCountdown(c, end);
    }

    static boolean extend(Context c) {
        long end = endAt(c);
        if (end == 0) return false;
        end += EXTEND_MS;
        prefs(c).edit().putLong("endAt", end).apply();
        schedule(c, end);
        showCountdown(c, end);
        return true;
    }

    static void cancel(Context c) {
        AlarmManager alarms = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        alarms.cancel(broadcast(c, ACTION_FIRE));
        clear(c);
    }

    private static void clear(Context c) {
        prefs(c).edit().remove("endAt").apply();
        ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(NOTIFICATION_ID);
    }

    private static PendingIntent broadcast(Context c, String action) {
        Intent intent = new Intent(c, SleepTimerReceiver.class).setAction(action);
        return PendingIntent.getBroadcast(c, action.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void schedule(Context c, long end) {
        AlarmManager alarms = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        PendingIntent fire = broadcast(c, ACTION_FIRE);
        boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms();
        if (exact) {
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, end, fire);
        } else {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, end, fire); // pode atrasar alguns minutos
        }
    }

    private static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Timer de sono", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Contagem do timer de sono");
        channel.setShowBadge(false);
        ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).createNotificationChannel(channel);
    }

    private static NotificationCompat.Builder base(Context c) {
        ensureChannel(c);
        Intent open = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        PendingIntent content = PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_brain)
            .setColor(0xFF84CC16)
            .setContentIntent(content)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOnlyAlertOnce(true);
    }

    private static void showCountdown(Context c, long end) {
        SharedPreferences p = prefs(c);
        boolean pause = p.getBoolean("pauseMedia", true), lock = p.getBoolean("lock", true);
        String what = pause && lock ? "Pausa a música e bloqueia a tela" : pause ? "Pausa a música e os vídeos" : "Bloqueia a tela";
        Notification n = base(c)
            .setContentTitle("Timer de sono")
            .setContentText(what + " quando o tempo acabar")
            .setOngoing(true)
            .setWhen(end)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setChronometerCountDown(true)
            .addAction(0, "+15 min", broadcast(c, ACTION_EXTEND))
            .addAction(0, "Cancelar", broadcast(c, ACTION_CANCEL))
            .build();
        try {
            ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).notify(NOTIFICATION_ID, n);
        } catch (SecurityException ignored) {
            // sem permissão de notificação: o timer funciona mesmo assim
        }
    }

    /** Hora de dormir: pausa a mídia e devolve se deve bloquear a tela em seguida. */
    static boolean fire(Context c) {
        SharedPreferences p = prefs(c);
        boolean pause = p.getBoolean("pauseMedia", true), lock = p.getBoolean("lock", true);
        clear(c);
        if (pause) pauseMedia(c);
        return lock;
    }

    private static void pauseMedia(Context c) {
        AudioManager audio = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        // 1) Mesmo comando do botão "pausar" do fone: o player ativo obedece
        long now = SystemClock.uptimeMillis();
        audio.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PAUSE, 0));
        audio.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_MEDIA_PAUSE, 0));
        // 2) Pede o foco de áudio de vez: o que ainda estiver tocando perde o foco e para
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();
            audio.requestAudioFocus(new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(attrs).build());
        } else {
            audio.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
        }
    }

    /** Aviso curto do que aconteceu (fica na tela de bloqueio para ver de manhã). */
    static void showResult(Context c, String text) {
        Notification n = base(c).setContentTitle("Timer de sono").setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text)).setAutoCancel(true).build();
        try {
            ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).notify(RESULT_ID, n);
        } catch (SecurityException ignored) {}
    }
}
