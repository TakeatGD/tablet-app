package com.takeat;

import android.util.Log;

import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;

/**
 * Emissão de evento espontâneo pro JS — implementação ÚNICA (antes cada
 * módulo tinha a sua, com robustez divergente: o Fiserv só engolia exceção,
 * o Sunmi só checava instância ativa). Aqui faz os dois: sem instância
 * ativa (reload do RN) o evento é descartado, e falha nunca volta pra
 * thread nativa que emitiu.
 */
final class RnEvents {

  private static final String TAG = "RnEvents";

  private RnEvents() {}

  static void emit(
      ReactApplicationContext context, String eventName, WritableMap payload) {
    try {
      if (!context.hasActiveReactInstance()) {
        return;
      }
      context
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
          .emit(eventName, payload);
    } catch (Exception e) {
      Log.w(TAG, "emit " + eventName + " falhou: " + e.getMessage());
    }
  }
}
