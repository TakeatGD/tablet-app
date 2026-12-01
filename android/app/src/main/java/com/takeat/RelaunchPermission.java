package com.takeat;

import android.app.admin.DevicePolicyManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

/**
 * O app consegue trazer a própria tela de volta estando em segundo plano?
 *
 * <p>Os três caminhos que relançam a {@link MainActivity} — o vigia do
 * {@link KeepAliveService}, o alarme do {@link LibStuckRestart} e o
 * {@link BootReceiver} — fazem {@code startActivity} sem o app estar na
 * frente. Do Android 10 em diante isso é bloqueado, e o bloqueio é MUDO: o
 * sistema escreve uma linha no logcat e devolve sem exceção. O vigia acha
 * que relançou e a tela não volta (foi o que aconteceu no tablet Samsung).
 *
 * <p>Isenções que valem aqui: ser Device Owner (é o que salvava o MK15) ou
 * ter a permissão "Sobrepor a outros apps", que o operador concede no próprio
 * aparelho — sem adb. Abaixo do Android 10 (K2, API 25) não há bloqueio.
 */
final class RelaunchPermission {

  static final String VIA_UNRESTRICTED = "unrestricted";
  static final String VIA_DEVICE_OWNER = "device_owner";
  static final String VIA_OVERLAY = "overlay";
  static final String VIA_NONE = "none";

  private RelaunchPermission() {}

  /** Por qual isenção o relaunch passa; {@link #VIA_NONE} = bloqueado. */
  static String via(Context context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return VIA_UNRESTRICTED;
    }
    DevicePolicyManager dpm =
        (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE);
    if (dpm != null && dpm.isDeviceOwnerApp(context.getPackageName())) {
      return VIA_DEVICE_OWNER;
    }
    if (Settings.canDrawOverlays(context)) {
      return VIA_OVERLAY;
    }
    return VIA_NONE;
  }

  static boolean isAllowed(Context context) {
    return !VIA_NONE.equals(via(context));
  }

  /** Tela do Android onde o operador liga o "Sobrepor a outros apps"
   *  deste app. */
  static Intent overlaySettingsIntent(Context context) {
    return new Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:" + context.getPackageName()))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
  }

  /** Fallback para ROM sem a tela acima: os detalhes do app, de onde se
   *  chega à mesma permissão. */
  static Intent appDetailsIntent(Context context) {
    return new Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:" + context.getPackageName()))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
  }
}
