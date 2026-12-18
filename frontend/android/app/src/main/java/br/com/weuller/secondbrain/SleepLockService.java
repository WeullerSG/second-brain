package br.com.weuller.secondbrain;

import android.accessibilityservice.AccessibilityService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.provider.Settings;
import android.view.accessibility.AccessibilityEvent;

/**
 * Serviço de acessibilidade usado só para bloquear a tela no fim do timer de sono
 * (igual ao botão de energia, então a digital continua valendo).
 * Não lê a tela nem recebe eventos de outros apps.
 */
public class SleepLockService extends AccessibilityService {

    private static SleepLockService instance;

    @Override
    protected void onServiceConnected() {
        instance = this;
    }

    @Override
    public boolean onUnbind(android.content.Intent intent) {
        instance = null;
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        instance = null;
        super.onDestroy();
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {}

    @Override
    public void onInterrupt() {}

    /** O bloqueio por acessibilidade existe do Android 9 em diante. */
    public static boolean isSupported() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P;
    }

    /** O usuário ligou o serviço nas configurações de acessibilidade? */
    public static boolean isEnabled(Context context) {
        String enabled = Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (enabled == null) return false;
        String me = new ComponentName(context, SleepLockService.class).flattenToString();
        for (String item : enabled.split(":")) {
            ComponentName name = ComponentName.unflattenFromString(item);
            if (item.equalsIgnoreCase(me) || (name != null && name.equals(new ComponentName(context, SleepLockService.class)))) return true;
        }
        return false;
    }

    /** Bloqueia a tela agora. Falso se o serviço ainda não está ligado ao sistema. */
    public static boolean lockNow() {
        SleepLockService service = instance;
        if (service == null || !isSupported()) return false;
        return service.performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN);
    }
}
