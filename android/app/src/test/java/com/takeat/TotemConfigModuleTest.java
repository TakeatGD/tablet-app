package com.takeat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;

import com.facebook.react.bridge.ReactApplicationContext;

import java.util.Map;

import org.junit.Test;

/**
 * Cobre {@link TotemConfigModule} (plano-native-java item 23): expõe
 * {@code BuildConfig.TOTEM_URL}/{@code VERSION_NAME} pro JS. Roda em JVM pura —
 * {@code getConstants}/{@code getName} não tocam o Context; o
 * {@link ReactApplicationContext} é só um mock passado ao super. Os valores vêm
 * do {@code BuildConfig} gerado do flavor sob teste (devDebug).
 */
public class TotemConfigModuleTest {

  private TotemConfigModule module() {
    return new TotemConfigModule(mock(ReactApplicationContext.class));
  }

  @Test
  public void getName_ehTotemConfigModule() {
    assertEquals("TotemConfigModule", module().getName());
  }

  @Test
  public void getConstants_exponeUrlEVersaoDoBuildConfig() {
    Map<String, Object> constants = module().getConstants();

    assertTrue("deve expor TOTEM_URL", constants.containsKey("TOTEM_URL"));
    assertTrue("deve expor APP_VERSION", constants.containsKey("APP_VERSION"));

    assertEquals(BuildConfig.TOTEM_URL, constants.get("TOTEM_URL"));
    assertEquals(BuildConfig.VERSION_NAME, constants.get("APP_VERSION"));
  }
}
