package com.takeat;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;

/**
 * Watchdog do totem: foreground service START_STICKY. As decisões vivem no
 * {@link WatchdogCore} (foreground/relaunch + probe da main + heartbeat
 * JS); aqui é só o wiring — e o wiring importa: desde o P1 de 09/09 o
 * vigia roda numa {@link HandlerThread} PRÓPRIA, nunca no main looper.
 * No desenho antigo (Handler no main looper) uma main thread presa
 * (ANR/deadlock) congelava o próprio vigia; agora ela é justamente um dos
 * cenários detectados (probe postado na main com deadline → restart de
 * processo via {@link LibStuckRestart}).
 *
 * <p>Não sobrevive a `am force-stop` — isso é comportamento do Android
 * (força parada cancela STICKY e alarmes); no device real quem cobre esse
 * caso é o kiosk/DMP.
 */
public class KeepAliveService extends Service {
  private static final String CHANNEL_ID = "totem_keepalive";
  private static final int NOTIFICATION_ID = 42;
  static final long CHECK_INTERVAL_MS = 5000;

  // ── Estampas de prova de vida ─────────────────────────────────────────
  // Estáticas/volatile: o WatchdogModule (bridge) e a MainActivity não têm
  // referência ao service. Relógio MONOTÔNICO (uptimeMillis) — o relógio
  // de parede do K2 defasa e pula com NTP. Processo novo zera tudo → o
  // vigia JS nasce DESARMADO até a 1ª batida (boot frio protegido).
  private static volatile long lastJsHeartbeatMs = 0L;
  private static volatile long lastResumeTouchMs = 0L;
  private static volatile boolean activityVisible = false;
  private static volatile long externalScreenUntilMs = 0L;
  private static volatile KeepAliveService running;

  /** Teto da tolerância de {@link #allowExternalScreen}: se o operador
   *  nunca voltar ao totem, o kiosk volta sozinho depois disto. */
  static final long EXTERNAL_SCREEN_MAX_MS = 2 * 60_000L;

  /** Batida do JS (TotemWatchdog.heartbeat — useWatchdogHeartbeat ~15s).
   *  A 1ª batida ARMA o vigia de JS-wedge. */
  static void noteJsHeartbeat() {
    lastJsHeartbeatMs = SystemClock.uptimeMillis();
  }

  /** onResume da MainActivity: cada retomada dá ao JS uma janela cheia de
   *  grace antes de silêncio contar como wedge (timers RN pausam com o
   *  host pausado — diálogo USB do pinpad etc.). */
  static void noteActivityResumed() {
    lastResumeTouchMs = SystemClock.uptimeMillis();
    externalScreenUntilMs = 0L;
  }

  /** O app vai abrir uma tela do sistema a pedido do operador (ex.: o
   *  desinstalador): o kiosk simulado não a atropela até o totem retomar,
   *  com teto de {@link #EXTERNAL_SCREEN_MAX_MS}. */
  static void allowExternalScreen() {
    externalScreenUntilMs = SystemClock.uptimeMillis() + EXTERNAL_SCREEN_MAX_MS;
  }

  /** onUserLeaveHint da MainActivity. */
  static void noteUserLeaving() {
    KeepAliveService service = running;
    if (service != null && service.core.onUserLeaving()) {
      service.armHiddenWatch();
    }
  }

  static void noteActivityStarted() {
    activityVisible = true;
  }

  /** onStop da MainActivity: a tela do totem saiu de vista — arma o
   *  relaunch rápido. */
  static void noteActivityStopped() {
    activityVisible = false;
    KeepAliveService service = running;
    if (service != null) {
      service.armHiddenWatch();
    }
  }

  /** Seam de teste: volta ao estado de boot frio (vigia JS desarmado). */
  static void resetLivenessForTest() {
    lastJsHeartbeatMs = 0L;
    lastResumeTouchMs = 0L;
  }

  static long lastJsHeartbeatMsForTest() {
    return lastJsHeartbeatMs;
  }

  static long lastResumeTouchMsForTest() {
    return lastResumeTouchMs;
  }

  // ── Wiring do vigia ───────────────────────────────────────────────────
  private final Handler mainHandler = new Handler(Looper.getMainLooper());
  // Package-private para os testes de wiring (mesmo pacote).
  HandlerThread watchdogThread;
  Handler watchdogHandler;
  private WatchdogCore core;

  private final Runnable tickLoop =
      new Runnable() {
        @Override
        public void run() {
          core.tick();
          watchdogHandler.postDelayed(this, CHECK_INTERVAL_MS);
        }
      };

  private final Runnable hiddenLoop =
      new Runnable() {
        @Override
        public void run() {
          if (core.checkHidden()) {
            watchdogHandler.postDelayed(this, WatchdogCore.FAST_RELAUNCH_MS);
          }
        }
      };

