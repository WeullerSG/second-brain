package br.com.weuller.secondbrain;

import android.app.admin.DeviceAdminReceiver;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;

/**
 * Bloqueio da tela no fim do timer de sono, pela permissão "administrador do dispositivo"
 * com uma única política: bloquear a tela. (Não usa Acessibilidade: o Play Protect barra a
 * instalação de apps de fora da loja que declaram esse serviço.)
 */
public class SleepLock extends DeviceAdminReceiver {

    static ComponentName component(Context c) {
        return new ComponentName(c, SleepLock.class);
    }

    private static DevicePolicyManager manager(Context c) {
        return (DevicePolicyManager) c.getSystemService(Context.DEVICE_POLICY_SERVICE);
    }

    /** O usuário já autorizou o bloqueio? */
    static boolean isEnabled(Context c) {
        DevicePolicyManager dpm = manager(c);
        return dpm != null && dpm.isAdminActive(component(c));
    }

    /** Bloqueia a tela agora. Falso se a permissão não foi dada. */
    static boolean lockNow(Context c) {
        if (!isEnabled(c)) return false;
        try {
            manager(c).lockNow();
            return true;
        } catch (SecurityException e) {
            return false;
        }
    }

    /** Retira a permissão (necessário antes de desinstalar o app). */
    static void disable(Context c) {
        if (isEnabled(c)) manager(c).removeActiveAdmin(component(c));
    }
}
