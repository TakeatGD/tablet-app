package com.takeat;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mockStatic;

import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.WritableMap;

import org.mockito.MockedStatic;

import java.util.ArrayList;
import java.util.List;

/**
 * Captura os eventos espontâneos ({@code FiservSitefEvent}/{@code SunmiK2PrinterEvent})
 * emitidos via {@link RnEvents#emit} sem tocar a bridge nativa.
 *
 * <p>Vive em {@code com.takeat} (não em {@code com.takeat.support}) DE PROPÓSITO:
 * {@link RnEvents} é {@code package-private final}, então só uma classe do mesmo
 * pacote consegue referenciá-la para o {@code mockStatic}. {@link com.takeat.support.RnBridgeTestSupport}
 * (outro pacote) agrega este probe. mockito-inline mocka a classe final.
 */
public final class RnEventsProbe implements AutoCloseable {

  /** Um emit capturado: contexto, nome do evento e o payload (WritableMap). */
  public static final class Emitted {
    public final ReactApplicationContext context;
    public final String eventName;
    public final WritableMap payload;

    Emitted(ReactApplicationContext context, String eventName, WritableMap payload) {
      this.context = context;
      this.eventName = eventName;
      this.payload = payload;
    }
  }

  private final MockedStatic<RnEvents> mock;
  public final List<Emitted> emitted = new ArrayList<>();

  private RnEventsProbe() {
    mock = mockStatic(RnEvents.class);
    mock.when(() -> RnEvents.emit(any(), anyString(), any()))
        .thenAnswer(
            inv -> {
              emitted.add(
                  new Emitted(
                      inv.getArgument(0), inv.getArgument(1), inv.getArgument(2)));
              return null;
            });
  }

  public static RnEventsProbe install() {
    return new RnEventsProbe();
  }

  /** Último evento emitido, ou null se nenhum. */
  public Emitted last() {
    return emitted.isEmpty() ? null : emitted.get(emitted.size() - 1);
  }

  /** true se NADA foi emitido — a asserção do ramo {@code default} silencioso. */
  public boolean none() {
    return emitted.isEmpty();
  }

  @Override
  public void close() {
    mock.close();
  }
}
