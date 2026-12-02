package com.takeat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;

import com.takeat.support.NativeReflect;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.shadows.ShadowPackageManager;

import java.util.List;

/**
 * {@code LockTaskAllowlist} (item #17) — resolução de packages da allowlist de
 * kiosk via {@link ShadowPackageManager}.
 *
 * <p>Estado atual do produto: {@code EXTERNAL_ACTIONS} está VAZIA (o TEF é a
 * CliSiTef embarcada), então {@code resolve()} devolve só o próprio package. O
 * helper {@code packagesForAction} continua exercitado com 0/1/N resolvers e o
 * ramo defensivo {@code activityInfo == null}.
 */
@RunWith(RobolectricTestRunner.class)
public class LockTaskAllowlistTest {

  private static final String ACTION = "com.takeat.test.EXTERNAL_TEF";

  private PackageManager pm;
  private ShadowPackageManager shadowPm;

  @Before
  public void setUp() {
    pm = RuntimeEnvironment.getApplication().getPackageManager();
    shadowPm = shadowOf(pm);
  }

  private static ResolveInfo resolveInfoFor(String pkg) {
    ResolveInfo info = new ResolveInfo();
    ActivityInfo activityInfo = new ActivityInfo();
    activityInfo.packageName = pkg;
    activityInfo.name = pkg + ".MainActivity";
    info.activityInfo = activityInfo;
    return info;
  }

  private static List<String> packagesForAction(PackageManager pm, String action) {
    @SuppressWarnings("unchecked")
    List<String> out =
        (List<String>)
            NativeReflect.invokeStatic(
                LockTaskAllowlist.class,
                "packagesForAction",
                new Class<?>[] {PackageManager.class, String.class},
                pm,
                action);
    return out;
  }

  private static List<String> resolve(String ownPackage, PackageManager pm) {
    @SuppressWarnings("unchecked")
    List<String> out =
        (List<String>)
            NativeReflect.invokeStatic(
                LockTaskAllowlist.class,
                "resolve",
                new Class<?>[] {String.class, PackageManager.class},
                ownPackage,
                pm);
    return out;
  }

  /* ----------------------- packagesForAction ----------------------- */

  @Test
  public void packagesForAction_noResolvers_returnsEmpty() {
    List<String> result = packagesForAction(pm, ACTION);
    assertTrue(result.isEmpty());
  }

  @Test
  public void packagesForAction_oneResolver_returnsPackage() {
    shadowPm.addResolveInfoForIntent(new Intent(ACTION), resolveInfoFor("com.example.tef"));

    List<String> result = packagesForAction(pm, ACTION);

    assertEquals(1, result.size());
    assertEquals("com.example.tef", result.get(0));
  }

  @Test
  public void packagesForAction_manyResolvers_returnsAll() {
    shadowPm.addResolveInfoForIntent(new Intent(ACTION), resolveInfoFor("com.a.pay"));
    shadowPm.addResolveInfoForIntent(new Intent(ACTION), resolveInfoFor("com.b.pay"));

    List<String> result = packagesForAction(pm, ACTION);

    assertTrue(result.contains("com.a.pay"));
    assertTrue(result.contains("com.b.pay"));
  }

  @Test
  public void packagesForAction_nullActivityInfo_isSkipped() {
    ResolveInfo bad = new ResolveInfo(); // activityInfo == null
    shadowPm.addResolveInfoForIntent(new Intent(ACTION), bad);
    shadowPm.addResolveInfoForIntent(new Intent(ACTION), resolveInfoFor("com.good.tef"));

    List<String> result = packagesForAction(pm, ACTION);

    // o resolver sem activityInfo não vira NPE nem entra na lista
    assertFalse(result.contains(null));
    assertTrue(result.contains("com.good.tef"));
  }

  /* --------------------------- resolve --------------------------- */

  @Test
  public void resolve_returnsOnlyOwnPackage_whenNoExternalActions() {
    // EXTERNAL_ACTIONS vazia hoje → só o próprio totem, mesmo com resolvers
    // registrados para outras actions.
    shadowPm.addResolveInfoForIntent(new Intent(ACTION), resolveInfoFor("com.example.tef"));

    List<String> result = resolve("com.takeat.totem", pm);

    assertEquals(1, result.size());
    assertEquals("com.takeat.totem", result.get(0));
  }

  @Test
  public void externalActionsIsEmpty_invariant() {
    // Guarda: se alguém acrescentar uma action aqui sem atualizar os testes,
    // esta invariante quebra e força a revisão.
    String[] actions =
        NativeReflect.getStaticField(LockTaskAllowlist.class, "EXTERNAL_ACTIONS");
    assertEquals(0, actions.length);
  }
}