  void armHiddenWatch() {
    Handler handler = watchdogHandler;
    if (handler == null) {
      return;
    }
    handler.removeCallbacks(hiddenLoop);
    handler.post(hiddenLoop);
  }

  public static void start(Context context) {
    Intent intent = new Intent(context, KeepAliveService.class);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      context.startForegroundService(intent);
    } else {
      context.startService(intent);
    }
  }

  static void launchMainActivity(Context context) {
    Intent intent = new Intent(context, MainActivity.class);
    intent.addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    // Em API 25 (K2 Mini) service/receiver podem iniciar activity direto;
    // Android 10+ bloqueia background activity start — lá o caminho é ser o
    // launcher/HOME.
    context.startActivity(intent);
  }

  @Override
  public void onCreate() {
    super.onCreate();
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(
          NOTIFICATION_ID,
          buildNotification(),
          ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
    } else {
      startForeground(NOTIFICATION_ID, buildNotification());
    }
    watchdogThread = new HandlerThread("TotemWatchdog");
    watchdogThread.start();
    watchdogHandler = new Handler(watchdogThread.getLooper());
    core = new WatchdogCore(new ProdDeps());
    watchdogHandler.postDelayed(tickLoop, CHECK_INTERVAL_MS);
    running = this;
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    return START_STICKY;
  }

  @Override
  public void onDestroy() {
    if (running == this) {
      running = null;
    }
    if (watchdogHandler != null) {
      watchdogHandler.removeCallbacks(tickLoop);
      watchdogHandler.removeCallbacks(hiddenLoop);
    }
    if (watchdogThread != null) {
      watchdogThread.quit();
    }
    super.onDestroy();
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }

  /** Dependências reais do WatchdogCore. Os restarts de processo saem
   *  pelo LibStuckRestart — MESMA malha de relaunch (alarme + STICKY) e
   *  MESMO orçamento anti-loop (2 restarts/30min somando as causas). */
  private final class ProdDeps implements WatchdogCore.Deps {
    @Override
    public long nowMs() {
      return SystemClock.uptimeMillis();
    }

    @Override
    public boolean isActivityResumed() {
      return MainActivity.isResumed;
    }

    @Override
    public boolean isActivityVisible() {
      return activityVisible;
    }

    @Override
    public boolean canRelaunchNow() {
      PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
      return RelaunchPermission.isAllowed(KeepAliveService.this)
          && (pm == null || pm.isInteractive());
    }

    @Override
    public boolean isExternalScreenAllowed() {
      return SystemClock.uptimeMillis() < externalScreenUntilMs;
    }

    @Override
    public boolean canCover() {
      return KioskCover.canShow(KeepAliveService.this);
    }

    @Override
    public void showCover() {
      KioskCover.show(KeepAliveService.this);
    }

    @Override
    public boolean isTransactionActive() {
      return false;
    }

    @Override
    public long lastJsHeartbeatMs() {
      return lastJsHeartbeatMs;
    }

    @Override
    public long lastResumeTouchMs() {
      return lastResumeTouchMs;
    }

    @Override
    public void relaunchActivity() {
      launchMainActivity(KeepAliveService.this);
    }

    @Override
    public boolean requestProcessRestart(String reason) {
      return requestProcessRestart(reason, java.util.Collections.emptyMap());
    }

    @Override
    public boolean requestProcessRestart(
        String reason, java.util.Map<String, Object> extras) {
      return LibStuckRestart.requestRestart(
          KeepAliveService.this,
          reason,
          "watchdog_restart",
          "Watchdog do totem: main presa ou JS sem heartbeat — "
              + "auto-restart de processo",
          extras);
    }

    @Override
    public boolean isWatchdogSuspended() {
      return WatchdogSuspension.isSuspended(KeepAliveService.this);
    }

    @Override
    public void postMainProbe(Runnable ack) {
      mainHandler.post(ack);
    }
  }

  private Notification buildNotification() {
    PendingIntent contentIntent =
        PendingIntent.getActivity(
            this,
            0,
            new Intent(this, MainActivity.class),
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_IMMUTABLE
                : 0);

    Notification.Builder builder;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      NotificationChannel channel =
          new NotificationChannel(
              CHANNEL_ID, "Totem Takeat", NotificationManager.IMPORTANCE_MIN);
      NotificationManager manager = getSystemService(NotificationManager.class);
      if (manager != null) {
        manager.createNotificationChannel(channel);
      }
      builder = new Notification.Builder(this, CHANNEL_ID);
    } else {
      builder = new Notification.Builder(this).setPriority(Notification.PRIORITY_MIN);
    }

    return builder
        .setContentTitle("Totem Takeat ativo")
        .setSmallIcon(android.R.drawable.stat_notify_sync_noanim)
        .setContentIntent(contentIntent)
        .setOngoing(true)
        .build();
  }
}
