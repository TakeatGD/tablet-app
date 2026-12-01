package com.takeat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import com.facebook.react.bridge.JavaOnlyMap;
import com.facebook.react.bridge.WritableMap;

import org.junit.Test;

/**
 * Smoke do {@link RnEventsProbe}. Vive em {@code com.takeat} (não em
 * {@code com.takeat.support}) porque só o mesmo pacote enxerga o
 * {@code package-private RnEvents.emit} — o motivo de o probe existir separado
 * do {@link com.takeat.support.RnBridgeTestSupport}.
 */
public class RnEventsProbeSmokeTest {

  @Test
  public void capturaEmit() {
    try (RnEventsProbe probe = RnEventsProbe.install()) {
      assertTrue(probe.none());

      WritableMap payload = new JavaOnlyMap();
      payload.putString("kind", "STATUS");
      RnEvents.emit(null, "SunmiK2PrinterEvent", payload);

      assertEquals(1, probe.emitted.size());
      assertEquals("SunmiK2PrinterEvent", probe.last().eventName);
      assertSame(payload, probe.last().payload);
    }
  }
}
