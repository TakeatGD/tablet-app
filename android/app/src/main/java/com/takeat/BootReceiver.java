package com.takeat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/** Autostart do totem no boot e depois da troca do APK (com Device Owner a
 *  atualização pela tela oculta é silenciosa e mata o processo; sem este
 *  retorno o totem ficaria fora até alguém abrir o app). */
public class BootReceiver extends BroadcastReceiver {

  private static final String TAG = "BootReceiver";

  @Override
  public void onReceive(Context context, Intent intent) {
    String action = intent.getAction();
    if (Intent.ACTION_BOOT_COMPLETED.equals(action)
        || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
      Log.i(TAG, action + " — iniciando totem");
      // Reforço explícito no boot (belt-and-suspenders): em ROMs de fabricante
      // o efeito do policy_control nem sempre sobrevive ao reboot/restart do
      // SystemUI. O MainApplication.onCreate deste processo já rodou, mas
      // reafirmar aqui cobre o caso de o valor ter sido zerado no boot. (B8)
      ImmersivePolicy.enforce(context);
      KeepAliveService.start(context);
      KeepAliveService.launchMainActivity(context);
    }
  }
}
