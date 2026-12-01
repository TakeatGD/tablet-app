package com.takeat;

// P1 09/09: wiring do KeepAliveService — o vigia roda numa HandlerThread
// PRÓPRIA (não no main looper), o relaunch por foreground continua
// funcionando de ponta a ponta, e main presa (main looper pausado do
// Robolectric = probes nunca ackados) desemboca no restart de processo
// REAL via LibStuckRestart (alarme + exit). A matriz de decisão fina está
// em WatchdogCoreTest.

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertTrue;

import android.app.AlarmManager;
import android.app.Application;
import android.content.Context;
import android.content.Intent;
import android.os.Looper;
import android.os.SystemClock;

import com.facebook.react.bridge.ReactApplicationContext;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.Mockito;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.android.controller.ServiceController;

import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

@RunWith(RobolectricTestRunner.class)
public class KeepAliveServiceTest {

  private Application app;
  private Runnable originalExit;
  private long originalExitDelay;
  private CountDownLatch exitLatch;
  private ServiceController<KeepAliveService> controller;

  @Before
  public void setUp() {
    app = RuntimeEnvironment.getApplication();
    KeepAliveService.resetLivenessForTest();
    // Estes casos são sobre o watchdog LIGADO; ele nasce desligado.
    WatchdogSuspension.resume(app);
    MainActivity.isResumed = false;
    // Seams do LibStuckRestart: o exit real mataria a JVM do Gradle.
    originalExit = LibStuckRestart.exitProcess;
    originalExitDelay = LibStuckRestart.exitDelayMs;
    exitLatch = new CountDownLatch(1);
    LibStuckRestart.exitProcess = exitLatch::countDown;
    LibStuckRestart.exitDelayMs = 0L;
  }

  @After
  public void tearDown() {
    if (controller != null) {
      controller.destroy();
      controller = null;
    }
    LibStuckRestart.exitProcess = originalExit;
    LibStuckRestart.exitDelayMs = originalExitDelay;
    MainActivity.isResumed = false;
    KeepAliveService.resetLivenessForTest();
  }

  private KeepAliveService create() {
    controller = Robolectric.buildService(KeepAliveService.class).create();
    return controller.get();
  }

  /** Avança o relógio e roda os ticks devidos NA thread do vigia (a main
   *  fica intocada — é assim que os testes simulam main viva/presa). */
  private static void idleWatchdog(KeepAliveService service, long ms) {
    Shadows.shadowOf(service.watchdogThread.getLooper())
        .idleFor(Duration.ofMillis(ms));
  }

  @Test
  public void vigiaRodaEmThreadPropria_foraDoMainLooper() {
    KeepAliveService service = create();
    assertNotNull(service.watchdogThread);
    assertTrue(service.watchdogThread.isAlive());
    assertNotSame("P1: o vigia nao pode morar no main looper",
        Looper.getMainLooper(), service.watchdogThread.getLooper());
  }

  @Test
  public void foraDeForeground_relancaMainActivity_semPrecisarDaMain() {
    // Pré-condição (estático pode vazar de outra classe de teste no mesmo
    // sandbox): sem transação TEF o relaunch tem que sair.
    assertFalse(FiservSitefModule.isTransactionActive());
    MainActivity.isResumed = false;
    KeepAliveService service = create();

    // 2 ticks de 5s SÓ na thread do vigia — o main looper (pausado) não
    // processa nada, e mesmo assim o relaunch acontece.
    idleWatchdog(service, 2 * KeepAliveService.CHECK_INTERVAL_MS);

    Intent next = Shadows.shadowOf(app).getNextStartedActivity();
    assertNotNull("watchdog devia ter relancado a MainActivity", next);
    assertEquals(MainActivity.class.getName(),
        next.getComponent().getClassName());
  }

  @Test
  public void mainPresa_reiniciaOProcessoViaLibStuckRestart()
      throws Exception {
    assertFalse(FiservSitefModule.isTransactionActive());
    // Activity em primeiro plano (sem relaunch de foreground no meio) e
    // main "presa": o main looper pausado do Robolectric nunca roda os
    // acks dos probes.
    MainActivity.isResumed = true;
    KeepAliveService service = create();

    // 1º tick posta o probe; ~65s depois o deadline de 60s estoura.
    idleWatchdog(service, 70_000L);

    // Restart de processo REAL: alarme de relaunch agendado + exit.
    AlarmManager am =
        (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
    assertEquals(1, Shadows.shadowOf(am).getScheduledAlarms().size());
    assertTrue("exit do processo devia ter rodado",
        exitLatch.await(3, TimeUnit.SECONDS));
  }

  @Test
  public void watchdogDesligado_naoRelancaMainActivity() {
    WatchdogSuspension.suspend(app);
    MainActivity.isResumed = false;
    KeepAliveService service = create();

    idleWatchdog(service, 2 * KeepAliveService.CHECK_INTERVAL_MS);

    assertNull("watchdog desligado nao pode relancar",
        Shadows.shadowOf(app).getNextStartedActivity());
  }

  @Test
  public void mainViva_probesAckados_naoReinicia() {
    assertFalse(FiservSitefModule.isTransactionActive());
    MainActivity.isResumed = true;
    KeepAliveService service = create();

    // Intercala vigia e main: a cada janela a main processa os acks —
    // main viva. 3 janelas de 30s (>60s no total) sem nenhum restart.
    for (int i = 0; i < 3; i++) {
      idleWatchdog(service, 30_000L);
      Shadows.shadowOf(Looper.getMainLooper()).idle();
    }

    AlarmManager am =
        (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
    assertEquals(0, Shadows.shadowOf(am).getScheduledAlarms().size());
  }

  @Test
  public void heartbeatDoModulo_estampaProvaDeVida() {
    KeepAliveService.resetLivenessForTest();
    assertEquals(0L, KeepAliveService.lastJsHeartbeatMsForTest());

    WatchdogModule module = new WatchdogModule(
        Mockito.mock(ReactApplicationContext.class));
    assertEquals("TotemWatchdog", module.getName());
    module.heartbeat();

    assertTrue("batida devia armar o vigia (estampa > 0)",
        KeepAliveService.lastJsHeartbeatMsForTest() > 0L);
    assertEquals(SystemClock.uptimeMillis(),
        KeepAliveService.lastJsHeartbeatMsForTest());
  }

  @Test
  public void onResume_renovaOGraceDoHeartbeat() {
    KeepAliveService.resetLivenessForTest();
    assertEquals(0L, KeepAliveService.lastResumeTouchMsForTest());
    KeepAliveService.noteActivityResumed();
    assertTrue(KeepAliveService.lastResumeTouchMsForTest() > 0L);
  }

  @Test
  public void onDestroy_encerraAThreadDoVigia() {
    KeepAliveService service = create();
    assertTrue(service.watchdogThread.isAlive());
    controller.destroy();
    controller = null;
    // quit() foi chamado: o looper não aceita mais tasks (a thread morre
    // assim que drenar). O assert forte é o looper quitado.
    assertFalse(service.watchdogHandler.post(() -> {}));
  }
}
