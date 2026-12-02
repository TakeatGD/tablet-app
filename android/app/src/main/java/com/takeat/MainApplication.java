package com.takeat;

import android.app.Application;
import com.facebook.react.PackageList;
import com.facebook.react.ReactApplication;
import com.facebook.react.ReactNativeHost;
import com.facebook.react.ReactPackage;
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint;
import com.facebook.react.defaults.DefaultReactNativeHost;
import com.facebook.soloader.SoLoader;
import java.util.List;

public class MainApplication extends Application implements ReactApplication {

  private final ReactNativeHost mReactNativeHost =
      new DefaultReactNativeHost(this) {
        @Override
        public boolean getUseDeveloperSupport() {
          return BuildConfig.DEBUG;
        }

        @Override
        protected List<ReactPackage> getPackages() {
          @SuppressWarnings("UnnecessaryLocalVariable")
          List<ReactPackage> packages = new PackageList(this).getPackages();
          packages.add(new MyAppPackage());
          return packages;
        }

        @Override
        protected String getJSMainModuleName() {
          return "index";
        }

        @Override
        protected boolean isNewArchEnabled() {
          return BuildConfig.IS_NEW_ARCHITECTURE_ENABLED;
        }

        @Override
        protected Boolean isHermesEnabled() {
          return BuildConfig.IS_HERMES_ENABLED;
        }
      };

  @Override
  public ReactNativeHost getReactNativeHost() {
    return mReactNativeHost;
  }

  @Override
  public void onCreate() {
    super.onCreate();
    SoLoader.init(this, /* native exopackage */ false);
    // Devtools do WebView em build debug: o bundle do assembleDevDebug roda com
    // __DEV__=false, então a prop webviewDebuggingEnabled={__DEV__} do App.tsx
    // não liga o socket webview_devtools_remote que o rig CDP precisa.
    // BuildConfig.DEBUG só é true em buildType debug — nunca vaza pro release.
    if (BuildConfig.DEBUG) {
      android.webkit.WebView.setWebContentsDebuggingEnabled(true);
    }
    // Nav bar escondida a nível de sistema (0806-02 / B8) — cobre o diálogo de
    // tampa do Sunmi OS. Roda em TODO start de processo (boot, relaunch do
    // KeepAliveService, restart pós-crash/update). No-op sem WRITE_SECURE_SETTINGS.
    ImmersivePolicy.enforce(this);
    if (BuildConfig.IS_NEW_ARCHITECTURE_ENABLED) {
      // If you opted-in for the New Architecture, we load the native entry point for this app.
      DefaultNewArchitectureEntryPoint.load();
    }
    // Token persistido (Bearer do HELLO/PAY, via setAuthToken) semeia
    // o static no boot — sem isto o crash report JS só enviaria depois da
    // primeira venda do processo.
    LoggingModule.setStaticAuthToken(LoggingModule.getAuthTokenFromPrefs(this));
    // Antes do sendPendingCrashReport, o primeiro emissor do processo: semeado
    // depois, o crash report do boot anterior sairia sem terminal.
    LoggingModule.seedStatics(this);
    LoggingModule.seedBackendUrlFromPrefs(this);
    NativeCrashHandler.sendPendingCrashReport(this);
    UpdateWindowAlarm.schedule(this);
    Thread.setDefaultUncaughtExceptionHandler(new NativeCrashHandler(this));
  }

  /**
   * Aperto de memória do sistema. Mora aqui, na Application, e não numa
   * Activity: o sinal vale para o PROCESSO, e é justamente quando o renderer
   * do WebView morre que ele precisa estar gravado — a Activity pode estar no
   * meio de uma recriação.
   */
  @Override
  public void onTrimMemory(int level) {
    super.onTrimMemory(level);
    MemoryPressureModule.noteTrim(this, level);
  }
}
