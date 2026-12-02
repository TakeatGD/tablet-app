package com.takeat;

// H5 (plano watchdog-admin-rc12): auto-restart do processo no LIB_STUCK.
// Cobre a mecânica do LibStuckRestart isolada: agendamento do alarme de
// relaunch + exit, guarda anti-loop persistida (máx 2 restarts por janela
// de 30 min em SharedPreferences) e robustez do histórico. O exit real
// (killProcess) é substituído por seam de teste — o default mataria a JVM
// do Gradle.

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.AlarmManager;
import android.app.Application;
import android.content.Context;
import android.content.SharedPreferences;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.shadows.ShadowAlarmManager;

import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

@RunWith(RobolectricTestRunner.class)
public class LibStuckRestartTest {

  private Application app;
  private Runnable originalExit;
  private CountDownLatch exitLatch;

  @Before
  public void setUp() {
    app = RuntimeEnvironment.getApplication();
    originalExit = LibStuckRestart.exitProcess;
    exitLatch = new CountDownLatch(1);
    // Seams: sem isto o teste MATARIA a JVM do Gradle (killProcess).
    LibStuckRestart.exitProcess = exitLatch::countDown;
    LibStuckRestart.exitDelayMs = 0L;
  }

  @After
  public void tearDown() {
    LibStuckRestart.exitProcess = originalExit;
    LibStuckRestart.exitDelayMs = LibStuckRestart.EXIT_DELAY_MS;
  }

  private SharedPreferences prefs() {
    return app.getSharedPreferences(
        LibStuckRestart.PREFS_NAME, Context.MODE_PRIVATE);
  }

  private void seedHistory(long... timestamps) {
    StringBuilder sb = new StringBuilder();
    for (long at : timestamps) {
      if (sb.length() > 0) {
        sb.append(',');
      }
      sb.append(at);
    }
    prefs().edit()
        .putString(LibStuckRestart.KEY_HISTORY, sb.toString())
        .commit();
  }

  private ShadowAlarmManager alarms() {
    AlarmManager am =
        (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
    return Shadows.shadowOf(am);
  }

  @Test
  public void primeiroLibStuck_agendaRelaunchEExit() throws Exception {
    boolean scheduled =
        LibStuckRestart.requestRestart(app, "LIB_STUCK em teste");

    assertTrue(scheduled);
    // Alarme de relaunch da MainActivity agendado.
    assertEquals(1, alarms().getScheduledAlarms().size());
    // Contador persistido ANTES do exit (commit síncrono).
    List<Long> history = LibStuckRestart.parseHistory(
        prefs().getString(LibStuckRestart.KEY_HISTORY, ""));
    assertEquals(1, history.size());
    // O exit roda (thread própria, delay zerado pelo seam).
    assertTrue("exit nao rodou", exitLatch.await(3, TimeUnit.SECONDS));
  }

  @Test
  public void limiteDaJanela_suprimeSemExitNemAlarme() throws Exception {
    long now = System.currentTimeMillis();
    // 2 restarts recentes (ex.: LIB_STUCK reincidiu logo após restart).
    seedHistory(now - 60_000L, now - 30_000L);

    boolean scheduled =
        LibStuckRestart.requestRestart(app, "LIB_STUCK reincidente");

    // NÃO reinicia em loop: cai na degradação limpa do caller.
    assertFalse(scheduled);
    assertEquals(0, alarms().getScheduledAlarms().size());
    assertFalse("exit nao podia rodar",
        exitLatch.await(200, TimeUnit.MILLISECONDS));
    // Histórico intacto (a supressão não consome tentativa).
    assertEquals(2, LibStuckRestart.parseHistory(
        prefs().getString(LibStuckRestart.KEY_HISTORY, "")).size());
  }

  @Test
  public void historicoVelho_foraDaJanela_ehPodadoEReiniciaDeNovo()
      throws Exception {
    long old = System.currentTimeMillis() - LibStuckRestart.WINDOW_MS - 1;
    seedHistory(old, old + 1);

    boolean scheduled =
        LibStuckRestart.requestRestart(app, "LIB_STUCK apos janela");

    assertTrue(scheduled);
    // Podou os velhos e gravou só o novo.
    assertEquals(1, LibStuckRestart.parseHistory(
        prefs().getString(LibStuckRestart.KEY_HISTORY, "")).size());
    assertTrue(exitLatch.await(3, TimeUnit.SECONDS));
  }

  @Test
  public void historicoCorrompido_viraVazio_eRestartRoda() throws Exception {
    prefs().edit()
        .putString(LibStuckRestart.KEY_HISTORY, "lixo,,abc,123x")
        .commit();

    boolean scheduled =
        LibStuckRestart.requestRestart(app, "LIB_STUCK prefs sujo");

    // Na dúvida o restart RODA — o anti-loop protege contra loop, não
    // contra a primeira ocorrência.
    assertTrue(scheduled);
    assertTrue(exitLatch.await(3, TimeUnit.SECONDS));
  }

  @Test
  public void parseESerialize_roundTrip() {
    List<Long> parsed =
        LibStuckRestart.parseHistory("100, 200 ,lixo,300");
    assertEquals(3, parsed.size());
    assertEquals("100,200,300", LibStuckRestart.serialize(parsed));
    assertTrue(LibStuckRestart.parseHistory("").isEmpty());
    assertTrue(LibStuckRestart.parseHistory(null).isEmpty());
  }

  @Test
  public void pruneWindow_mantemSoOsRecentes() {
    long now = System.currentTimeMillis();
    List<Long> history = LibStuckRestart.parseHistory(
        (now - LibStuckRestart.WINDOW_MS - 1) + "," + (now - 1_000L));
    List<Long> pruned = LibStuckRestart.pruneWindow(history, now);
    assertEquals(1, pruned.size());
    assertEquals(Long.valueOf(now - 1_000L), pruned.get(0));
  }
}
