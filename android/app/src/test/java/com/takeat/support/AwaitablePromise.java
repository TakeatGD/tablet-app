package com.takeat.support;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.WritableMap;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * {@link Promise} fake para testes de CONCORRÊNCIA REAL (executors de
 * verdade, threads distintas): o {@link RecordingPromise} é single-thread de
 * propósito — campos sem volatile, lidos de outra thread seriam data race
 * exatamente do tipo que estes testes existem para caçar.
 *
 * <p>Aqui o settle conta um latch: {@link #await} dá o happens-before, e SÓ
 * depois de um await true os getters podem ser lidos com segurança.
 * {@link #settled()} é seguro a qualquer momento (só olha o latch).
 */
public final class AwaitablePromise implements Promise {

  private final CountDownLatch settled = new CountDownLatch(1);
  private volatile boolean resolved = false;
  private volatile boolean rejected = false;
  private volatile Object resolveValue = null;
  private volatile String rejectCode = null;

  /** true se liquidou dentro do prazo (e estabelece o happens-before). */
  public boolean await(long timeout, TimeUnit unit)
      throws InterruptedException {
    return settled.await(timeout, unit);
  }

  public boolean settled() {
    return settled.getCount() == 0;
  }

  public boolean resolved() {
    return resolved;
  }

  public boolean rejected() {
    return rejected;
  }

  public Object resolveValue() {
    return resolveValue;
  }

  public String rejectCode() {
    return rejectCode;
  }

  @Override
  public void resolve(Object value) {
    resolveValue = value;
    resolved = true;
    settled.countDown();
  }

  private void record(String code) {
    rejectCode = code;
    rejected = true;
    settled.countDown();
  }

  @Override
  public void reject(String code, String message) {
    record(code);
  }

  @Override
  public void reject(String code, Throwable throwable) {
    record(code);
  }

  @Override
  public void reject(String code, String message, Throwable throwable) {
    record(code);
  }

  @Override
  public void reject(Throwable throwable) {
    record("EUNSPECIFIED");
  }

  @Override
  public void reject(Throwable throwable, WritableMap userInfo) {
    record("EUNSPECIFIED");
  }

  @Override
  public void reject(String code, WritableMap userInfo) {
    record(code);
  }

  @Override
  public void reject(String code, Throwable throwable, WritableMap userInfo) {
    record(code);
  }

  @Override
  public void reject(String code, String message, WritableMap userInfo) {
    record(code);
  }

  @Override
  public void reject(
      String code, String message, Throwable throwable, WritableMap userInfo) {
    record(code);
  }

  @Override
  @Deprecated
  public void reject(String message) {
    record("EUNSPECIFIED");
  }
}
