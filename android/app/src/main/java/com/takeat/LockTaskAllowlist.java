package com.takeat;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;

import java.util.ArrayList;
import java.util.List;

/**
 * Allowlist do lock task (kiosk) — packages de apps EXTERNOS que precisam
 * abrir por cima do totem, resolvidos por action pra cobrir flavors.
 *
 * Hoje a lista está VAZIA: o TEF é a CliSiTef EMBARCADA (ESTR-183), que roda
 * dentro do próprio processo e não abre activity de terceiro. O m-SiTef, que
 * era a única entrada aqui, foi aposentado. Se algum dia entrar um TEF/
 * periférico por Intent, basta acrescentar a action nesta lista — a política
 * de kiosk não conhece driver nenhum (era o KioskModule chamando método do
 * MsitefModule antes).
 */
final class LockTaskAllowlist {

  private static final String[] EXTERNAL_ACTIONS = {};

  private LockTaskAllowlist() {}

  /** Packages que resolvem uma action (helper genérico). */
  static List<String> packagesForAction(PackageManager pm, String action) {
    List<String> packages = new ArrayList<>();
    List<ResolveInfo> infos = pm.queryIntentActivities(new Intent(action), 0);
    for (ResolveInfo info : infos) {
      if (info.activityInfo != null) {
        packages.add(info.activityInfo.packageName);
      }
    }
    return packages;
  }

  /** Allowlist completa: o próprio totem + os apps externos resolvidos. */
  static List<String> resolve(String ownPackage, PackageManager pm) {
    List<String> packages = new ArrayList<>();
    packages.add(ownPackage);
    for (String action : EXTERNAL_ACTIONS) {
      packages.addAll(packagesForAction(pm, action));
    }
    return packages;
  }
}
