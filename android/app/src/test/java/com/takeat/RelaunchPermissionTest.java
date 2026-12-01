package com.takeat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import android.app.admin.DevicePolicyManager;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.provider.Settings;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowSettings;

/**
 * {@link RelaunchPermission}: do Android 10 em diante o relaunch só passa
 * com Device Owner ou "Sobrepor a outros apps"; abaixo dele não há bloqueio.
 */
@RunWith(RobolectricTestRunner.class)
public class RelaunchPermissionTest {

  /** Contexto com o DPM controlado pelo teste. */
  private static Context withDeviceOwner(boolean owner) {
    Context base = RuntimeEnvironment.getApplication();
    DevicePolicyManager dpm = mock(DevicePolicyManager.class);
    when(dpm.isDeviceOwnerApp(base.getPackageName())).thenReturn(owner);
    return new ContextWrapper(base) {
      @Override
      public Object getSystemService(String name) {
        return Context.DEVICE_POLICY_SERVICE.equals(name)
            ? dpm
            : super.getSystemService(name);
      }
    };
  }

  @Test
  @Config(sdk = 28)
  public void abaixoDoAndroid10NaoHaBloqueio() {
    Context context = withDeviceOwner(false);
    assertEquals(RelaunchPermission.VIA_UNRESTRICTED, RelaunchPermission.via(context));
    assertTrue(RelaunchPermission.isAllowed(context));
  }

  @Test
  @Config(sdk = 30)
  public void android10SemIsencaoFicaBloqueado() {
    ShadowSettings.setCanDrawOverlays(false);
    Context context = withDeviceOwner(false);
    assertEquals(RelaunchPermission.VIA_NONE, RelaunchPermission.via(context));
    assertFalse(RelaunchPermission.isAllowed(context));
  }

  @Test
  @Config(sdk = 30)
  public void deviceOwnerLibera() {
    ShadowSettings.setCanDrawOverlays(false);
    Context context = withDeviceOwner(true);
    assertEquals(RelaunchPermission.VIA_DEVICE_OWNER, RelaunchPermission.via(context));
    assertTrue(RelaunchPermission.isAllowed(context));
  }

  @Test
  @Config(sdk = 33)
  public void sobreposicaoLiberaSemDeviceOwner() {
    ShadowSettings.setCanDrawOverlays(true);
    Context context = withDeviceOwner(false);
    assertEquals(RelaunchPermission.VIA_OVERLAY, RelaunchPermission.via(context));
    assertTrue(RelaunchPermission.isAllowed(context));
  }

  @Test
  @Config(sdk = 33)
  public void intentAbreAPermissaoDoProprioApp() {
    Context context = RuntimeEnvironment.getApplication();
    Intent intent = RelaunchPermission.overlaySettingsIntent(context);
    assertEquals(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, intent.getAction());
    assertEquals("package:" + context.getPackageName(), intent.getDataString());
    assertTrue((intent.getFlags() & Intent.FLAG_ACTIVITY_NEW_TASK) != 0);
  }
}
