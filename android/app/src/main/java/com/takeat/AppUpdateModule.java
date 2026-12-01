package com.takeat;

import android.app.PendingIntent;
import android.app.admin.DevicePolicyManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Atualização do APK pela tela oculta — só por botão, nunca sozinha.
 *
 * <p>{@link #download} baixa para {@code filesDir/updates/} e confere
 * (sha256, pacote, versionCode, assinatura — {@link UpdateVerifier}); o
 * {@link #install} entrega o arquivo a uma sessão do PackageInstaller. Com
 * Device Owner a troca é silenciosa e o processo morre no meio: quem traz o
 * app de volta é o {@link BootReceiver} (MY_PACKAGE_REPLACED). Sem DO o
 * Android pede confirmação ({@code STATUS_PENDING_USER_ACTION}).
 */
public class AppUpdateModule extends ReactContextBaseJavaModule {

  private static final String TAG = "AppUpdate";
  static final String EVENT_PROGRESS = "AppUpdateProgress";
  static final String EVENT_STATUS = "AppUpdateStatus";
  static final String UPDATES_DIR = "updates";
  private static final int CONNECT_TIMEOUT_MS = 15_000;
  private static final int READ_TIMEOUT_MS = 30_000;
  private static final long PROGRESS_EVERY_MS = 250;

  private static final ExecutorService EXECUTOR =
      Executors.newSingleThreadExecutor(
          r -> {
            Thread t = new Thread(r, "TakeatAppUpdate");
            t.setDaemon(true);
            return t;
          });
  private static final AtomicBoolean sBusy = new AtomicBoolean(false);
  private static final AtomicReference<Promise> sPendingInstall = new AtomicReference<>();
  /** Instalação automática (boot/04:00): ninguém confirma nada. Lido pelo
   *  {@link AppUpdateStatusReceiver} no STATUS_PENDING_USER_ACTION. */
  static volatile boolean sAutoInstall = false;
  private static volatile ReactApplicationContext sReactContext;

  AppUpdateModule(ReactApplicationContext context) {
    super(context);
    sReactContext = context;
  }

  @Override
  @NonNull
  public String getName() {
    return "AppUpdateModule";
  }

  @Override
  public Map<String, Object> getConstants() {
    Map<String, Object> constants = new HashMap<>();
    // O universal leva override (<rc>999) que o BuildConfig.VERSION_CODE não
    // vê — a fonte é o PackageManager.
    constants.put("VERSION_CODE", (double) installedVersionCode(getReactApplicationContext()));
    constants.put("SDK_INT", Build.VERSION.SDK_INT);
    return constants;
  }

  @SuppressWarnings("deprecation")
  static long versionCodeOf(PackageInfo info) {
    return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
        ? info.getLongVersionCode()
        : info.versionCode;
  }

  static long installedVersionCode(Context context) {
    try {
      return versionCodeOf(
          context.getPackageManager().getPackageInfo(context.getPackageName(), 0));
    } catch (PackageManager.NameNotFoundException e) {
      return -1;
    }
  }

  static boolean isDeviceOwner(Context context) {
    try {
      DevicePolicyManager dpm =
          (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE);
      return dpm != null && dpm.isDeviceOwnerApp(context.getPackageName());
    } catch (Exception e) {
      return false;
    }
  }

  private static boolean canRequestPackageInstalls(Context context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return true;
    }
    try {
      return context.getPackageManager().canRequestPackageInstalls();
    } catch (Exception e) {
      return false;
    }
  }

  static File updatesDir(Context context) {
    return new File(context.getFilesDir(), UPDATES_DIR);
  }

  static int clearUpdatesDir(Context context) {
    File[] files = updatesDir(context).listFiles();
    int removed = 0;
    if (files == null) {
      return 0;
    }
    for (File f : files) {
      if (f.isFile() && f.delete()) {
        removed++;
      }
    }
    return removed;
  }

  @ReactMethod
  public void getInstallState(Promise promise) {
    Context context = getReactApplicationContext();
    WritableMap map = Arguments.createMap();
    map.putInt("targetSdk", context.getApplicationInfo().targetSdkVersion);
    map.putBoolean("isDeviceOwner", isDeviceOwner(context));
    map.putBoolean("canRequestPackageInstalls", canRequestPackageInstalls(context));
    map.putDouble("versionCode", installedVersionCode(context));
    map.putInt("sdkInt", Build.VERSION.SDK_INT);
    promise.resolve(map);
  }

  /** Bearer do restaurante persistido pelo LoggingModule (lido do front) —
   *  o mesmo do log remoto. */
  @ReactMethod
  public void getAuthToken(Promise promise) {
    promise.resolve(LoggingModule.getAuthTokenFromPrefs(getReactApplicationContext()));
  }

  @ReactMethod
  public void cleanupDownloads(Promise promise) {
    try {
      promise.resolve(clearUpdatesDir(getReactApplicationContext()));
    } catch (Exception e) {
      promise.reject("CLEANUP_FAILED", e.getMessage());
    }
  }

  @ReactMethod
  public void download(String url, String sha256, double expectedVersionCode, Promise promise) {
    if (!sBusy.compareAndSet(false, true)) {
      promise.reject("BUSY", "outra atualização em andamento");
      return;
    }
    EXECUTOR.execute(
        () -> {
          try {
            promise.resolve(downloadAndVerify(url, sha256, (long) expectedVersionCode));
          } catch (UpdateVerifier.Failure f) {
            Log.w(TAG, "download recusado: " + f.code + " " + f.getMessage());
            promise.reject(f.code, f.getMessage());
          } catch (Exception e) {
            Log.w(TAG, "download falhou", e);
            promise.reject("DOWNLOAD_FAILED", describe(e));
          } finally {
            sBusy.set(false);
          }
        });
  }

  private static String describe(Exception e) {
    String msg = e.getMessage();
    return e.getClass().getSimpleName() + (msg != null ? ": " + msg : "");
  }

  private WritableMap downloadAndVerify(String url, String sha256, long expectedVersionCode)
      throws Exception {
    Context context = getReactApplicationContext();
    clearUpdatesDir(context);
    File dir = updatesDir(context);
    if (!dir.isDirectory() && !dir.mkdirs()) {
      throw new IOException("não criou " + dir.getAbsolutePath());
    }
    File part = new File(dir, expectedVersionCode + ".apk.part");
    File apk = new File(dir, expectedVersionCode + ".apk");
    try {
      String actualSha = fetch(url, part);
      if (!part.renameTo(apk)) {
        throw new IOException("não renomeou o download");
      }
      verify(context, apk, actualSha, sha256, expectedVersionCode);
    } catch (Exception e) {
      part.delete();
      apk.delete();
      throw e;
    }
    WritableMap result = Arguments.createMap();
    result.putString("path", apk.getAbsolutePath());
    result.putDouble("size", apk.length());
    return result;
  }

  /** GET para {@code dest}, emitindo progresso; devolve o sha256 calculado
   *  no caminho (sem reler 60 MB no K2). */
  private String fetch(String url, File dest) throws Exception {
    HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
    try {
      conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
      conn.setReadTimeout(READ_TIMEOUT_MS);
      conn.setInstanceFollowRedirects(true);
      int status = conn.getResponseCode();
      if (status != HttpURLConnection.HTTP_OK) {
        throw new UpdateVerifier.Failure("HTTP_" + status, "download respondeu HTTP " + status);
      }
      long total = conn.getContentLength();
      MessageDigest md = UpdateVerifier.newSha256();
      long received = 0;
      long lastEmit = 0;
      try (InputStream in = new BufferedInputStream(conn.getInputStream());
          OutputStream out = new FileOutputStream(dest)) {
        byte[] buffer = new byte[64 * 1024];
        int read;
        while ((read = in.read(buffer)) != -1) {
          md.update(buffer, 0, read);
          out.write(buffer, 0, read);
          received += read;
          long now = SystemClock.uptimeMillis();
          if (now - lastEmit >= PROGRESS_EVERY_MS) {
            lastEmit = now;
            emitProgress(received, total);
          }
        }
      }
      emitProgress(received, total);
      if (total > 0 && received != total) {
        throw new IOException("download incompleto: " + received + " de " + total + " bytes");
      }
      return UpdateVerifier.toHex(md.digest());
    } finally {
      conn.disconnect();
    }
  }

  private void emitProgress(long received, long total) {
    WritableMap map = Arguments.createMap();
    map.putDouble("received", received);
    map.putDouble("total", total);
    RnEvents.emit(getReactApplicationContext(), EVENT_PROGRESS, map);
  }

  private static void verify(
      Context context, File apk, String actualSha, String expectedSha, long expectedVersionCode)
      throws Exception {
    UpdateVerifier.checkSha256(actualSha, expectedSha);
    PackageManager pm = context.getPackageManager();
    PackageInfo archive = archiveInfo(pm, apk.getAbsolutePath());
    if (archive == null) {
      throw new UpdateVerifier.Failure(UpdateVerifier.INVALID_APK, "o Android não leu o APK");
    }
    UpdateVerifier.checkIdentity(
        context.getPackageName(),
        archive.packageName,
        versionCodeOf(archive),
        expectedVersionCode,
        installedVersionCode(context));
    UpdateVerifier.checkSigners(installedSigners(pm, context.getPackageName()), signersOf(archive));
  }

  @SuppressWarnings("deprecation")
  private static PackageInfo archiveInfo(PackageManager pm, String path) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      PackageInfo info = pm.getPackageArchiveInfo(path, PackageManager.GET_SIGNING_CERTIFICATES);
      if (info != null && info.signingInfo != null) {
        return info;
      }
    }
    return pm.getPackageArchiveInfo(path, PackageManager.GET_SIGNATURES);
  }

  @SuppressWarnings("deprecation")
  private static List<byte[]> installedSigners(PackageManager pm, String pkg)
      throws PackageManager.NameNotFoundException {
    int flags =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? PackageManager.GET_SIGNING_CERTIFICATES
            : PackageManager.GET_SIGNATURES;
    return signersOf(pm.getPackageInfo(pkg, flags));
  }

  /** Signatários ATUAIS (sem o histórico de rotação): a regra é "mesmo
   *  certificado do instalado", não "certificado que o instalado aceitaria". */
  @SuppressWarnings("deprecation")
  private static List<byte[]> signersOf(PackageInfo info) {
    Signature[] sigs = null;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && info.signingInfo != null) {
      sigs = info.signingInfo.getApkContentsSigners();
    }
    if (sigs == null) {
      sigs = info.signatures;
    }
    List<byte[]> out = new ArrayList<>();
    if (sigs != null) {
      for (Signature s : sigs) {
        out.add(s.toByteArray());
      }
    }
    return out;
  }

  @ReactMethod
  public void install(String path, Promise promise) {
    install(path, false, promise);
  }

  /** {@code auto}: nunca abre tela do Android. Sem "instalar desta fonte"
   *  recusa com UNKNOWN_SOURCES_REQUIRED; se o Android pedir confirmação, a
   *  sessão é abandonada e a recusa é USER_ACTION_REQUIRED. */
  @ReactMethod
  public void installAuto(String path, Promise promise) {
    install(path, true, promise);
  }

  private void install(String path, boolean auto, Promise promise) {
    Context context = getReactApplicationContext();
    File apk = new File(path);
    try {
      String dir = updatesDir(context).getCanonicalPath() + File.separator;
      if (!apk.getCanonicalPath().startsWith(dir) || !apk.isFile()) {
        promise.reject("INVALID_PATH", "APK fora da pasta de atualizações ou inexistente");
        return;
      }
    } catch (IOException e) {
      promise.reject("INVALID_PATH", e.getMessage());
      return;
    }
    if (!isDeviceOwner(context) && !canRequestPackageInstalls(context)) {
      if (auto) {
        promise.reject(
            "UNKNOWN_SOURCES_REQUIRED",
            "\"instalar apps desta fonte\" desligado para o app");
        return;
      }
      openUnknownSourcesSettings(context);
      promise.reject(
          "UNKNOWN_SOURCES_REQUIRED",
          "Permita \"instalar apps desta fonte\" para o app na tela que abriu e toque de novo");
      return;
    }
    if (!sBusy.compareAndSet(false, true)) {
      promise.reject("BUSY", "outra atualização em andamento");
      return;
    }
    EXECUTOR.execute(
        () -> {
          try {
            sAutoInstall = auto;
            commitSession(context, apk, promise);
          } catch (Exception e) {
            Log.w(TAG, "install falhou", e);
            sPendingInstall.compareAndSet(promise, null);
            promise.reject("INSTALL_FAILED", describe(e));
          } finally {
            sBusy.set(false);
          }
        });
  }

  /** "Instalar apps desta fonte" para o próprio app, pela tela oculta.
   *  Libera o watchdog por um tempo para ele não cobrir a tela do Android. */
  @ReactMethod
  public void openInstallSourceSettings(Promise promise) {
    KeepAliveService.allowExternalScreen();
    openUnknownSourcesSettings(getReactApplicationContext());
    promise.resolve(true);
  }

  private static void openUnknownSourcesSettings(Context context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return;
    }
    try {
      Intent intent =
          new Intent(
              Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
              Uri.parse("package:" + context.getPackageName()));
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      context.startActivity(intent);
    } catch (Exception e) {
      Log.w(TAG, "não abriu a tela de fontes desconhecidas", e);
    }
  }

  private static void commitSession(Context context, File apk, Promise promise)
      throws IOException {
    PackageInstaller installer = context.getPackageManager().getPackageInstaller();
    PackageInstaller.SessionParams params =
        new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
    params.setAppPackageName(context.getPackageName());
    params.setSize(apk.length());
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      // Self-update sem confirmação (Android 12+): exige a permissão
      // UPDATE_PACKAGES_WITHOUT_USER_ACTION, "instalar desta fonte" e o
      // targetSdk mínimo do APK novo para a versão do Android do aparelho.
      params.setRequireUserAction(
          PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
    }
    int sessionId = installer.createSession(params);
    PackageInstaller.Session session = installer.openSession(sessionId);
    try {
      try (InputStream in = new FileInputStream(apk);
          OutputStream out = session.openWrite("base.apk", 0, apk.length())) {
        byte[] buffer = new byte[64 * 1024];
        int read;
        while ((read = in.read(buffer)) != -1) {
          out.write(buffer, 0, read);
        }
        session.fsync(out);
      }
      Intent callback =
          new Intent(context, AppUpdateStatusReceiver.class)
              .setAction(AppUpdateStatusReceiver.ACTION)
              .setPackage(context.getPackageName());
      int flags = PendingIntent.FLAG_UPDATE_CURRENT;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        // O sistema preenche os extras de status: tem que ser mutável.
        flags |= PendingIntent.FLAG_MUTABLE;
      }
      PendingIntent pending = PendingIntent.getBroadcast(context, sessionId, callback, flags);
      sPendingInstall.set(promise);
      Log.i(TAG, "commit da sessão " + sessionId + " (" + apk.length() + " bytes)");
      session.commit(pending.getIntentSender());
    } catch (IOException | RuntimeException e) {
      session.abandon();
      throw e;
    } finally {
      session.close();
    }
  }

  /** Disparo do {@link UpdateWindowAlarm}; false = sem RN vivo para ouvir. */
  static boolean emitUpdateWindow() {
    ReactApplicationContext context = sReactContext;
    if (context == null || !context.hasActiveReactInstance()) {
      return false;
    }
    RnEvents.emit(context, UpdateWindowAlarm.EVENT, Arguments.createMap());
    return true;
  }

  @ReactMethod
  public void releaseUpdateWindowWakeLock() {
    UpdateWindowAlarm.releaseWakeLock();
  }

  /**
   * Status vindo do {@link AppUpdateStatusReceiver}. O primeiro status
   * resolve a promise do {@link #install}; todos viram evento, porque a
   * recusa do operador na confirmação chega depois de a promise já ter
   * resolvido com {@code pending_user_action}.
   */
  static void onInstallStatus(String status, String code, String message) {
    Log.i(TAG, "status da instalação: " + status + " " + code + " " + message);
    Promise promise = sPendingInstall.getAndSet(null);
    if (promise != null) {
      if ("failure".equals(status)) {
        promise.reject(code, message != null ? message : code);
      } else {
        WritableMap result = Arguments.createMap();
        result.putString("status", status);
        promise.resolve(result);
      }
    }
    ReactApplicationContext context = sReactContext;
    if (context != null) {
      WritableMap event = Arguments.createMap();
      event.putString("status", status);
      event.putString("code", code);
      event.putString("message", message);
      RnEvents.emit(context, EVENT_STATUS, event);
    }
  }
}
