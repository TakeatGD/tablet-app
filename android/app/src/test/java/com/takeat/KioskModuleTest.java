package com.takeat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.admin.DevicePolicyManager;
import android.content.Context;
import android.content.ContextWrapper;

import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.WritableMap;
import com.takeat.support.RecordingPromise;
import com.takeat.support.RnBridgeTestSupport;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.ArgumentCaptor;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

import java.util.Arrays;

/**
 * {@code KioskModule} (itens #15/#16) — política de kiosk.
 *
 * <p>Framework: mockar {@link Activity} instrumentada pelo Robolectric estoura
 * {@code NoSuchMethodError}, e as shadows {@code ShadowActivity.isLockTask()} /
 * {@code ActivityManager.getLockTaskModeState()} divergem entre compile e
 * runtime nesta versão. Por isso usamos uma <b>subclasse real</b> de Activity
 * ({@link FakeActivity}) que sobrescreve {@code startLockTask}/{@code stopLockTask}
 * e injeta mocks de DPM/AM via {@code getSystemService} — controle total, sem
 * tocar as shadows frágeis.
 *
 * <ul>
 *   <li>{@code enterKioskIfOwner}: só arma o lock task se for device owner; a
 *       allowlist ({@code setLockTaskPackages}) inclui o próprio package; e o
 *       {@code startLockTask} só dispara quando ainda não está em lock task.
 *   <li>{@code exitKiosk}: activity nula → reject; sucesso → {@code stopLockTask};
 *       exceção → reject.
 *   <li>{@code clearDeviceOwner}: activity nula → reject; não-owner → reject sem
 *       tocar no DPM; owner → {@code stopLockTask} ANTES do
 *       {@code clearDeviceOwnerApp} (a ordem é o invariante: sem DO o app perde
 *       o direito de sair do lock task); exceção → reject.
 *   <li>{@code getKioskStatus}: reporta owner × lock state.
 * </ul>
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 33)
public class KioskModuleTest {

  /** Activity real com hooks observáveis — sem Mockito sobre a Activity. */
  public static class FakeActivity extends Activity {
    DevicePolicyManager dpm;
    ActivityManager am;
    boolean lockStarted = false;
    boolean lockStopped = false;
    RuntimeException stopThrows = null;

    @Override
    public Object getSystemService(String name) {
      if (Context.DEVICE_POLICY_SERVICE.equals(name)) {
        return dpm;
      }
      if (Context.ACTIVITY_SERVICE.equals(name)) {
        return am;
      }
      return super.getSystemService(name);
    }

    @Override
    public void startLockTask() {
      lockStarted = true;
    }

    @Override
    public void stopLockTask() {
      if (stopThrows != null) {
        throw stopThrows;
      }
      lockStopped = true;
    }
  }

  private FakeActivity buildActivity() {
    FakeActivity a = Robolectric.buildActivity(FakeActivity.class).setup().get();
    a.dpm = mock(DevicePolicyManager.class);
    a.am = mock(ActivityManager.class);
    return a;
  }

  /* ---------------------- enterKioskIfOwner ---------------------- */

  @Test
  public void enterKiosk_notDeviceOwner_doesNothing() {
    FakeActivity activity = buildActivity();
    when(activity.dpm.isDeviceOwnerApp(activity.getPackageName())).thenReturn(false);

    KioskModule.enterKioskIfOwner(activity);

    verify(activity.dpm, never()).setLockTaskPackages(any(), any());
    assertFalse("não deve entrar em lock task sem owner", activity.lockStarted);
  }

  @Test
  public void enterKiosk_nullDpm_doesNotCrash() {
    FakeActivity activity = buildActivity();
    activity.dpm = null; // getSystemService(DEVICE_POLICY_SERVICE) → null

    KioskModule.enterKioskIfOwner(activity);

    assertFalse(activity.lockStarted);
  }

  @Test
  public void enterKiosk_owner_setsAllowlistWithOwnPackageAndStartsLockTask() {
    FakeActivity activity = buildActivity();
    when(activity.dpm.isDeviceOwnerApp(activity.getPackageName())).thenReturn(true);
    when(activity.am.getLockTaskModeState())
        .thenReturn(ActivityManager.LOCK_TASK_MODE_NONE);

    KioskModule.enterKioskIfOwner(activity);

    // allowlist = próprio totem (EXTERNAL_ACTIONS vazia hoje).
    ArgumentCaptor<String[]> packages = ArgumentCaptor.forClass(String[].class);
    verify(activity.dpm).setLockTaskPackages(any(), packages.capture());
    assertTrue(
        "allowlist deve conter o próprio package",
        Arrays.asList(packages.getValue()).contains(activity.getPackageName()));
    assertTrue("startLockTask deve disparar em LOCK_TASK_MODE_NONE", activity.lockStarted);
  }

  @Test
  public void enterKiosk_owner_alreadyLocked_doesNotStartAgain() {
    FakeActivity activity = buildActivity();
    when(activity.dpm.isDeviceOwnerApp(activity.getPackageName())).thenReturn(true);
    when(activity.am.getLockTaskModeState())
        .thenReturn(ActivityManager.LOCK_TASK_MODE_LOCKED);

    KioskModule.enterKioskIfOwner(activity);

    // 15.8/0804: já em lock task → nada a refazer (a allowlist só muda em
    // update do APK e é reaplicada na próxima ENTRADA no lock task; antes
    // o setLockTaskPackages rodava no DPM a cada onResume).
    verify(activity.dpm, org.mockito.Mockito.never())
        .setLockTaskPackages(any(), any());
    assertFalse("não deve re-entrar já estando em lock task", activity.lockStarted);
  }

  /* --------------------------- exitKiosk ------------------------- */

  private KioskModule moduleWithCurrentActivity(Activity current) {
    ReactApplicationContext ctx =
        new ReactApplicationContext(RuntimeEnvironment.getApplication());
    if (current != null) {
      ctx.onHostResume(current);
    }
    return new KioskModule(ctx);
  }

  @Test
  public void exitKiosk_noActivity_rejects() {
    KioskModule module = moduleWithCurrentActivity(null);
    RecordingPromise promise = new RecordingPromise();

    module.exitKiosk(promise);

    assertTrue(promise.rejected);
    assertEquals("NO_ACTIVITY", promise.rejectCode);
  }

  @Test
  public void exitKiosk_success_stopsLockTaskAndResolves() {
    FakeActivity current = buildActivity();
    KioskModule module = moduleWithCurrentActivity(current);
    RecordingPromise promise = new RecordingPromise();

    module.exitKiosk(promise);

    assertTrue("stopLockTask deve ser chamado", current.lockStopped);
    assertTrue(promise.resolved);
    assertEquals(Boolean.TRUE, promise.resolveValue);
  }

  @Test
  public void exitKiosk_stopLockTaskThrows_rejects() {
    FakeActivity current = buildActivity();
    current.stopThrows = new IllegalStateException("not in lock task");
    KioskModule module = moduleWithCurrentActivity(current);
    RecordingPromise promise = new RecordingPromise();

    module.exitKiosk(promise);

    assertTrue(promise.rejected);
    assertEquals("EXIT_KIOSK_FAILED", promise.rejectCode);
  }

  /* ------------------------ clearDeviceOwner --------------------- */

  @Test
  public void clearDeviceOwner_noActivity_rejects() {
    KioskModule module = moduleWithCurrentActivity(null);
    RecordingPromise promise = new RecordingPromise();

    module.clearDeviceOwner(promise);

    assertTrue(promise.rejected);
    assertEquals("NO_ACTIVITY", promise.rejectCode);
  }

  @Test
  public void clearDeviceOwner_notOwner_rejectsWithoutTouchingDpm() {
    FakeActivity current = buildActivity();
    when(current.dpm.isDeviceOwnerApp(current.getPackageName())).thenReturn(false);
    KioskModule module = moduleWithCurrentActivity(current);
    RecordingPromise promise = new RecordingPromise();

    module.clearDeviceOwner(promise);

    assertTrue(promise.rejected);
    assertEquals("NOT_DEVICE_OWNER", promise.rejectCode);
    verify(current.dpm, never()).clearDeviceOwnerApp(anyString());
    assertFalse("não deve mexer no lock task se não é owner", current.lockStopped);
  }

  /** O invariante da ordem: com o DO já removido o app não conseguiria mais
   *  sair do lock task, e o aparelho ficaria pinado sem dono. */
  @Test
  public void clearDeviceOwner_owner_stopsLockTaskBeforeClearing() {
    FakeActivity current = buildActivity();
    when(current.dpm.isDeviceOwnerApp(current.getPackageName())).thenReturn(true);
    when(current.am.getLockTaskModeState())
        .thenReturn(ActivityManager.LOCK_TASK_MODE_LOCKED);
    final boolean[] lockJaEncerrado = {false};
    doAnswer(
            inv -> {
              lockJaEncerrado[0] = current.lockStopped;
              return null;
            })
        .when(current.dpm)
        .clearDeviceOwnerApp(anyString());
    KioskModule module = moduleWithCurrentActivity(current);
    RecordingPromise promise = new RecordingPromise();

    module.clearDeviceOwner(promise);

    assertTrue("stopLockTask deve ser chamado", current.lockStopped);
    verify(current.dpm).clearDeviceOwnerApp(current.getPackageName());
    assertTrue(
        "clearDeviceOwnerApp deve rodar DEPOIS do stopLockTask",
        lockJaEncerrado[0]);
    assertTrue(promise.resolved);
    assertEquals(Boolean.TRUE, promise.resolveValue);
  }

  @Test
  public void clearDeviceOwner_ownerSemLockTask_naoChamaStopMasLimpa() {
    FakeActivity current = buildActivity();
    when(current.dpm.isDeviceOwnerApp(current.getPackageName())).thenReturn(true);
    when(current.am.getLockTaskModeState())
        .thenReturn(ActivityManager.LOCK_TASK_MODE_NONE);
    KioskModule module = moduleWithCurrentActivity(current);
    RecordingPromise promise = new RecordingPromise();

    module.clearDeviceOwner(promise);

    assertFalse("sem lock task ativo não há o que encerrar", current.lockStopped);
    verify(current.dpm).clearDeviceOwnerApp(current.getPackageName());
    assertTrue(promise.resolved);
  }

  @Test
  public void clearDeviceOwner_dpmThrows_rejects() {
    FakeActivity current = buildActivity();
    when(current.dpm.isDeviceOwnerApp(current.getPackageName())).thenReturn(true);
    when(current.am.getLockTaskModeState())
        .thenReturn(ActivityManager.LOCK_TASK_MODE_NONE);
    doThrow(new SecurityException("not device owner"))
        .when(current.dpm)
        .clearDeviceOwnerApp(anyString());
    KioskModule module = moduleWithCurrentActivity(current);
    RecordingPromise promise = new RecordingPromise();

    module.clearDeviceOwner(promise);

    assertTrue(promise.rejected);
    assertEquals("CLEAR_DEVICE_OWNER_FAILED", promise.rejectCode);
  }

  /* ------------------------- getKioskStatus ---------------------- */

  /** ReactApplicationContext cujo base devolve mocks de DPM/AM. */
  private ReactApplicationContext statusContext(boolean owner, int lockState) {
    DevicePolicyManager dpm = mock(DevicePolicyManager.class);
    ActivityManager am = mock(ActivityManager.class);
    when(dpm.isDeviceOwnerApp(any())).thenReturn(owner);
    when(am.getLockTaskModeState()).thenReturn(lockState);

    // getKioskStatus lê via getReactApplicationContext().getSystemService — o
    // ContextWrapper base NÃO é consultado (o ReactApplicationContext resolve o
    // serviço por conta própria), por isso a delegação não pegava. Com spy os
    // stubs ficam no próprio contexto que o módulo usa.
    ReactApplicationContext context =
        spy(new ReactApplicationContext(RuntimeEnvironment.getApplication()));
    doReturn(dpm).when(context).getSystemService(Context.DEVICE_POLICY_SERVICE);
    doReturn(am).when(context).getSystemService(Context.ACTIVITY_SERVICE);
    return context;
  }

  @Test
  public void getKioskStatus_ownerAndLocked() {
    try (RnBridgeTestSupport rn = RnBridgeTestSupport.install()) {
      KioskModule module =
          new KioskModule(statusContext(true, ActivityManager.LOCK_TASK_MODE_LOCKED));
      RecordingPromise promise = new RecordingPromise();

      module.getKioskStatus(promise);

      WritableMap map = promise.resolvedMap();
      assertTrue(map.getBoolean("isDeviceOwner"));
      assertTrue(map.getBoolean("inLockTask"));
    }
  }

  @Test
  public void getKioskStatus_notOwnerNotLocked() {
    try (RnBridgeTestSupport rn = RnBridgeTestSupport.install()) {
      KioskModule module =
          new KioskModule(statusContext(false, ActivityManager.LOCK_TASK_MODE_NONE));
      RecordingPromise promise = new RecordingPromise();

      module.getKioskStatus(promise);

      WritableMap map = promise.resolvedMap();
      assertFalse(map.getBoolean("isDeviceOwner"));
      assertFalse(map.getBoolean("inLockTask"));
    }
  }

  @Test
  public void getKioskStatus_pinnedLockStateCountsAsInLockTask() {
    try (RnBridgeTestSupport rn = RnBridgeTestSupport.install()) {
      // Qualquer estado != NONE conta como inLockTask (screen pinning inclusive).
      KioskModule module =
          new KioskModule(statusContext(false, ActivityManager.LOCK_TASK_MODE_PINNED));
      RecordingPromise promise = new RecordingPromise();

      module.getKioskStatus(promise);

      WritableMap map = promise.resolvedMap();
      assertFalse(map.getBoolean("isDeviceOwner"));
      assertTrue(map.getBoolean("inLockTask"));
    }
  }
}
