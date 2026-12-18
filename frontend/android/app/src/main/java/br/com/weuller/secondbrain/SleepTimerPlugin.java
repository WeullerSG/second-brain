package br.com.weuller.secondbrain;

import android.content.Context;
import android.content.Intent;
import android.app.admin.DevicePolicyManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Ponte do timer de sono para as telas do app. */
@CapacitorPlugin(name = "SleepTimer")
public class SleepTimerPlugin extends Plugin {

    private JSObject state() {
        Context c = getContext().getApplicationContext();
        long end = SleepTimer.endAt(c);
        JSObject out = new JSObject();
        out.put("active", end > 0);
        out.put("endAt", end);
        out.put("pauseMedia", SleepTimer.prefs(c).getBoolean("pauseMedia", true));
        out.put("lock", SleepTimer.prefs(c).getBoolean("lock", true));
        out.put("lockSupported", true);
        out.put("lockEnabled", SleepLock.isEnabled(c));
        return out;
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void start(PluginCall call) {
        Double minutes = call.getDouble("minutes");
        if (minutes == null || minutes < 0.1 || minutes > 720) {
            call.reject("Escolha um tempo entre 1 minuto e 12 horas.");
            return;
        }
        boolean pause = Boolean.TRUE.equals(call.getBoolean("pauseMedia", true));
        boolean lock = Boolean.TRUE.equals(call.getBoolean("lock", true));
        if (!pause && !lock) {
            call.reject("Escolha pausar a mídia, bloquear a tela ou os dois.");
            return;
        }
        SleepTimer.start(getContext().getApplicationContext(), Math.round(minutes * 60_000), pause, lock);
        call.resolve(state());
    }

    @PluginMethod
    public void extend(PluginCall call) {
        SleepTimer.extend(getContext().getApplicationContext());
        call.resolve(state());
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        SleepTimer.cancel(getContext().getApplicationContext());
        call.resolve(state());
    }

    /** Abre a tela do Android que autoriza o app a bloquear a tela. */
    @PluginMethod
    public void openLockSettings(PluginCall call) {
        Intent intent = new Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
            .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, SleepLock.component(getContext()))
            .putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION, "Usado só para bloquear a tela quando o timer de sono termina.");
        getActivity().startActivity(intent);
        call.resolve();
    }

    /** Retira a autorização de bloqueio (precisa ser feito antes de desinstalar o app). */
    @PluginMethod
    public void disableLock(PluginCall call) {
        SleepLock.disable(getContext().getApplicationContext());
        call.resolve(state());
    }
}
