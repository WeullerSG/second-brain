package br.com.weuller.secondbrain;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;

/** Recebe o alarme do timer de sono e os botões da notificação. */
public class SleepTimerReceiver extends BroadcastReceiver {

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
            if (!SleepLock.isEnabled(app)) {
                SleepTimer.showResult(app, "A música foi pausada, mas a tela não foi bloqueada: autorize o bloqueio no Timer de sono do app.");
                return;
            }
            // Dá um instante para o player pausar antes de bloquear
            PendingResult pending = goAsync();
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                if (!SleepLock.lockNow(app)) {
                    SleepTimer.showResult(app, "A música foi pausada, mas não consegui bloquear a tela desta vez.");
                }
                pending.finish();
            }, 700);
        }
    }
}
