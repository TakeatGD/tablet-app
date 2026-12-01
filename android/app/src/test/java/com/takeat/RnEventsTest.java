package com.takeat;

import static org.junit.Assert.assertFalse;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import android.util.Log;

import com.facebook.react.bridge.JavaOnlyMap;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import com.facebook.react.modules.core.DeviceEventManagerModule.RCTDeviceEventEmitter;

import org.junit.Test;
import org.mockito.MockedStatic;

/**
 * Cobre {@link RnEvents#emit} — a implementação ÚNICA de emissão de evento
 * espontâneo pro JS (plano-native-java item 18). Roda em JVM pura (sem
 * Robolectric): o {@link ReactApplicationContext} é mockado, então nenhuma
 * classe nativa (SoLoader) é tocada. Este teste exercita o emit REAL — não usa
 * o {@link RnEventsProbe} (que mockaria a própria classe sob teste).
 */
public class RnEventsTest {

  private static final String EVENT = "SunmiK2PrinterEvent";

  private WritableMap payload() {
    WritableMap m = new JavaOnlyMap();
    m.putString("kind", "STATUS");
    return m;
  }

  /**
   * Sem instância RN ativa (reload do RN em andamento) o evento é DESCARTADO:
   * {@code getJSModule} nunca é chamado. Invariante-chave — emitir num contexto
   * morto derrubaria a thread nativa.
   */
  @Test
  public void semInstanciaAtiva_descartaSemChamarGetJSModule() {
    ReactApplicationContext ctx = mock(ReactApplicationContext.class);
    when(ctx.hasActiveReactInstance()).thenReturn(false);

    RnEvents.emit(ctx, EVENT, payload());

    verify(ctx, never()).getJSModule(any());
  }

  /** Com instância ativa, encaminha para o RCTDeviceEventEmitter com nome+payload. */
  @Test
  public void comInstanciaAtiva_emiteNoEventEmitter() {
    ReactApplicationContext ctx = mock(ReactApplicationContext.class);
    RCTDeviceEventEmitter emitter = mock(RCTDeviceEventEmitter.class);
    when(ctx.hasActiveReactInstance()).thenReturn(true);
    when(ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class))
        .thenReturn(emitter);

    WritableMap p = payload();
    RnEvents.emit(ctx, EVENT, p);

    verify(emitter).emit(EVENT, p);
  }

  /**
   * Se o emit lança, o catch engole (Log.w) e NÃO propaga para a thread nativa
   * que chamou. Sem o {@code mockStatic(Log)} o próprio {@code Log.w} do catch
   * lançaria "not mocked" em JVM pura — mockamos para provar que o único
   * caminho de saída é o log, sem exceção escapando.
   */
  @Test
  public void emitLanca_engoleEfazLogSemPropagar() {
    ReactApplicationContext ctx = mock(ReactApplicationContext.class);
    when(ctx.hasActiveReactInstance()).thenReturn(true);
    when(ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class))
        .thenThrow(new RuntimeException("bridge morta"));

    try (MockedStatic<Log> log = mockStatic(Log.class)) {
      // Não deve lançar.
      RnEvents.emit(ctx, EVENT, payload());
      log.verify(() -> Log.w(anyString(), anyString()));
    }

    // (sanity) chegou aqui sem exceção propagada.
    assertFalse(false);
  }
}
