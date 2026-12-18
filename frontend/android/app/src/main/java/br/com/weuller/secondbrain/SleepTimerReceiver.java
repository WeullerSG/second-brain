package br.com.weuller.secondbrain;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;

/** Recebe o alarme do timer de sono e os botões da notificação. */
public class SleepTimerReceiver extends BroadcastReceiver {

    private static final int LOCK_TRIES = 12; // até ~6 s esperando o serviço de bloqueio ligar

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        Context app = context.getApplicationContext();
        if (SleepTimer.ACTION_CANCEL.equals(action)) {
            SleepTimer.cancel(app);
        } else if (SleepTimer.ACTION_EXTEND.equals(action)) {
            SleepTimer.extend(app);
        } else if (SleepTimer.ACTION_FIRE.equals(action)) {
            boolean lock = SleepTimer.fire(app);
            if (!lock) return;
            if (!SleepLockService.isSupported() || !SleepLockService.isEnabled(app)) {
                SleepTimer.showResult(app, "A música foi pausada, mas a tela não foi bloqueada: ligue o bloqueio do Second Brain em Acessibilidade.");
                return;
            }
            // Dá um instante para o player pausar; se o app estava fechado, o serviço leva um pouco para ligar
            PendingResult pending = goAsync();
            tryLock(app, new Handler(Looper.getMainLooper()), pending, 0);
        }
    }

    private static void tryLock(Context app, Handler handler, PendingResult pending, int attempt) {
        handler.postDelayed(() -> {
            if (SleepLockService.lockNow()) {
                pending.finish();
            } else if (attempt + 1 < LOCK_TRIES) {
                tryLock(app, handler, pending, attempt + 1);
            } else {
                SleepTimer.showResult(app, "A música foi pausada, mas não consegui bloquear a tela desta vez.");
                pending.finish();
            }
        }, attempt == 0 ? 700 : 500);
    }
}
