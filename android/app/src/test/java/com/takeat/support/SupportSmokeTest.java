package com.takeat.support;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.JavaOnlyMap;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.WritableMap;

import org.junit.Test;

/**
 * Smoke da infra Java de teste (Fase 0). NÃO exercita módulo de produção — só
 * confirma que os 5 helpers compilam e se comportam como o plano assume. Serve
 * de guarda: se o classpath de {@code testImplementation} perder {@code JavaOnlyMap}
 * ou o mockito-inline não mockar {@code Arguments}, este teste falha antes de
 * qualquer suíte de módulo.
 */
public class SupportSmokeTest {

  /** Alvo de reflection: campo private + método private (estático e de instância). */
  private static final class Probe {
    private String field = "inicial";

    private String greet(String who) {
      return "oi " + who + " / " + field;
    }

    private static int twice(int n) {
      return n * 2;
    }

    private void boom() {
      throw new IllegalStateException("estourou");
    }
  }

  @Test
  public void recordingPromise_capturaResolveEReject() {
    RecordingPromise p = new RecordingPromise();
    p.resolve(Boolean.TRUE);
    assertTrue(p.resolved);
    assertEquals(Boolean.TRUE, p.resolveValue);
    assertTrue(p.settledOnce());

    RecordingPromise r = new RecordingPromise();
    r.reject("LIB_UNAVAILABLE", "sem lib");
    assertTrue(r.rejected);
    assertEquals("LIB_UNAVAILABLE", r.rejectCode);
    assertEquals("sem lib", r.rejectMessage);
    assertTrue(r.settledOnce());

    // double-settle não deve parecer "settled once".
    RecordingPromise d = new RecordingPromise();
    d.resolve(null);
    d.resolve(null);
    assertFalse(d.settledOnce());
    assertEquals(2, d.resolveCount);
  }

  @Test
  public void recordingPromise_rejectComThrowableDerivaMensagem() {
    RecordingPromise p = new RecordingPromise();
    p.reject("FINISH_FAILED", new RuntimeException("falhou aqui"));
    assertEquals("FINISH_FAILED", p.rejectCode);
    assertEquals("falhou aqui", p.rejectMessage);
    assertTrue(p.rejectThrowable instanceof RuntimeException);
  }

  @Test
  public void readableMaps_of_eBuilder() {
    ReadableMap m = ReadableMaps.of("functionId", 3, "amount", "1000", "confirm", true);
    assertEquals(3, m.getInt("functionId"));
    assertEquals("1000", m.getString("amount"));
    assertTrue(m.getBoolean("confirm"));

    ReadableMap b = ReadableMaps.builder().put("k", 1.5).putNull("z").build();
    assertEquals(1.5, b.getDouble("k"), 0.0001);
    assertTrue(b.isNull("z"));
  }

  @Test
  public void nativeReflect_campoEMetodoPrivate() {
    Probe probe = new Probe();
    NativeReflect.setField(probe, "field", "injetado");
    assertEquals("injetado", NativeReflect.<String>getField(probe, "field"));

    Object out =
        NativeReflect.invoke(
            probe, "greet", new Class<?>[] {String.class}, "mundo");
    assertEquals("oi mundo / injetado", out);

    Object twice =
        NativeReflect.invokeStatic(
            Probe.class, "twice", new Class<?>[] {int.class}, 21);
    assertEquals(42, twice);
  }

  @Test
  public void nativeReflect_desembrulhaExcecaoDoAlvo() {
    Probe probe = new Probe();
    try {
      NativeReflect.invoke(probe, "boom", NativeReflect.NO_PARAMS);
      throw new AssertionError("deveria ter propagado");
    } catch (IllegalStateException e) {
      // desembrulhou a InvocationTargetException → exceção REAL do método.
      assertEquals("estourou", e.getMessage());
    }
  }

  @Test
  public void inlineExecutor_rodaInline() {
    InlineExecutor exec = new InlineExecutor();
    final boolean[] ran = {false};
    exec.execute(() -> ran[0] = true);
    assertTrue("execute deve rodar na thread chamadora", ran[0]);
    exec.shutdown();
    assertTrue(exec.isShutdown());
  }

  @Test
  public void rnBridgeSupport_argumentsCreateMapDaJavaOnly() {
    try (RnBridgeTestSupport rn = RnBridgeTestSupport.install()) {
      WritableMap map = Arguments.createMap();
      assertTrue(
          "Arguments.createMap() deve virar JavaOnlyMap sob o mock",
          map instanceof JavaOnlyMap);
      map.putString("kind", "probe");
      assertEquals("probe", ((ReadableMap) map).getString("kind"));

      // nenhum evento emitido ainda.
      assertTrue(rn.noEvents());
      assertNull(rn.lastEmitted());
      assertEquals(0, rn.emitCount());
    }
  }
}
