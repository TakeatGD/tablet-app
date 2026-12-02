package com.takeat;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

/**
 * Proteção desligada pela tela oculta, até alguém religar. Mecanismo
 * compartilhado pelo watchdog e pelo kiosk — as duas coisas que um técnico
 * precisa desligar para mexer no aparelho.
 *
 * <p><b>Não tem prazo.</b> Já teve: a suspensão expirava em 15 min e a
 * proteção voltava sozinha. Virou interruptor manual porque o prazo
 * atrapalhava o caso real — manutenção não cabe num relógio, e a proteção
 * voltando no meio dela devolve o problema que o técnico acabou de tirar da
 * frente.
 *
 * <p><b>O preço é real e fica com quem desliga:</b> desligado é desligado,
 * inclusive depois de um reboot e inclusive se a pessoa for embora e
 * esquecer. O estado só aparece no toggle da tela oculta (a faixa de aviso
 * na tela do cliente foi removida em 16/09 por decisão).
 *
 * <p><b>O default é por proteção</b> (kiosk ligado, watchdog desligado), e
 * por isso a chave é tri-estado: ausente = default, {@code true} = alguém
 * desligou, {@code false} = alguém religou. É o que obriga o {@link #resume}
 * a gravar {@code false} em vez de apagar — apagando, religar uma proteção
 * que nasce desligada não teria efeito. Sem conseguir ler, vale o default.
 */
final class ProtectionSuspension {

    private static final String TAG = "ProtectionSuspension";

    private ProtectionSuspension() {}

    private static SharedPreferences prefs(Context context) {
        return context
            .getApplicationContext()
            .getSharedPreferences(LoggingModule.PREFS_NAME, Context.MODE_PRIVATE);
    }

    private static String key(String name) {
        return name + "_suspended";
    }

    /** Chaves da versão com prazo. Limpas junto para não sobrarem no disco
     *  confundindo quem for depurar o estado de um aparelho. */
    private static String legacyUntil(String name) {
        return name + "_suspended_until";
    }

    private static String legacyFrom(String name) {
        return name + "_suspended_from";
    }

    /** Desliga {@code name}. Devolve se conseguiu persistir. */
    static boolean suspend(Context context, String name) {
        try {
            // commit() e não apply(): o estado precisa estar no disco ANTES
            // de o técnico começar a mexer, senão um kill no meio ressuscita
            // a proteção no pior momento.
            boolean ok =
                prefs(context)
                    .edit()
                    .putBoolean(key(name), true)
                    .remove(legacyUntil(name))
                    .remove(legacyFrom(name))
                    .commit();
            Log.w(TAG, name + " DESLIGADO — fica assim até religarem");
            return ok;
        } catch (Throwable t) {
            Log.e(TAG, name + ": nao consegui persistir o desligamento: " + t);
            return false;
        }
    }

    /** Religa {@code name}. */
    static void resume(Context context, String name) {
        try {
            prefs(context)
                .edit()
                .putBoolean(key(name), false)
                .remove(legacyUntil(name))
                .remove(legacyFrom(name))
                .commit();
            Log.i(TAG, name + " religado");
        } catch (Throwable t) {
            Log.e(TAG, name + ": nao consegui limpar o desligamento: " + t);
        }
    }

    /** Proteção que nasce LIGADA (kiosk). */
    static boolean isSuspended(Context context, String name) {
        return isSuspended(context, name, false);
    }

    /** @param defaultSuspended estado de quem nunca tocou no interruptor. */
    static boolean isSuspended(
        Context context, String name, boolean defaultSuspended) {
        try {
            return prefs(context).getBoolean(key(name), defaultSuspended);
        } catch (Throwable t) {
            return defaultSuspended;
        }
    }
}
