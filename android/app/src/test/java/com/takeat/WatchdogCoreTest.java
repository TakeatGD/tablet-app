package com.takeat;

// P1 09/09 ("watchdog cego"): matriz de decisão do WatchdogCore — vigia de
// foreground (gate TEF no relaunch), probe da main (ANR/deadlock) e
// heartbeat JS (wedge), com relógio e dependências falsas. O wiring real
// (HandlerThread, LibStuckRestart) é coberto em KeepAliveServiceTest.

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.AlarmManager;
import android.app.Application;
import android.content.Context;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;

import java.util.ArrayList;
import java.util.List;

@RunWith(RobolectricTestRunner.class)
public class WatchdogCoreTest {

  /** Dependências falsas: relógio manual, probes da main controláveis. */
  private static class FakeDeps implements WatchdogCore.Deps {
    long now = 1_000_000L;
    boolean resumed = true;
    boolean txActive = false;
    long lastBeat = 0L;
    long lastResume = 0L;
    boolean mainAlive = true;
    boolean restartResult = true;
    boolean suspended = false;
    boolean visible = true;
    boolean canRelaunch = true;
    boolean externalAllowed = false;
    boolean canCover = true;
    int covers = 0;

    int relaunches = 0;
    final List<String> restartReasons = new ArrayList<>();
    final List<Runnable> pendingAcks = new ArrayList<>();

    @Override
    public long nowMs() {
      return now;
    }

    @Override
    public boolean isActivityResumed() {
      return resumed;
    }

    @Override
    public boolean isWatchdogSuspended() {
      return suspended;
    }

    @Override
    public boolean isActivityVisible() {
      return visible;
    }

    @Override
    public boolean canRelaunchNow() {
      return canRelaunch;
    }

    @Override
    public boolean isExternalScreenAllowed() {
      return externalAllowed;
    }

    @Override
    public boolean canCover() {
      return canCover;
    }

    @Override
    public void showCover() {
      covers++;
    }

    @Override
    public boolean isTransactionActive() {
      return txActive;
    }

    @Override
    public long lastJsHeartbeatMs() {
      return lastBeat;
    }

    @Override
    public long lastResumeTouchMs() {
      return lastResume;
    }

    @Override
    public void relaunchActivity() {
      relaunches++;
    }

    @Override
    public boolean requestProcessRestart(String reason) {
      restartReasons.add(reason);
      return restartResult;
    }

    @Override
    public void postMainProbe(Runnable ack) {
      if (mainAlive) {
        ack.run(); // main viva: ack imediato
      } else {
        pendingAcks.add(ack); // main presa: nunca roda
      }
    }
  }

  private FakeDeps deps;
  private WatchdogCore core;

  private static final long TICK_MS = 5_000L;

  @Before
  public void setUp() {
    deps = new FakeDeps();
    core = new WatchdogCore(deps);
  }

  /** N ticks de 5s avançando o relógio (como o service faz). */
  private void ticks(int n) {
    for (int i = 0; i < n; i++) {
      deps.now += TICK_MS;
      core.tick();
    }
  }

  // ── Suspensão temporária (7b) ────────────────────────────────────────

  /**
   * O switch desliga os TRÊS vigias, não um. Meia suspensão seria pior que
   * nenhuma: o técnico continuaria levando restart de processo no meio da
   * manutenção e teria que adivinhar qual dos três disparou.
   */
  @Test
  public void suspenso_nenhumDosTresVigiasAge() {
    deps.suspended = true;
    // Cenário que dispararia os três: fora de foreground, main presa e JS
    // mudo há muito mais que o teto.
    deps.resumed = false;
    deps.mainAlive = false;
    deps.lastBeat = deps.now;
    deps.now += WatchdogCore.JS_WEDGE_TIMEOUT_MS * 2;

    ticks(60); // 5 minutos de ticks

    assertEquals(0, deps.relaunches);
    assertTrue(deps.restartReasons.isEmpty());
  }

