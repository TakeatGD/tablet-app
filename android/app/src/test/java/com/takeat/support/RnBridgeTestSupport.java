package com.takeat.support;

import static org.mockito.Mockito.mockStatic;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.JavaOnlyArray;
import com.facebook.react.bridge.JavaOnlyMap;
import com.takeat.RnEventsProbe;

import org.mockito.MockedStatic;

import java.util.List;

/**
 * Instala os dois seams que destravam asserções de <i>shape</i> em JVM pura
 * (plano D2):
 *
 * <ul>
 *   <li>{@code mockStatic(Arguments)} → {@code createMap()}/{@code createArray()}
 *       devolvem {@link JavaOnlyMap}/{@link JavaOnlyArray} (Java puro, sem SoLoader).
 *       Depois do refactor D-JAVA-MAP, Kiosk/Sunmi passaram a usar
 *       {@code Arguments.createMap()}, então este único mock cobre os três módulos.
 *   <li>Captura de {@link com.takeat.RnEvents#emit} via {@link RnEventsProbe}, para
 *       asseverar o evento emitido (ou a AUSÊNCIA dele — o ramo {@code default} do
 *       {@code onData}).
 * </ul>
 *
 * <p>Uso com try-with-resources (fecha os dois mocks estáticos na ordem certa):
 * <pre>
 *   try (RnBridgeTestSupport rn = RnBridgeTestSupport.install()) {
 *     ... exercita o módulo ...
 *     assertEquals("FiservSitefEvent", rn.lastEmitted().eventName);
 *   }
 * </pre>
 */
public final class RnBridgeTestSupport implements AutoCloseable {

  private final MockedStatic<Arguments> arguments;
  private final RnEventsProbe rnEvents;

  private RnBridgeTestSupport() {
    arguments = mockStatic(Arguments.class);
    arguments.when(Arguments::createMap).thenAnswer(i -> new JavaOnlyMap());
    arguments.when(Arguments::createArray).thenAnswer(i -> new JavaOnlyArray());
    rnEvents = RnEventsProbe.install();
  }

  public static RnBridgeTestSupport install() {
    return new RnBridgeTestSupport();
  }

  /** Todos os eventos emitidos, em ordem. */
  public List<RnEventsProbe.Emitted> emitted() {
    return rnEvents.emitted;
  }

  /** Último evento emitido, ou null. */
  public RnEventsProbe.Emitted lastEmitted() {
    return rnEvents.last();
  }

  /** Quantos eventos foram emitidos. */
  public int emitCount() {
    return rnEvents.emitted.size();
  }

  /** true se nenhum evento foi emitido (ramo {@code default} silencioso). */
  public boolean noEvents() {
    return rnEvents.none();
  }

  @Override
  public void close() {
    try {
      rnEvents.close();
    } finally {
      arguments.close();
    }
  }
}
