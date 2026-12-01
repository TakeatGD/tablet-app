package com.takeat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.AlarmManager;
import android.content.Context;
import android.provider.Settings;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlarmManager;

import java.util.Calendar;
import java.util.TimeZone;

/**
 * {@link UpdateWindowAlarm}: nenhum salto do alarme passa de uma hora (o
 * atraso do alarme inexato fica dentro da janela) e só 04:00–06:00 avisa o
 * JS. De carona, o terminalId do log remoto vem do ANDROID_ID.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 33)
public class UpdateWindowAlarmTest {

  private static final TimeZone SP = TimeZone.getTimeZone("America/Sao_Paulo");
  private static final long HOUR = 60 * 60 * 1000L;

  private static long at(int day, int hour, int minute) {
    Calendar c = Calendar.getInstance(SP);
    c.clear();
    c.set(2026, Calendar.DECEMBER, day, hour, minute, 0);
    return c.getTimeInMillis();
  }

  @Test
  public void proximaJanela_hojeAntesDas4_amanhaDepois() {
    assertEquals(at(2, 4, 0), UpdateWindowAlarm.nextWindowStart(at(2, 3, 59), SP));
    assertEquals(at(3, 4, 0), UpdateWindowAlarm.nextWindowStart(at(2, 4, 0), SP));
    assertEquals(at(3, 4, 0), UpdateWindowAlarm.nextWindowStart(at(2, 15, 0), SP));
  }

  @Test
  public void alarme_saltaNoMaximoUmaHora_eCaiNas4() {
    assertEquals(at(2, 16, 0), UpdateWindowAlarm.nextAlarmAt(at(2, 15, 0), SP));
    assertEquals(at(3, 4, 0), UpdateWindowAlarm.nextAlarmAt(at(3, 3, 30), SP));
    long now = at(2, 15, 0);
    assertTrue(UpdateWindowAlarm.nextAlarmAt(now, SP) - now <= HOUR);
  }

  @Test
  public void janela_aberta_soEntre4e6() {
    assertFalse(UpdateWindowAlarm.isWindowOpen(at(2, 3, 59), SP));
    assertTrue(UpdateWindowAlarm.isWindowOpen(at(2, 4, 0), SP));
    assertTrue(UpdateWindowAlarm.isWindowOpen(at(2, 5, 59), SP));
    assertFalse(UpdateWindowAlarm.isWindowOpen(at(2, 6, 0), SP));
  }

  @Test
  public void schedule_agendaUmAlarmeQueAcordaOAparelho() {
    Context context = RuntimeEnvironment.getApplication();
    AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
    ShadowAlarmManager shadow = shadowOf(am);
    UpdateWindowAlarm.schedule(context);
    ShadowAlarmManager.ScheduledAlarm alarm = shadow.getNextScheduledAlarm();
    assertNotNull(alarm);
    assertEquals(AlarmManager.RTC_WAKEUP, alarm.type);
    assertTrue(alarm.triggerAtTime - System.currentTimeMillis() <= HOUR);
  }

  @Test
  public void terminalId_vemDoAndroidId() {
    Context context = RuntimeEnvironment.getApplication();
    Settings.Secure.putString(
        context.getContentResolver(), Settings.Secure.ANDROID_ID, "9774d56d682e549c");
    assertEquals("android-9774d56d682e549c", LoggingModule.deviceTerminalId(context));
    Settings.Secure.putString(context.getContentResolver(), Settings.Secure.ANDROID_ID, "");
    assertNull(LoggingModule.deviceTerminalId(context));
  }
}