  /**
   * 🔴 O que torna a suspensão segura: ela não pode deixar dívida acumulada.
   * Sem zerar o estado enquanto suspenso, um probe que ficou em voo desde
   * ANTES da suspensão voltaria com idade de minutos e mataria o processo no
   * primeiro tick pós-retomada — justamente quando o técnico acabou de
   * arrumar o aparelho.
   */
  @Test
  public void aoVoltarDaSuspensao_naoHerdaDividaDoPeriodoSuspenso() {
    // Main presa ANTES de suspender: um probe fica em voo, envelhecendo.
    // (activity RESUMED o tempo todo, para isolar o probe do relaunch.)
    deps.mainAlive = false;
    ticks(2);
    assertTrue("o cenario tem que comecar sem restart",
        deps.restartReasons.isEmpty());

    deps.suspended = true;
    ticks(120); // 10 minutos desprotegido — muito além do MAIN_STUCK
    deps.suspended = false;

    // Aparelho arrumado: main viva de novo.
    deps.mainAlive = true;
    ticks(1);

    // Sem o reset, o probe de antes da suspensão apareceria com 10 min de
    // idade e mataria o processo aqui — bem na hora em que o técnico
    // acabou de consertar o aparelho.
    assertTrue("matou o processo ao voltar da suspensao: "
            + deps.restartReasons,
        deps.restartReasons.isEmpty());
    assertEquals(0, deps.relaunches);
  }

  @Test
  public void suspensaoTerminada_volta_a_vigiar() {
    deps.suspended = true;
    deps.resumed = false;
    ticks(10);
    assertEquals(0, deps.relaunches);

    deps.suspended = false;
    ticks(3); // 2 misses bastam

    assertEquals(1, deps.relaunches);
  }

  // ── Foreground/relaunch (semântica original, agora coberta) ──────────

  @Test
  public void resumed_naoRelancaNemReinicia() {
    ticks(20);
    assertEquals(0, deps.relaunches);
    assertTrue(deps.restartReasons.isEmpty());
  }

  @Test
  public void foraDeForeground_relancaApos2Misses() {
    deps.resumed = false;
    ticks(1);
    assertEquals(0, deps.relaunches); // 1 miss só não relança
    ticks(1);
    assertEquals(1, deps.relaunches);
    // misses zeram após o relaunch: mais 2 ticks → 2º relaunch.
    ticks(2);
    assertEquals(2, deps.relaunches);
  }

  @Test
  public void relaunch_gateDeTransacaoContinuaRespeitado() {
    // Diálogo USB do pinpad na frente da activity: relançar roubaria o
    // foco e mataria a transação ("31 - Erro Pinpad").
    deps.resumed = false;
    deps.txActive = true;
    ticks(30);
    assertEquals(0, deps.relaunches);
    // Transação terminou (watchdog da CliSiTef garante que não é eterno):
    deps.txActive = false;
    ticks(2);
    assertEquals(1, deps.relaunches);
  }

  // ── Probe da main (ANR/deadlock) ─────────────────────────────────────

  @Test
  public void mainViva_probeAckada_nuncaReinicia() {
    ticks(200); // ~16min de main respondendo cada probe
    assertTrue(deps.restartReasons.isEmpty());
  }

  @Test
  public void mainPresa_reiniciaAposDeadline_umaTentativaPorCiclo() {
    deps.mainAlive = false;
    ticks(1); // posta o 1º probe
    ticks(11); // +55s: ainda dentro do deadline de 60s
    assertTrue(deps.restartReasons.isEmpty());
    ticks(1); // +60s desde o post → estourou
    assertEquals(1, deps.restartReasons.size());
    assertTrue(deps.restartReasons.get(0).contains("main_stuck"));
    // Ciclo re-armado: nova tentativa só após NOVA janela cheia de probe.
    ticks(11);
    assertEquals(1, deps.restartReasons.size());
    ticks(2);
    assertEquals(2, deps.restartReasons.size());
  }

  @Test
  public void mainPresa_comTransacaoAtiva_naoReinicia_disparaAoLiberar() {
    deps.mainAlive = false;
    deps.txActive = true;
    deps.resumed = true;
    ticks(30); // 150s — muito além do deadline, mas com transação viva
    assertTrue("nunca reiniciar com transacao TEF ativa",
        deps.restartReasons.isEmpty());
    // Gate liberou (TRANSACTION_STUCK/settle): o probe seguiu em voo, o
    // tick seguinte age sem esperar nova janela.
    deps.txActive = false;
    ticks(1);
    assertEquals(1, deps.restartReasons.size());
    assertTrue(deps.restartReasons.get(0).contains("main_stuck"));
  }

  // ── Heartbeat JS (wedge) ─────────────────────────────────────────────

  @Test
  public void heartbeatFresco_naoReinicia() {
    deps.lastBeat = deps.now;
    // 4min sem nova batida — abaixo do deadline de 5min.
    ticks(48);
    assertTrue(deps.restartReasons.isEmpty());
  }

