package com.takeat;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.util.Log;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;

/**
 * Controle do kiosk exposto ao JS. `exitKiosk` deve ser chamado APENAS
 * pela tela de config oculta (protegida por senha).
 */
public class KioskModule extends ReactContextBaseJavaModule {

  private static final String TAG = "KioskModule";

  KioskModule(ReactApplicationContext context) {
    super(context);
  }

  @Override
  public String getName() {
    return "KioskModule";
  }

  /** Nome da chave no {@link ProtectionSuspension} — não renomear sem
   *  migração (um kiosk desligado em campo voltaria na hora, no meio da
   *  manutenção). */
  static final String SUSPENSION = "kiosk";

  /** Entra em lock task se o app for device owner (chamado pela MainActivity). */
  static void enterKioskIfOwner(Activity activity) {
    // ⚠️ Este método roda em TODO onResume. É por isso que "sair do kiosk"
    // sozinho nunca foi um estado: bastava a activity voltar ao foco e o
    // lock task se re-armava. Um toggle Ativo/Desativado precisa de estado
    // PERSISTIDO, e é isto.
    if (ProtectionSuspension.isSuspended(activity, SUSPENSION)) {
      return;
    }
    DevicePolicyManager dpm =
        (DevicePolicyManager) activity.getSystemService(Context.DEVICE_POLICY_SERVICE);
    if (dpm == null || !dpm.isDeviceOwnerApp(activity.getPackageName())) {
      Log.w(TAG, "sem device owner — lock task não ativado");
      return;
    }
    // Já em lock task: nada a fazer (15.8/0804 — o onResume chamava
    // setLockTaskPackages+startLockTask a CADA resume; a allowlist só muda
    // em update do APK, reavaliada na próxima ENTRADA no lock task). Sem
    // ActivityManager não dá pra saber o estado — não entra (comportamento
    // de sempre: startLockTask só rodava com am != null).
    ActivityManager am =
        (ActivityManager) activity.getSystemService(Context.ACTIVITY_SERVICE);
    if (am == null
        || am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE) {
      return;
    }
    ComponentName admin = new ComponentName(activity, TotemAdminReceiver.class);
    // Apps externos precisam estar na allowlist, senão a activity deles
    // não abre em kiosk (error code 5). A lista mora em LockTaskAllowlist
    // — política de kiosk não conhece driver nenhum (hoje está vazia).
    java.util.List<String> packages =
        LockTaskAllowlist.resolve(
            activity.getPackageName(), activity.getPackageManager());
    Log.i(TAG, "lock task packages: " + packages);
    dpm.setLockTaskPackages(admin, packages.toArray(new String[0]));
    Log.i(TAG, "entrando em lock task");
    activity.startLockTask();
  }

  /**
   * Desliga o kiosk até alguém religar, e sai do lock task agora.
   *
   * <p>Diferente do {@link #exitKiosk}, que o {@code onResume} desfaz em
   * segundos, isto é ESTADO: o {@link #enterKioskIfOwner} consulta a cada
   * retomada e não re-arma enquanto estiver desligado. É o que permite ao
   * operador abrir as Configurações do Android — trocar o Wi-Fi, por
   * exemplo — sem o totem puxar a tela de volta.
   *
   * <p>O app CONTINUA na frente: sai do lock task e fica onde está. Quem
   * decide sair do totem é quem está no aparelho, apertando HOME — não o
   * toggle.
   *
   * <p>Só a tela oculta chama, e ela é protegida por senha.
   */
  @ReactMethod
  public void suspendKiosk(Promise promise) {
    ProtectionSuspension.suspend(getReactApplicationContext(), SUSPENSION);
    exitKiosk(promise);
  }

  /** Religa o kiosk na hora. O lock task volta no próximo onResume — que é
   *  imediato, já que a tela oculta está na frente e vai fechar. */
  @ReactMethod
  public void resumeKiosk(Promise promise) {
    ProtectionSuspension.resume(getReactApplicationContext(), SUSPENSION);
    Activity activity = getCurrentActivity();
    if (activity != null) {
      activity.runOnUiThread(() -> enterKioskIfOwner(activity));
    }
    promise.resolve(true);
  }

