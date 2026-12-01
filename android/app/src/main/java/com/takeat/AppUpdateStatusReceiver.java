package com.takeat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.util.Log;

/** Retorno da sessão do PackageInstaller aberta pelo {@link AppUpdateModule}. */
public class AppUpdateStatusReceiver extends BroadcastReceiver {

  static final String ACTION = "com.takeat.APP_UPDATE_STATUS";
  private static final String TAG = "AppUpdate";

  @Override
  @SuppressWarnings("deprecation") // getParcelableExtra tipado só existe na API 33
  public void onReceive(Context context, Intent intent) {
    int status =
        intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
    String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
    if (status == PackageInstaller.STATUS_PENDING_USER_ACTION && AppUpdateModule.sAutoInstall) {
      int sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
      try {
        if (sessionId >= 0) {
          context.getPackageManager().getPackageInstaller().abandonSession(sessionId);
        }
      } catch (Exception e) {
        Log.w(TAG, "não abandonou a sessão " + sessionId, e);
      }
      AppUpdateModule.onInstallStatus(
          "failure", "USER_ACTION_REQUIRED", message);
    } else if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
      Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
      if (confirm != null) {
        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
          context.startActivity(confirm);
        } catch (Exception e) {
          Log.w(TAG, "não abriu a confirmação do Android", e);
          AppUpdateModule.onInstallStatus(
              "failure", "CONFIRM_NOT_OPENED", e.getClass().getSimpleName());
          return;
        }
      }
      AppUpdateModule.onInstallStatus("pending_user_action", null, message);
    } else if (status == PackageInstaller.STATUS_SUCCESS) {
      AppUpdateModule.onInstallStatus("success", null, message);
    } else {
      AppUpdateModule.onInstallStatus("failure", UpdateVerifier.statusCode(status), message);
    }
  }
}