  @Test
  public void heartbeatVencido_semTransacao_reinicia_umaVezPorJanela() {
    deps.lastBeat = deps.now;
    ticks(59); // 295s — um tick antes do deadline
    assertTrue(deps.restartReasons.isEmpty());
    ticks(1); // 300s → dispara
    assertEquals(1, deps.restartReasons.size());
    assertTrue(deps.restartReasons.get(0).contains("js_wedge"));
    // Suprimido ou não, a próxima tentativa espera outra janela cheia —
    // nada de martelar o LibStuckRestart a cada tick.
    ticks(59);
    assertEquals(1, deps.restartReasons.size());
    ticks(1);
    assertEquals(2, deps.restartReasons.size());
  }

  @Test
  public void heartbeatVencido_comTransacaoAtiva_naoReinicia() {
    deps.lastBeat = deps.now;
    deps.txActive = true;
    ticks(200); // ~16min vencido, mas transação viva → nunca
    assertTrue("nunca reiniciar com transacao TEF ativa",
        deps.restartReasons.isEmpty());
    // Assim que o gate libera, o tick seguinte reinicia (sem nova janela:
    // o silêncio já provou o wedge).
    deps.txActive = false;
    ticks(1);
    assertEquals(1, deps.restartReasons.size());
    assertTrue(deps.restartReasons.get(0).contains("js_wedge"));
  }

  @Test
  public void semPrimeiraBatida_vigiaDesarmado_nuncaReinicia() {
    // Boot frio: JS ainda não subiu — sem 1ª batida não há deadline
    // (senão boot lento viraria restart-loop).
    deps.lastBeat = 0L;
    ticks(2000); // ~2h40
    assertTrue(deps.restartReasons.isEmpty());
  }

  @Test
  public void hostPausado_silencioNaoContaComoWedge() {
    // Timers do RN pausam com a activity pausada (diálogo USB do pinpad,
    // overlay de sistema) — silêncio sem resumed não é wedge. O caminho
    // de foreground é quem trata a activity fora do ar.
    deps.lastBeat = deps.now;
    deps.resumed = false;
    ticks(200);
    assertTrue(deps.restartReasons.isEmpty());
    assertTrue("foreground segue relancando", deps.relaunches > 0);
  }

  @Test
  public void resumeTouch_daJanelaCheiaDeGraceAposRetomada() {
    // Batida velha (10min) mas a activity ACABOU de retomar: os timers JS
    // recém-voltaram — grace de janela cheia a partir do resume.
    deps.lastBeat = deps.now - 600_000L;
    deps.lastResume = deps.now - 10_000L;
    ticks(57); // 285s desde o resume — dentro do grace
    assertTrue(deps.restartReasons.isEmpty());
    ticks(2); // >300s desde o resume, e nenhuma batida chegou → wedge real
    assertEquals(1, deps.restartReasons.size());
  }

  @Test
  public void restartSuprimido_espacaTentativas() {
    // Anti-loop do LibStuckRestart devolvendo false (janela estourada):
    // o core não pode virar metralhadora de tentativas/log remoto.
    deps.restartResult = false;
    deps.lastBeat = deps.now;
    ticks(60); // vence o deadline → 1ª tentativa (suprimida)
    assertEquals(1, deps.restartReasons.size());
    ticks(59); // dentro da janela de espaçamento
    assertEquals(1, deps.restartReasons.size());
    ticks(1); // nova janela cheia → 2ª tentativa
    assertEquals(2, deps.restartReasons.size());
  }

  // ── Integração com o anti-loop real do LibStuckRestart ───────────────

