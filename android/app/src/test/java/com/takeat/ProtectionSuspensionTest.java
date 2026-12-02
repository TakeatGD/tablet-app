package com.takeat;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.SharedPreferences;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;

/** Defaults por proteção e o tri-estado da chave: com o watchdog nascendo
 *  desligado, religar só funciona se o resume GRAVAR {@code false}. */
@RunWith(RobolectricTestRunner.class)
public class ProtectionSuspensionTest {

  private Context appContext;

  @Before
  public void setUp() {
    appContext = RuntimeEnvironment.getApplication();
    SharedPreferences prefs =
        appContext.getSharedPreferences(
            LoggingModule.PREFS_NAME, Context.MODE_PRIVATE);
    prefs.edit().clear().commit();
  }

  @Test
  public void watchdogNasceLigado() {
    assertFalse(WatchdogSuspension.isSuspended(appContext));
  }

  @Test
  public void kioskNasceLigado() {
    assertFalse(ProtectionSuspension.isSuspended(appContext, "kiosk"));
  }

  @Test
  public void desligadoContinuaDesligadoDepoisDeReboot() {
    assertTrue(WatchdogSuspension.suspend(appContext));
    assertTrue(
        WatchdogSuspension.isSuspended(appContext.getApplicationContext()));
  }

  @Test
  public void religarOWatchdogVenceODefault() {
    WatchdogSuspension.resume(appContext);
    assertFalse(WatchdogSuspension.isSuspended(appContext));
  }

  @Test
  public void religadoContinuaLigadoDepoisDeReboot() {
    WatchdogSuspension.resume(appContext);
    // Novo Context sobre as MESMAS prefs = o que um reboot faz.
    assertFalse(
        WatchdogSuspension.isSuspended(appContext.getApplicationContext()));
  }

  @Test
  public void desligarDepoisDeReligarVolta() {
    WatchdogSuspension.resume(appContext);
    assertTrue(WatchdogSuspension.suspend(appContext));
    assertTrue(WatchdogSuspension.isSuspended(appContext));
  }

  @Test
  public void kioskDesligadoEReligadoSegueOInterruptor() {
    assertTrue(ProtectionSuspension.suspend(appContext, "kiosk"));
    assertTrue(ProtectionSuspension.isSuspended(appContext, "kiosk"));
    ProtectionSuspension.resume(appContext, "kiosk");
    assertFalse(ProtectionSuspension.isSuspended(appContext, "kiosk"));
  }
}
