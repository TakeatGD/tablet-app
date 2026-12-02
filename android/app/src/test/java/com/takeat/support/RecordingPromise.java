package com.takeat.support;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.WritableMap;

/**
 * {@link Promise} fake que captura resolve/reject sem passar pela bridge nativa.
 *
 * <p>Mais legível do que {@code mock(Promise.class)} + {@code ArgumentCaptor}: os
 * campos ficam expostos para asserção direta ({@code p.resolved}, {@code p.rejectCode},
 * {@code p.resolveValue}). Todas as 11 sobrecargas de {@code reject} do RN 0.71
 * desembocam em {@link #record}, então o teste sempre encontra o código no mesmo
 * lugar independentemente de qual overload o módulo chamou.
 *
 * <p>Não é thread-safe de propósito — os testes rodam o núcleo dos módulos inline
 * (ver {@link InlineExecutor}).
 */
public final class RecordingPromise implements Promise {

  public boolean resolved = false;
  public boolean rejected = false;
  public int resolveCount = 0;
  public int rejectCount = 0;

  public Object resolveValue = null;
  public String rejectCode = null;
  public String rejectMessage = null;
  public Throwable rejectThrowable = null;
  public WritableMap rejectUserInfo = null;

  /** true se resolveu OU rejeitou exatamente uma vez (útil p/ detectar double-settle). */
  public boolean settledOnce() {
    return (resolveCount + rejectCount) == 1;
  }

  /** O map resolvido, já tipado como {@link WritableMap} (o caso comum dos módulos). */
  public WritableMap resolvedMap() {
    return (WritableMap) resolveValue;
  }

  @Override
  public void resolve(Object value) {
    resolved = true;
    resolveCount++;
    resolveValue = value;
  }

  private void record(
      String code, String message, Throwable throwable, WritableMap userInfo) {
    rejected = true;
    rejectCount++;
    rejectCode = code;
    if (message != null) {
      rejectMessage = message;
    } else if (throwable != null) {
      rejectMessage = throwable.getMessage();
    }
    if (throwable != null) {
      rejectThrowable = throwable;
    }
    if (userInfo != null) {
      rejectUserInfo = userInfo;
    }
  }

  @Override
  public void reject(String code, String message) {
    record(code, message, null, null);
  }

  @Override
  public void reject(String code, Throwable throwable) {
    record(code, null, throwable, null);
  }

  @Override
  public void reject(String code, String message, Throwable throwable) {
    record(code, message, throwable, null);
  }

  @Override
  public void reject(Throwable throwable) {
    record("EUNSPECIFIED", null, throwable, null);
  }

  @Override
  public void reject(Throwable throwable, WritableMap userInfo) {
    record("EUNSPECIFIED", null, throwable, userInfo);
  }

  @Override
  public void reject(String code, WritableMap userInfo) {
    record(code, null, null, userInfo);
  }

  @Override
  public void reject(String code, Throwable throwable, WritableMap userInfo) {
    record(code, null, throwable, userInfo);
  }

  @Override
  public void reject(String code, String message, WritableMap userInfo) {
    record(code, message, null, userInfo);
  }

  @Override
  public void reject(
      String code, String message, Throwable throwable, WritableMap userInfo) {
    record(code, message, throwable, userInfo);
  }

  @Override
  @Deprecated
  public void reject(String message) {
    record("EUNSPECIFIED", message, null, null);
  }
}
