package com.takeat;

import android.content.ContentResolver;
import android.content.Context;
import android.provider.Settings;
import android.util.Log;

/**
 * Esconde a barra de navegação a NÍVEL DE SISTEMA via {@code policy_control}
 * (achado 0806-02 / item B8). Diferente do immersive per-window da
 * {@link MainActivity}, essa política é lida pelo WindowManagerPolicy e vale
 * mesmo quando a janela COM FOCO é um diálogo de sistema (ex.: alerta de tampa
 * da impressora do Sunmi OS) — o caso que o re-assert na Activity não cobre,
 * porque na API 25 só a janela com foco governa as system bars.
 *
 * <p>Usa o filtro {@code *} (não {@code apps}): no {@code PolicyControl} da
 * AOSP o {@code *} casa com TODAS as janelas, inclusive as de sistema; o
 * {@code apps} deixa os diálogos de sistema escaparem. E usa
 * {@code immersive.navigation} (não {@code full}): {@code full} força
 * FULLSCREEN em toda janela, inclusive a do IME, e colapsaria o teclado no K2
 * (mesma razão do guard {@code sImeActive} da MainActivity).
 *
 * <p>Escrever exige {@code WRITE_SECURE_SETTINGS}, que app comum não tem por
 * runtime — é concedida no PROVISIONAMENTO via
 * {@code adb shell pm grant <pkg> android.permission.WRITE_SECURE_SETTINGS}
 * (protectionLevel development). Sem o grant, o {@code putString} lança
 * SecurityException — capturada aqui pra NÃO quebrar o boot; a política só
 * fica ativa quando o device foi provisionado (ou empurrada pelo Sunmi DMP na
 * frota). Ler não exige permissão, então só reescrevemos se estiver diferente.
 */
final class ImmersivePolicy {

  private static final String TAG = "ImmersivePolicy";
  private static final String POLICY_CONTROL = "policy_control";
  private static final String IMMERSIVE_NAV = "immersive.navigation=*";

  private ImmersivePolicy() {}

  /** Reafirma {@code immersive.navigation=*} se ainda não estiver setado.
   *  Idempotente e à prova de falha (grant ausente = log + segue). */
  static void enforce(Context ctx) {
    try {
      ContentResolver cr = ctx.getContentResolver();
      String current = Settings.Global.getString(cr, POLICY_CONTROL);
      if (IMMERSIVE_NAV.equals(current)) {
        return;
      }
      Settings.Global.putString(cr, POLICY_CONTROL, IMMERSIVE_NAV);
      Log.i(TAG, "policy_control reafirmado (" + current + " -> "
          + IMMERSIVE_NAV + ")");
    } catch (SecurityException e) {
      // Provisionamento pendente (sem WRITE_SECURE_SETTINGS) — esperado até o
      // pm grant. Não quebra o boot; a nav bar segue coberta pelo immersive
      // per-window da Activity, só não sob diálogo de sistema.
      Log.w(TAG, "sem WRITE_SECURE_SETTINGS — policy_control nao reafirmado "
          + "(rodar o pm grant no provisionamento)");
    } catch (Exception e) {
      Log.w(TAG, "falha ao reafirmar policy_control: " + e.getMessage());
    }
  }
}
