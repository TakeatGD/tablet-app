package com.takeat;

import android.app.admin.DeviceAdminReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/** Device admin do kiosk. Provisionamento: docs/provisionamento.md. */
public class TotemAdminReceiver extends DeviceAdminReceiver {
  @Override
  public void onEnabled(Context context, Intent intent) {
    Log.i("TotemAdminReceiver", "device admin habilitado");
  }
}
