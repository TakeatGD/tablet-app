package com.takeat;

import android.content.Context;

/**
 * Watchdog desligado pela tela oculta. O mecanismo (persistência,
 * fail-closed) mora no {@link ProtectionSuspension}, compartilhado com o
 * kiosk — esta classe é só o nome e o porquê.
 *
 * <p><b>Por que existe.</b> O watchdog relança a MainActivity 10s depois de
 * ela perder o foco. Isso é o que mantém o totem de pé sozinho — e é também
 * o que impede um técnico de fazer QUALQUER coisa no aparelho: abriu as
 * Configurações para trocar o Wi-Fi, dez segundos depois o totem puxa a tela
 * de volta. O watchdog é um improviso para o caso de não haver kiosk; quando
 * alguém com a senha está na frente do aparelho, ele atrapalha mais do que
 * protege.
 *
 * <p><b>Desliga os TRÊS vigias</b>, não um: foreground/relaunch, probe de
 * ANR da main e o heartbeat do JS. Meio desligado seria pior que nada — o
 * técnico continuaria levando restart de processo no meio da manutenção, e
 * teria que adivinhar qual dos três disparou.
 *
 * <p><b>Nasce DESLIGADO (21/09);</b> quem liga é o operador, pela tela
 * oculta. O auto-restart do rc −12 NÃO depende disto: quem dispara é o
 * {@code FiservSitefModule}, direto no {@link LibStuckRestart}.
 */
final class WatchdogSuspension {

    /** Nome da chave no SharedPreferences — não renomear sem migração: um
     *  watchdog desligado em campo voltaria a valer sem ninguém pedir
     *  (fail-closed, mas surpreende quem estava no meio da manutenção). */
    private static final String NAME = "watchdog";

    /** Estado de quem nunca tocou no interruptor — inclusive a frota já em
     *  campo, que atualiza sem a chave gravada. */
    private static final boolean DEFAULT_SUSPENDED = true;

    private WatchdogSuspension() {}

    static boolean suspend(Context context) {
        return ProtectionSuspension.suspend(context, NAME);
    }

    static void resume(Context context) {
        ProtectionSuspension.resume(context, NAME);
    }

    static boolean isSuspended(Context context) {
        return ProtectionSuspension.isSuspended(
            context, NAME, DEFAULT_SUSPENDED);
    }
}
