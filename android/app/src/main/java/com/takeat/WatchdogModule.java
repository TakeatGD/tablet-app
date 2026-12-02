package com.takeat;

import android.content.ActivityNotFoundException;
import android.os.Build;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;

/**
 * Prova de vida da thread JS pro watchdog (P1 09/09): o App bate a cada
 * ~15s (useWatchdogHeartbeat) e o {@link WatchdogCore} — na HandlerThread
 * do {@link KeepAliveService} — trata silêncio prolongado (~5min, com
 * activity resumed e SEM transação TEF) como JS em wedge e reinicia o
 * processo. A 1ª batida é o que ARMA o vigia: boot lento nunca vira
 * restart-loop.
 */
public class WatchdogModule extends ReactContextBaseJavaModule {

  WatchdogModule(ReactApplicationContext context) {
    super(context);
  }

  @Override
  public String getName() {
    return "TotemWatchdog";
  }

  /** Batida barata, fire-and-forget: só estampa o relógio monotônico —
   *  nada de Promise/alocação (roda a cada 15s pra sempre). */
  @ReactMethod
  public void heartbeat() {
    KeepAliveService.noteJsHeartbeat();
  }

  /**
   * Desliga os três vigias, até alguém religar. Resolve o estado resultante.
   *
   * <p>Só a tela oculta chama isto, e ela é protegida por senha — a mesma do
   * supervisor TEF. É a porta que deixa um técnico usar o aparelho sem ele
   * puxar a tela de volta a cada dez segundos.
   *
   * <p>Sem prazo: fica desligado até o mesmo lugar religar. Quem avisa que o
   * totem está desprotegido é o {@code WatchdogBanner}, na tela.
   */
  @ReactMethod
  public void suspend(Promise promise) {
    WatchdogSuspension.suspend(getReactApplicationContext());
    KioskCover.hide();
    promise.resolve(status());
  }

  /** Religa na hora. */
  @ReactMethod
  public void resumeWatchdog(Promise promise) {
    WatchdogSuspension.resume(getReactApplicationContext());
    promise.resolve(status());
  }

  /** {@code {suspended}} — alimenta a faixa que avisa que o totem está
   *  desprotegido. */
  @ReactMethod
  public void getSuspensionStatus(Promise promise) {
    promise.resolve(status());
  }

  /**
   * {@code {allowed, via, sdkInt}} — se o watchdog, o auto-restart do TEF e
   * o boot conseguem trazer a tela de volta (ver {@link RelaunchPermission}).
   */
  @ReactMethod
  public void getRelaunchStatus(Promise promise) {
    String via = RelaunchPermission.via(getReactApplicationContext());
    WritableMap map = Arguments.createMap();
    map.putBoolean("allowed", !RelaunchPermission.VIA_NONE.equals(via));
    map.putString("via", via);
    map.putInt("sdkInt", Build.VERSION.SDK_INT);
    promise.resolve(map);
  }

  /** Abre a tela do Android do "Sobrepor a outros apps" deste app. Quem
   *  concede é o operador; o app só leva até lá. */
  @ReactMethod
  public void openRelaunchSettings(Promise promise) {
    ReactApplicationContext context = getReactApplicationContext();
    try {
      context.startActivity(RelaunchPermission.overlaySettingsIntent(context));
      promise.resolve(true);
    } catch (ActivityNotFoundException e) {
      try {
        context.startActivity(RelaunchPermission.appDetailsIntent(context));
        promise.resolve(true);
      } catch (RuntimeException fallback) {
        promise.reject("RELAUNCH_SETTINGS_FAILED", fallback.getMessage());
      }
    } catch (RuntimeException e) {
      promise.reject("RELAUNCH_SETTINGS_FAILED", e.getMessage());
    }
  }

  private WritableMap status() {
    WritableMap map = Arguments.createMap();
    map.putBoolean(
        "suspended",
        WatchdogSuspension.isSuspended(getReactApplicationContext()));
    return map;
  }
}