  @Test
  public void antiLoopDoLibStuckRestart_valeProCaminhoDoWatchdog() {
    Application app = RuntimeEnvironment.getApplication();
    Runnable originalExit = LibStuckRestart.exitProcess;
    long originalDelay = LibStuckRestart.exitDelayMs;
    final int[] exits = {0};
    LibStuckRestart.exitProcess = () -> exits[0]++;
    LibStuckRestart.exitDelayMs = 0L;
    try {
      // 2 restarts recentes na janela (qualquer causa): orçamento global
      // esgotado — o caminho do watchdog TAMBÉM tem que ser suprimido.
      long wall = System.currentTimeMillis();
      app.getSharedPreferences(
              LibStuckRestart.PREFS_NAME, Context.MODE_PRIVATE)
          .edit()
          .putString(
              LibStuckRestart.KEY_HISTORY,
              (wall - 60_000L) + "," + (wall - 30_000L))
          .commit();

      FakeDeps real = new FakeDeps() {
        @Override
        public boolean requestProcessRestart(String reason) {
          restartReasons.add(reason);
          return LibStuckRestart.requestRestart(app, reason,
              "watchdog_restart", "teste watchdog");
        }
      };
      WatchdogCore c = new WatchdogCore(real);
      real.lastBeat = real.now;
      for (int i = 0; i < 61; i++) {
        real.now += TICK_MS;
        c.tick();
      }

      // Tentou (o silêncio venceu o deadline) mas o anti-loop segurou:
      // sem alarme de relaunch, sem exit — degradação limpa.
      assertEquals(1, real.restartReasons.size());
      AlarmManager am =
          (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
      assertEquals(0,
          Shadows.shadowOf(am).getScheduledAlarms().size());
      assertEquals(0, exits[0]);

      // Janela livre (histórico velho) → o mesmo caminho agora reinicia.
      app.getSharedPreferences(
              LibStuckRestart.PREFS_NAME, Context.MODE_PRIVATE)
          .edit()
          .putString(
              LibStuckRestart.KEY_HISTORY,
              String.valueOf(wall - LibStuckRestart.WINDOW_MS - 1))
          .commit();
      for (int i = 0; i < 61; i++) {
        real.now += TICK_MS;
        c.tick();
      }
      assertEquals(2, real.restartReasons.size());
      assertEquals(1,
          Shadows.shadowOf(am).getScheduledAlarms().size());
      assertFalse(real.restartReasons.get(1).isEmpty());
    } finally {
      LibStuckRestart.exitProcess = originalExit;
      LibStuckRestart.exitDelayMs = originalDelay;
    }
  }

  // ── Relaunch rápido (tela fora de vista) ─────────────────────────────

  @Test
  public void telaForaDeVistaRelancaNaHoraEContinuaVigiando() {
    deps.visible = false;
    deps.resumed = false;
    assertTrue(core.checkHidden());
    assertEquals(1, deps.relaunches);
    assertTrue(core.checkHidden());
    assertEquals(2, deps.relaunches);
  }

  @Test
  public void telaVisivelEncerraOVigiaRapido() {
    deps.visible = true;
    deps.resumed = false; // diálogo por cima: pausada, mas visível
    assertFalse(core.checkHidden());
    assertEquals(0, deps.relaunches);
  }

  @Test
  public void watchdogDesligadoNaoUsaOVigiaRapido() {
    deps.visible = false;
    deps.suspended = true;
    assertFalse(core.checkHidden());
    assertEquals(0, deps.relaunches);
  }

  @Test
  public void transacaoTefSeguraORelaunchRapidoSemLargarOVigia() {
    deps.visible = false;
    deps.txActive = true;
    assertTrue(core.checkHidden());
    assertEquals(0, deps.relaunches);
  }

  @Test
  public void semIsencaoOuComTelaApagadaEsperaSemTentar() {
    deps.visible = false;
    deps.canRelaunch = false;
    assertTrue(core.checkHidden());
    assertEquals(0, deps.relaunches);
    deps.canRelaunch = true;
    assertTrue(core.checkHidden());
    assertEquals(1, deps.relaunches);
  }

  @Test
  public void relaunchRapidoCobreATelaAntesDeRelancar() {
    deps.visible = false;
    assertTrue(core.checkHidden());
    assertEquals(1, deps.covers);
    assertEquals(1, deps.relaunches);
  }

  @Test
  public void semPermissaoDeSobreposicaoRelancaSemCapa() {
    deps.visible = false;
    deps.canCover = false;
    assertTrue(core.checkHidden());
    assertEquals(0, deps.covers);
    assertEquals(1, deps.relaunches);
  }

  // ── Usuário saindo (onUserLeaveHint) ────────────────────────────────

  @Test
  public void usuarioSaindoCobreERelancaNaHora() {
    assertTrue(core.onUserLeaving());
    assertEquals(1, deps.covers);
    assertEquals(1, deps.relaunches);
  }

  @Test
  public void usuarioSaindoRespeitaInterruptorTefEIsencao() {
    deps.suspended = true;
    assertFalse(core.onUserLeaving());
    deps.suspended = false;
    deps.txActive = true;
    assertFalse(core.onUserLeaving());
    deps.txActive = false;
    deps.canRelaunch = false;
    assertFalse(core.onUserLeaving());
    assertEquals(0, deps.covers);
    assertEquals(0, deps.relaunches);
  }

  // ── Tela do sistema aberta pelo próprio app (desinstalador) ─────────

  @Test
  public void telaAbertaPeloOperadorNaoEAtropelada() {
    deps.externalAllowed = true;
    assertFalse(core.onUserLeaving());

    deps.visible = false;
    assertTrue(core.checkHidden());

    deps.resumed = false;
    ticks(5);

    assertEquals(0, deps.covers);
    assertEquals(0, deps.relaunches);
  }
}
