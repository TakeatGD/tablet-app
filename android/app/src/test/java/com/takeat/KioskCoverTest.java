package com.takeat;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.Context;
import android.os.Looper;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.LooperMode;
import org.robolectric.shadows.ShadowSettings;

import java.time.Duration;

/**
 * {@link KioskCover}: a capa nunca pode deixar o aparelho coberto se o
 * totem não voltar — some no prazo e não volta durante o castigo.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 33)
@LooperMode(LooperMode.Mode.PAUSED)
public class KioskCoverTest {

  private Context context;

  @Before
  public void setUp() {
    context = RuntimeEnvironment.getApplication();
    ShadowSettings.setCanDrawOverlays(true);
    KioskCover.resetForTest();
    idle();
  }

  @After
  public void tearDown() {
    KioskCover.resetForTest();
    idle();
  }

  private static void idle() {
    shadowOf(Looper.getMainLooper()).idle();
  }

  private static void advance(long ms) {
    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms));
  }

  @Test
  public void apareceESomeQuandoOTotemVolta() {
    KioskCover.show(context);
    idle();
    assertTrue(KioskCover.isShowingForTest());

    KioskCover.hide();
    idle();
    assertFalse(KioskCover.isShowingForTest());
  }

  @Test
  public void semPermissaoNaoAparece() {
    ShadowSettings.setCanDrawOverlays(false);
    KioskCover.show(context);
    idle();
    assertFalse(KioskCover.isShowingForTest());
  }

  @Test
  public void someNoPrazoMesmoComPedidosRepetidos() {
    KioskCover.show(context);
    idle();
    // O vigia rápido pede a capa a cada segundo: isso não pode adiar o prazo.
    for (int i = 0; i < 2; i++) {
      advance(1_000);
      KioskCover.show(context);
      idle();
    }
    // Prazo contado da PRIMEIRA capa: restam 1 s, não 3.
    advance(KioskCover.MAX_VISIBLE_MS - 2_000);
    assertFalse(KioskCover.isShowingForTest());
  }

  @Test
  public void depoisDoPrazoFicaDeCastigoAteOTotemVoltar() {
    KioskCover.show(context);
    idle();
    advance(KioskCover.MAX_VISIBLE_MS);
    assertFalse(KioskCover.isShowingForTest());

    KioskCover.show(context);
    idle();
    assertFalse(KioskCover.isShowingForTest());

    advance(KioskCover.COOLDOWN_AFTER_TIMEOUT_MS);
    KioskCover.show(context);
    idle();
    assertTrue(KioskCover.isShowingForTest());
  }

  @Test
  public void totemVoltandoEncerraOCastigo() {
    KioskCover.show(context);
    idle();
    advance(KioskCover.MAX_VISIBLE_MS);
    KioskCover.hide();
    idle();

    KioskCover.show(context);
    idle();
    assertTrue(KioskCover.isShowingForTest());
  }
}
