package com.takeat.support;

import com.facebook.react.bridge.JavaOnlyArray;
import com.facebook.react.bridge.JavaOnlyMap;
import com.facebook.react.bridge.ReadableArray;
import com.facebook.react.bridge.ReadableMap;

/**
 * Builder de {@link ReadableMap} de entrada (params de {@code startPayment}/
 * {@code finishPending}/{@code configure}/{@code sendLog}) via {@link JavaOnlyMap} —
 * implementação 100% Java (HashMap), sem SoLoader/JNI, então roda em JVM pura ao
 * contrário de {@code WritableNativeMap} (plano D2).
 *
 * <p>Dois estilos:
 * <pre>
 *   ReadableMap p = ReadableMaps.of("functionId", 3, "amount", "1000");
 *   ReadableMap p = ReadableMaps.builder().put("confirm", true).build();
 * </pre>
 */
public final class ReadableMaps {

  private ReadableMaps() {}

  public static Builder builder() {
    return new Builder();
  }

  /**
   * Varargs de pares chave/valor. Chave sempre {@link String}; valor
   * {@link String}/{@link Integer}/{@link Double}/{@link Boolean}/{@code null}/
   * {@link ReadableMap}/{@link ReadableArray}. Número ímpar de args → erro.
   */
  public static ReadableMap of(Object... keyValues) {
    if (keyValues.length % 2 != 0) {
      throw new IllegalArgumentException(
          "of(...) exige pares chave/valor; recebeu " + keyValues.length + " args");
    }
    Builder b = new Builder();
    for (int i = 0; i < keyValues.length; i += 2) {
      Object key = keyValues[i];
      if (!(key instanceof String)) {
        throw new IllegalArgumentException("chave não-String na posição " + i);
      }
      b.putObject((String) key, keyValues[i + 1]);
    }
    return b.build();
  }

  public static final class Builder {
    private final JavaOnlyMap map = new JavaOnlyMap();

    public Builder put(String key, String value) {
      map.putString(key, value);
      return this;
    }

    public Builder put(String key, int value) {
      map.putInt(key, value);
      return this;
    }

    public Builder put(String key, double value) {
      map.putDouble(key, value);
      return this;
    }

    public Builder put(String key, boolean value) {
      map.putBoolean(key, value);
      return this;
    }

    public Builder put(String key, ReadableMap value) {
      map.putMap(key, value);
      return this;
    }

    public Builder put(String key, ReadableArray value) {
      map.putArray(key, value);
      return this;
    }

    public Builder putNull(String key) {
      map.putNull(key);
      return this;
    }

    /** Despacho por tipo em runtime (usado pelo {@link #of}). */
    public Builder putObject(String key, Object value) {
      if (value == null) {
        map.putNull(key);
      } else if (value instanceof String) {
        map.putString(key, (String) value);
      } else if (value instanceof Integer) {
        map.putInt(key, (Integer) value);
      } else if (value instanceof Long) {
        map.putInt(key, (int) (long) (Long) value);
      } else if (value instanceof Double) {
        map.putDouble(key, (Double) value);
      } else if (value instanceof Float) {
        map.putDouble(key, (double) (float) (Float) value);
      } else if (value instanceof Boolean) {
        map.putBoolean(key, (Boolean) value);
      } else if (value instanceof ReadableMap) {
        map.putMap(key, (ReadableMap) value);
      } else if (value instanceof ReadableArray) {
        map.putArray(key, (ReadableArray) value);
      } else {
        throw new IllegalArgumentException(
            "tipo não suportado para '" + key + "': " + value.getClass());
      }
      return this;
    }

    public ReadableMap build() {
      return map;
    }
  }

  /** Array de entrada via {@link JavaOnlyArray} (mesma lógica de tipos). */
  public static ReadableArray array(Object... values) {
    JavaOnlyArray arr = new JavaOnlyArray();
    for (Object v : values) {
      if (v == null) {
        arr.pushNull();
      } else if (v instanceof String) {
        arr.pushString((String) v);
      } else if (v instanceof Integer) {
        arr.pushInt((Integer) v);
      } else if (v instanceof Double) {
        arr.pushDouble((Double) v);
      } else if (v instanceof Boolean) {
        arr.pushBoolean((Boolean) v);
      } else if (v instanceof ReadableMap) {
        arr.pushMap((ReadableMap) v);
      } else if (v instanceof ReadableArray) {
        arr.pushArray((ReadableArray) v);
      } else {
        throw new IllegalArgumentException("tipo não suportado: " + v.getClass());
      }
    }
    return arr;
  }
}
