package com.takeat;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * H5 (plano watchdog-admin-rc12): auto-restart do PROCESSO quando a
 * CliSiTef fica presa em {@code LIB_STUCK} — configure devolvendo −12
 * mesmo após o resgate (closePinPad → disconnectSitef → abort).
 *
 * <p>A bancada de 20/08 provou que o resgate em processo NÃO recupera o
 * −12 real: o {@code closePinPad} bloqueia no MESMO USB congelado da
 * PPC930 e o TEF fica morto até reiniciar o app. Reiniciar o processo
 * recupera 100% (PID novo → configure rc=0). Num kiosk 24/7 sem operador
 * o restart precisa ser automático — sem ele, um −12 deixa o totem sem
 * TEF até o reload das 04:00 / reboot / visita técnica.
 *
 * <p><b>Mecanismo</b> (ProcessPhoenix-like caseiro, o candidato do plano
 * §3.2 Fase 3/H5): agenda um alarme com {@code PendingIntent.getActivity}
 * pra MainActivity (+{@value #RELAUNCH_DELAY_MS}ms) e mata o processo
 * numa thread daemon após {@code exitDelayMs} — a folga existe pra
 * rejeição {@code LIB_STUCK} atravessar a bridge e o JS logar/degradar a
 * UX antes da morte. O alarme usa {@code set()} INEXATO de propósito:
 * não exige {@code SCHEDULE_EXACT_ALARM} (targetSdk 33) e no K2 (API 25)
 * dispara pontual; se atrasar, o {@link KeepAliveService} START_STICKY é
 * o fallback — o Android o ressuscita após a morte do processo e o
 * watchdog dele relança a MainActivity (mesma malha que já cobre o
 * {@code System.exit(1)} do {@link NativeCrashHandler}).
 *
 * <p><b>Guarda anti-loop</b>: histórico de restarts persistido em
 * SharedPreferences ({@code commit()} síncrono — o processo morre em
 * seguida). No máximo {@value #MAX_RESTARTS_PER_WINDOW} restarts por
 * janela de {@value #WINDOW_MS}ms; estourou → NÃO reinicia e retorna
 * false: o caller fica na degradação limpa já existente (reject
 * {@code LIB_STUCK} → {@code service_unavailable} → "sistema
 * temporariamente instável", garantida pelo d#1).
 *
 * <p><b>Dinheiro</b>: quem decide chamar aqui é o módulo, e só com
 * {@code pendingConfirmation == false} (sem fase 2 em aberto NESTE
 * processo). O journal TS persiste cada venda ANTES do TEF
 * (journal.ts: "grava antes de acionar") e o recovery de boot resolve
 * qualquer pendência (started/approved → estorno; reported → confirma) —
 * morrer aqui nunca perde nem duplica cobrança.
 */
final class LibStuckRestart {
  private static final String TAG = "LibStuckRestart";

  // Prefs próprio (não o "TakeAtApp" do LoggingModule: aquele nome é
  // contrato com o NativeCrashHandler — não misturar).
  static final String PREFS_NAME = "totem_libstuck_restart";
  static final String KEY_HISTORY = "restart_history";

  /** Máximo de restarts automáticos dentro da janela. */
  static final int MAX_RESTARTS_PER_WINDOW = 2;
  /** Janela do contador anti-loop (LIB_STUCK reincidindo logo após um
   *  restart = problema que restart não cura; parar de insistir). */
  static final long WINDOW_MS = 30 * 60_000L;
  /** Alarme de relançamento da MainActivity (relativo a agora). */
  static final long RELAUNCH_DELAY_MS = 2_000L;
  /** Folga antes de matar o processo: a rejeição LIB_STUCK precisa
   *  atravessar a bridge e o JS logar (fileLogger) a degradação. */
  static final long EXIT_DELAY_MS = 2_500L;

  private static final int RELAUNCH_REQUEST_CODE = 4212;

  /** Seams de teste (package-private): o default MATA o processo —
   *  killProcess não roda shutdown hooks (uma thread nativa presa no USB
   *  não pode segurar a morte); o exit(10) é fallback teórico. */
  static volatile Runnable exitProcess = () -> {
    android.os.Process.killProcess(android.os.Process.myPid());
    System.exit(10);
  };

  static volatile long exitDelayMs = EXIT_DELAY_MS;

  private LibStuckRestart() {}

  /**
   * Pede o restart do processo por LIB_STUCK. Retorna true se o restart
   * foi agendado (o processo VAI morrer em ~{@code exitDelayMs}ms);
   * false se a guarda anti-loop suprimiu ou algo falhou — nesses casos o
   * caller segue na degradação limpa existente. Nunca lança.
   */
  static synchronized boolean requestRestart(Context context, String reason) {
    return requestRestart(context, reason, "libstuck_restart",
        "CliSiTef presa (LIB_STUCK) — auto-restart H5");
  }

  /** Sem campos extras — mantém a assinatura de 4 argumentos de quem já
   *  chamava antes do bundle estruturado existir. */
  static synchronized boolean requestRestart(Context context, String reason,
      String logType, String logMessage) {
    return requestRestart(context, reason, logType, logMessage,
        Collections.emptyMap());
  }

  /**
   * Variante com tipo/mensagem de log remoto próprios — usada pelo
   * watchdog do {@link KeepAliveService} (main presa / JS-wedge, P1
   * 09/09) para reusar a MESMA malha de restart (alarme de relaunch +
   * kill) e o MESMO orçamento anti-loop ({@value #MAX_RESTARTS_PER_WINDOW}
   * restarts/{@value #WINDOW_MS}ms SOMANDO todas as causas — dois
   * mecanismos de restart independentes poderiam se revezar num loop).
   * Mecânica e guardas idênticas à de 2 argumentos.
   */
  static synchronized boolean requestRestart(Context context, String reason,
      String logType, String logMessage, Map<String, Object> extras) {
    try {
      Context app = context.getApplicationContext();
      SharedPreferences prefs =
          app.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
      long now = System.currentTimeMillis();
      List<Long> history =
          pruneWindow(parseHistory(prefs.getString(KEY_HISTORY, "")), now);
      if (history.size() >= MAX_RESTARTS_PER_WINDOW) {
        Log.e(TAG, "restart SUPRIMIDO (" + reason + "): "
            + history.size() + " restart(s) nos ultimos " + WINDOW_MS
            + "ms — LIB_STUCK reincidente que restart nao cura; ficando "
            + "na degradacao limpa (service_unavailable)");
        sendRemoteLog(logType + "_suppressed", logMessage, reason,
            history.size(), extras);
        return false;
      }
      history.add(now);
      // commit() síncrono: o processo morre já já — apply() perderia o
      // contador e o anti-loop viraria loop.
      prefs.edit().putString(KEY_HISTORY, serialize(history)).commit();
      Log.e(TAG, "REINICIANDO o processo (H5, " + reason + ") — restart "
          + history.size() + "/" + MAX_RESTARTS_PER_WINDOW
          + " na janela de " + WINDOW_MS + "ms; alarme de relaunch em "
          + RELAUNCH_DELAY_MS + "ms, exit em " + exitDelayMs + "ms");
      sendRemoteLog(logType, logMessage, reason, history.size(), extras);
      scheduleRelaunch(app);
      scheduleExit();
      return true;
    } catch (Throwable t) {
      // Best-effort: falha do restart nunca pode piorar o estado — o
      // reject LIB_STUCK já saiu e a UX degradada segue de pé.
      Log.e(TAG, "requestRestart falhou: " + t.getMessage());
      return false;
    }
  }

  /** Mantém só os timestamps dentro da janela (ordem preservada). */
  static List<Long> pruneWindow(List<Long> history, long now) {
    List<Long> out = new ArrayList<>();
    for (Long at : history) {
      if (at != null && now - at < WINDOW_MS) {
        out.add(at);
      }
    }
    return out;
  }

  /** CSV de epoch-ms → lista; entrada suja (prefs corrompido) vira lista
   *  vazia — na dúvida o restart RODA (o anti-loop protege loop, não
   *  primeira ocorrência). */
  static List<Long> parseHistory(String raw) {
    List<Long> out = new ArrayList<>();
    if (raw == null || raw.isEmpty()) {
      return out;
    }
    for (String part : raw.split(",")) {
      try {
        out.add(Long.parseLong(part.trim()));
      } catch (NumberFormatException ignored) {
      }
    }
    return out;
  }

  static String serialize(List<Long> history) {
    StringBuilder sb = new StringBuilder();
    for (Long at : history) {
      if (sb.length() > 0) {
        sb.append(',');
      }
      sb.append(at);
    }
    return sb.toString();
  }

  private static void scheduleRelaunch(Context app) {
    Intent intent = new Intent(app, MainActivity.class);
    intent.addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
    int flags = PendingIntent.FLAG_CANCEL_CURRENT;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      flags |= PendingIntent.FLAG_IMMUTABLE;
    }
    PendingIntent pi = PendingIntent.getActivity(
        app, RELAUNCH_REQUEST_CODE, intent, flags);
    AlarmManager am =
        (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
    if (am == null) {
      // Sem AlarmManager (nunca no device): sobra o KeepAliveService
      // STICKY como único relançador — ainda recupera, só mais lento.
      Log.w(TAG, "AlarmManager indisponivel — relaunch fica por conta "
          + "do KeepAliveService STICKY");
      return;
    }
    am.set(AlarmManager.RTC_WAKEUP,
        System.currentTimeMillis() + RELAUNCH_DELAY_MS, pi);
  }

  private static void scheduleExit() {
    Thread t = new Thread(() -> {
      try {
        Thread.sleep(exitDelayMs);
      } catch (InterruptedException ignored) {
      }
      Log.e(TAG, "exit do processo agora (H5)");
      exitProcess.run();
    }, "LibStuckRestartExit");
    t.setDaemon(true);
    t.start();
  }

  /** Log remoto best-effort (LoggingModule pode estar sem token — vira
   *  skip silencioso; o Log.e acima é a evidência garantida no logcat/
   *  fileLogger via crash do processo não — via adb logcat). */
  private static void sendRemoteLog(String type, String message,
      String reason, int count, Map<String, Object> extras) {
    try {
      JSONObject bundle = new JSONObject();
      bundle.put("reason", reason);
      bundle.put("restartsInWindow", count);
      bundle.put("windowMs", WINDOW_MS);
      // O `reason` continua sendo a frase legível; os extras são os MESMOS
      // valores em campo próprio. Sem isto, "ha 63000ms" fica preso dentro
      // de uma string e não dá pra filtrar nem agrupar.
      if (extras != null) {
        for (Map.Entry<String, Object> e : extras.entrySet()) {
          bundle.put(e.getKey(), e.getValue());
        }
      }
      LoggingModule.sendLogStatic(type, bundle.toString(), message);
    } catch (Throwable t) {
      Log.w(TAG, "log remoto falhou: " + t.getMessage());
    }
  }
}
