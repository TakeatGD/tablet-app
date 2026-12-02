package com.takeat;

import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;

import java.util.HashMap;
import java.util.Map;

/**
 * Expõe configuração de build (BuildConfig) para o JS.
 * TOTEM_URL vem de -PtotemUrl=... / env TOTEM_URL no build (ver app/build.gradle).
 */
public class TotemConfigModule extends ReactContextBaseJavaModule {

  TotemConfigModule(ReactApplicationContext context) {
    super(context);
  }

  @Override
  public String getName() {
    return "TotemConfigModule";
  }

  @Override
  public Map<String, Object> getConstants() {
    Map<String, Object> constants = new HashMap<>();
    constants.put("TOTEM_URL", BuildConfig.TOTEM_URL);
    constants.put("APP_VERSION", BuildConfig.VERSION_NAME);
    return constants;
  }
}
