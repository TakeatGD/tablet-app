package com.takeat.support;

import java.util.Collections;
import java.util.List;
import java.util.concurrent.AbstractExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * {@link java.util.concurrent.ExecutorService} que roda tudo INLINE na thread
 * chamadora. Injetado no campo {@code executor} do {@code SunmiK2PrinterModule}
 * (single-thread real) para que os {@code @ReactMethod} resolvam de forma
 * síncrona e o teste possa asseverar no mesmo turno, sem latch/sleep (plano D5).
 *
 * <p>{@code shutdown()} apenas marca a flag — {@code invalidate()} do módulo chama
 * {@code executor.shutdown()} e o teste não deve estourar por isso.
 */
public final class InlineExecutor extends AbstractExecutorService {

  private volatile boolean shutdown = false;

  @Override
  public void execute(Runnable command) {
    command.run();
  }

  @Override
  public void shutdown() {
    shutdown = true;
  }

  @Override
  public List<Runnable> shutdownNow() {
    shutdown = true;
    return Collections.emptyList();
  }

  @Override
  public boolean isShutdown() {
    return shutdown;
  }

  @Override
  public boolean isTerminated() {
    return shutdown;
  }

  @Override
  public boolean awaitTermination(long timeout, TimeUnit unit) {
    return true;
  }
}