  @ReactMethod
  public void exitKiosk(Promise promise) {
    Activity activity = getCurrentActivity();
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "Activity indisponível");
      return;
    }
    activity.runOnUiThread(
        () -> {
          try {
            activity.stopLockTask();
            Log.i(TAG, "lock task encerrado via exitKiosk");
            promise.resolve(true);
          } catch (Exception e) {
            promise.reject("EXIT_KIOSK_FAILED", e.getMessage());
          }
        });
  }

  /** Desprovisiona: encerra o lock task e remove o app como Device Owner.
   *
   *  É o ÚNICO caminho suportado de saída. Por adb o Android recusa os três
   *  comandos — `dpm remove-active-admin` exige pacote `testOnly`,
   *  `pm disable-user` responde "protected package" e `pm uninstall` devolve
   *  DELETE_FAILED_DEVICE_POLICY_MANAGER (os três medidos no MK15 da loja em
   *  11/09). Sem este método, um device provisionado só larga o kiosk com
   *  factory reset.
   *
   *  ⚠️ Ordem importa: `stopLockTask` ANTES do clear. Removido o DO, o app
   *  perde o direito de sair do lock task, e o aparelho ficaria pinado sem
   *  dono — estado pior que o inicial, e sem saída pela UI.
   *
   *  Como o `exitKiosk`, deve ser chamado APENAS pela tela de config oculta
   *  (protegida por senha). */
  @ReactMethod
  @SuppressWarnings("deprecation") // clearDeviceOwnerApp: sem substituto na API 25/30
  public void clearDeviceOwner(Promise promise) {
    Activity activity = getCurrentActivity();
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "Activity indisponível");
      return;
    }
    activity.runOnUiThread(
        () -> {
          try {
            DevicePolicyManager dpm =
                (DevicePolicyManager)
                    activity.getSystemService(Context.DEVICE_POLICY_SERVICE);
            String pkg = activity.getPackageName();
            if (dpm == null || !dpm.isDeviceOwnerApp(pkg)) {
              promise.reject(
                  "NOT_DEVICE_OWNER",
                  "O app não é Device Owner deste aparelho — nada a remover");
              return;
            }
            ActivityManager am =
                (ActivityManager) activity.getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null
                && am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE) {
              activity.stopLockTask();
              Log.i(TAG, "lock task encerrado antes de remover o device owner");
            }
            dpm.clearDeviceOwnerApp(pkg);
            Log.w(TAG, "DEVICE OWNER REMOVIDO — aparelho desprovisionado");
            promise.resolve(true);
          } catch (Exception e) {
            promise.reject("CLEAR_DEVICE_OWNER_FAILED", e.getMessage());
          }
        });
  }

  /**
   * Desinstala o app: remove o Device Owner e ABRE o desinstalador do
   * Android.
   *
   * <p>Os dois passos são necessários e nessa ordem. Enquanto o app for
   * Device Owner o Android <b>recusa</b> a desinstalação — por adb os três
   * caminhos falham ({@code dpm remove-active-admin} exige pacote
   * {@code testOnly}, {@code pm disable-user} responde "protected package" e
   * {@code pm uninstall} devolve DELETE_FAILED_DEVICE_POLICY_MANAGER, os três
   * medidos no MK15 em 11/09). Sem remover o DO antes, o botão só mostraria
   * um diálogo que falha.
   *
   * <p>Quem confirma é o próprio Android: o {@code ACTION_DELETE} abre o
   * diálogo do sistema, que pede o "ok" do operador. Não há desinstalação
   * silenciosa aqui — e é assim que deve ser.
   *
   * <p>⚠️ É de MÃO ÚNICA pela tela: sem o Device Owner o app não se
   * reprovisiona, e voltar exige adb num aparelho SEM conta Google.
   */
  @ReactMethod
  public void uninstallApp(Promise promise) {
    Activity activity = getCurrentActivity();
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "Activity indisponível");
      return;
    }
    activity.runOnUiThread(
        () -> {
          String pkg = activity.getPackageName();
          try {
            DevicePolicyManager dpm =
                (DevicePolicyManager)
                    activity.getSystemService(Context.DEVICE_POLICY_SERVICE);
            if (dpm != null && dpm.isDeviceOwnerApp(pkg)) {
              ActivityManager am =
                  (ActivityManager)
                      activity.getSystemService(Context.ACTIVITY_SERVICE);
              if (am != null
                  && am.getLockTaskModeState()
                      != ActivityManager.LOCK_TASK_MODE_NONE) {
                // stopLockTask ANTES do clear: removido o DO, o app perde o
                // direito de sair do lock task e o aparelho ficaria pinado
                // sem dono — pior que o estado inicial.
                activity.stopLockTask();
              }
              dpm.clearDeviceOwnerApp(pkg);
              Log.w(TAG, "device owner removido para desinstalar");
            }
            // Também religa: sem isto o estado ficaria órfão no disco e, se
            // a desinstalação for cancelada, o kiosk seguiria desligado sem
            // nada na tela dizendo por quê.
            ProtectionSuspension.resume(activity, SUSPENSION);
            Intent intent = new Intent(Intent.ACTION_DELETE);
            intent.setData(Uri.parse("package:" + pkg));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            KeepAliveService.allowExternalScreen();
            activity.startActivity(intent);
            promise.resolve(true);
          } catch (Exception e) {
            promise.reject("UNINSTALL_FAILED", e.getMessage());
          }
        });
  }

  /** App antigo do tablet (React Native, sem kiosk nem update). Convive com
   *  este até o suporte desinstalar; com ele instalado o cliente ainda
   *  acharia no launcher um app que não volta sozinho. */
  static final String LEGACY_PACKAGE = "com.tablettakeat";

  static boolean isPackageInstalled(PackageManager pm, String pkg) {
    try {
      pm.getPackageInfo(pkg, 0);
      return true;
    } catch (PackageManager.NameNotFoundException e) {
      return false;
    }
  }

  @ReactMethod
  public void isLegacyAppInstalled(Promise promise) {
    promise.resolve(
        isPackageInstalled(getReactApplicationContext().getPackageManager(), LEGACY_PACKAGE));
  }

  @ReactMethod
  public void uninstallLegacyApp(Promise promise) {
    Activity activity = getCurrentActivity();
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "Activity indisponível");
      return;
    }
    if (!isPackageInstalled(activity.getPackageManager(), LEGACY_PACKAGE)) {
      promise.reject("NOT_INSTALLED", "O app antigo não está instalado");
      return;
    }
    activity.runOnUiThread(
        () -> {
          try {
            Intent intent = new Intent(Intent.ACTION_DELETE);
            intent.setData(Uri.parse("package:" + LEGACY_PACKAGE));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            KeepAliveService.allowExternalScreen();
            activity.startActivity(intent);
            promise.resolve(true);
          } catch (Exception e) {
            promise.reject("UNINSTALL_FAILED", e.getMessage());
          }
        });
  }

  @ReactMethod
  public void getKioskStatus(Promise promise) {
    ReactApplicationContext context = getReactApplicationContext();
    DevicePolicyManager dpm =
        (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE);
    ActivityManager am =
        (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
    boolean isOwner =
        dpm != null && dpm.isDeviceOwnerApp(context.getPackageName());
    int lockState =
        am != null ? am.getLockTaskModeState() : ActivityManager.LOCK_TASK_MODE_NONE;

    WritableMap map = Arguments.createMap();
    map.putBoolean("isDeviceOwner", isOwner);
    map.putBoolean(
        "inLockTask", lockState != ActivityManager.LOCK_TASK_MODE_NONE);
    // suspended != !inLockTask: fora do lock task por outro motivo (não é
    // device owner, ainda não deu onResume) NÃO é suspensão, e a UI precisa
    // distinguir — senão o toggle mostra "Desativado" num aparelho que só
    // não foi provisionado.
    map.putBoolean(
        "suspended", ProtectionSuspension.isSuspended(context, SUSPENSION));
    promise.resolve(map);
  }
}
