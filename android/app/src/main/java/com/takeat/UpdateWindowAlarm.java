package com.takeat;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;
import android.util.Log;

import java.util.Calendar;
import java.util.TimeZone;

/**
 * Janela diária do update (04:00–06:00) por alarme do sistema. Timer do JS
 * não serve: o RN pausa os timers com a activity pausada (tela apagada) e a
 * consulta ficaria para quando alguém acendesse a tela, com cliente na mesa.
 *
 * <p>Alarme inexato com permissão de rodar no Doze, sem pedir alarme exato
 * (negado por padrão no Android 14). Como o sistema pode atrasar um alarme
 * inexato em até 3/4 da distância, nenhum salto passa de uma hora: o último
 * cai no máximo 45 min depois das 04:00, dentro da janela. Cada disparo
 * dentro da janela avisa o JS, que só consulta se a janela ainda não teve
 * resposta do backend — os disparos seguintes viram re-tentativa.
 */
public class UpdateWindowAlarm extends BroadcastReceiver {

  static final String EVENT = "AppUpdateWindow";
  static final int WINDOW_START_HOUR = 4;
  static final int WINDOW_END_HOUR = 6;
  static final long MAX_HOP_MS = 60 * 60 * 1000L;
  /** Teto do wake lock: download + conferência + commit da sessão. */
  static final long WAKE_LOCK_MS = 10 * 60 * 1000L;
  private static final int REQUEST_CODE = 4004;
  private static final String TAG = "UpdateWindow";

  private static PowerManager.WakeLock sWakeLock;

  static long nextWindowStart(long nowMs, TimeZone tz) {
    Calendar c = Calendar.getInstance(tz);
    c.setTimeInMillis(nowMs);
    c.set(Calendar.HOUR_OF_DAY, WINDOW_START_HOUR);
    c.set(Calendar.MINUTE, 0);
    c.set(Calendar.SECOND, 0);
    c.set(Calendar.MILLISECOND, 0);
    if (c.getTimeInMillis() <= nowMs) {
      c.add(Calendar.DAY_OF_YEAR, 1);
    }
    return c.getTimeInMillis();
  }

  static long nextAlarmAt(long nowMs, TimeZone tz) {
    return Math.min(nextWindowStart(nowMs, tz), nowMs + MAX_HOP_MS);
  }

  static boolean isWindowOpen(long nowMs, TimeZone tz) {
    Calendar c = Calendar.getInstance(tz);
    c.setTimeInMillis(nowMs);
    int hour = c.get(Calendar.HOUR_OF_DAY);
    return hour >= WINDOW_START_HOUR && hour < WINDOW_END_HOUR;
  }

  static void schedule(Context context) {
    try {
      AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
      if (am == null) {
        return;
      }
      Intent intent = new Intent(context, UpdateWindowAlarm.class);
      PendingIntent pi = PendingIntent.getBroadcast(
          context, REQUEST_CODE, intent,
          PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
      am.setAndAllowWhileIdle(
          AlarmManager.RTC_WAKEUP,
          nextAlarmAt(System.currentTimeMillis(), TimeZone.getDefault()),
          pi);
    } catch (Exception e) {
      Log.w(TAG, "não agendou a janela do update", e);
    }
  }

  @Override
  public void onReceive(Context context, Intent intent) {
    schedule(context);
    if (!isWindowOpen(System.currentTimeMillis(), TimeZone.getDefault())) {
      return;
    }
    acquireWakeLock(context);
    if (!AppUpdateModule.emitUpdateWindow()) {
      releaseWakeLock();
    }
  }

  private static synchronized void acquireWakeLock(Context context) {
    try {
      if (sWakeLock == null) {
        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        if (pm == null) {
          return;
        }
        sWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "takeat:update-window");
        sWakeLock.setReferenceCounted(false);
      }
      sWakeLock.acquire(WAKE_LOCK_MS);
    } catch (Exception e) {
      Log.w(TAG, "sem wake lock na janela do update", e);
    }
  }

  static synchronized void releaseWakeLock() {
    try {
      if (sWakeLock != null && sWakeLock.isHeld()) {
        sWakeLock.release();
      }
    } catch (Exception e) {
      Log.w(TAG, "não soltou o wake lock", e);
    }
  }
}
