package com.takeat;

import android.util.Log;

import java.util.HashMap;
import java.util.Map;

/**
 * Cérebro do watchdog do {@link KeepAliveService} — só decisões, com todas
 * as dependências (relógio, estado da activity, gate TEF, ações) injetadas
 * via {@link Deps}. O service é o wiring; a lógica mora aqui para os testes
 * Robolectric dirigirem cada cenário com relógio falso.
 *
 * <p><b>Por que existe</b> (P1 "watchdog cego", auditoria 09/09): o vigia
 * antigo rodava no main looper do MESMO processo — main thread presa
 * (ANR/deadlock) congelava o próprio vigia, e JS em wedge (loop infinito
 * sem exceção) mantinha {@code isResumed=true} sem nada disparar. Agora:
 *
 * <ol>
 *   <li><b>Foreground</b> (inalterado em semântica): activity fora de
 *       primeiro plano sem transação TEF por 2 ticks → relança.</li>
 *   <li><b>Probe da main</b>: um runnable postado na main precisa rodar em
 *       {@value #MAIN_STUCK_TIMEOUT_MS}ms; não rodou = main presa →
 *       restart de PROCESSO (relançar activity não cura deadlock da main;
 *       só PID novo cura).</li>
 *   <li><b>Heartbeat JS</b>: o App bate a cada ~15s
 *       (useWatchdogHeartbeat → TotemWatchdog.heartbeat). Sem batida por
 *       {@value #JS_WEDGE_TIMEOUT_MS}ms com a activity RESUMED e sem
 *       transação TEF → restart de processo. Só ARMA depois da 1ª batida
 *       (boot lento nunca vira restart-loop) e a retomada da activity
 *       ganha janela cheia de grace (timers RN pausam com o host pausado —
 *       diálogo USB do pinpad, etc.).</li>
 * </ol>
 *
 * <p><b>Regra de ouro do dinheiro</b>: nenhum caminho reinicia com
 * {@code isTransactionActive()} — o watchdog da própria CliSiTef garante
 * que "em transação" não é eterno (TRANSACTION_STUCK), então o gate
 * destrava sozinho. A janela de fase 2 (aprovada, aguardando
 * finishTransaction) NÃO segura o restart do caminho JS-wedge de
 * propósito: quem dirige a fase 2 é o JS — se ele está sem heartbeat há
 * {@value #JS_WEDGE_TIMEOUT_MS}ms, a confirmação nunca virá deste
 * processo, e o caminho seguro documentado é justamente morrer e deixar o
 * recovery do boot resolver pelo journal (started/approved/printed →
 * estorno; reported → confirma — ninguém é cobrado errado).
 *
 * <p><b>Anti-loop</b>: os restarts saem por
 * {@code deps.requestProcessRestart} → {@link LibStuckRestart}, que impõe
 * o orçamento GLOBAL de 2 restarts/30min (somando LIB_STUCK + watchdog).
 * Suprimido → o core espaça a próxima tentativa por uma janela cheia em
 * vez de martelar a cada tick.
 */
final class WatchdogCore {
  private static final String TAG = "WatchdogCore";

  /** Probe postado na main sem rodar por isto = main thread presa. O ANR
   *  de input é 5s; 60s é conservador o bastante para nunca competir com
   *  jank legítimo — e um totem com a main presa 60s já está inoperante. */
  static final long MAIN_STUCK_TIMEOUT_MS = 60_000L;

  /** Sem heartbeat JS por isto (com activity resumed) = thread JS em
   *  wedge. Batida a cada ~15s → são ~20 batidas perdidas; falso restart
   *  custa ~30s de totem fora, wedge não detectado custa horas — 5min é o
   *  teto conservador da faixa. */
  static final long JS_WEDGE_TIMEOUT_MS = 5 * 60_000L;

  /** Duas checagens seguidas fora de foreground antes de relançar, para
   *  não brigar com transições normais (recreate do WebView, dialogs do
   *  sistema). */
  static final int MISSES_BEFORE_RELAUNCH = 2;

  /** Cadência do relaunch rápido enquanto a tela do totem está fora de
   *  vista ({@link #checkHidden}). */
  static final long FAST_RELAUNCH_MS = 1_000L;

  /** Tudo que o core enxerga/faz — implementação real no
   *  KeepAliveService, fakes nos testes. */
  interface Deps {
    /** Relógio MONOTÔNICO (SystemClock.uptimeMillis) — o relógio de
     *  parede do K2 defasa e pula com correção de NTP. */
    long nowMs();

    boolean isActivityResumed();

    /** Operação que nunca pode ser interrompida. O tablet não tem: sempre false. */
    boolean isTransactionActive();

    /** Última batida JS (uptime ms); 0 = nunca → vigia JS desarmado. */
    long lastJsHeartbeatMs();

    /** Último onResume da MainActivity (uptime ms); 0 = nunca. */
    long lastResumeTouchMs();

    /** Relança a MainActivity (startActivity) — cura activity finalizada,
     *  NÃO cura main presa. */
    void relaunchActivity();

    /** Restart de PROCESSO via LibStuckRestart (alarme de relaunch +
     *  kill). Retorna false se o anti-loop suprimiu. */
    boolean requestProcessRestart(String reason);

    /** Mesma coisa, com os campos ESTRUTURADOS que o log remoto precisa: o
     *  {@code reason} é a frase legível ("...ha 63000ms") e os {@code extras}
     *  são os mesmos valores em campo próprio, para dar pra filtrar por causa
     *  e agrupar por duração.
     *
     *  <p>{@code default} delegando para a versão de um argumento: os fakes
     *  de teste continuam implementando só aquela. Quem quiser os campos
     *  sobrescreve — é o que o {@link KeepAliveService} faz. Num implementor
     *  que não sobrescreve, os extras são descartados de propósito. */
    default boolean requestProcessRestart(
        String reason, Map<String, Object> extras) {
      return requestProcessRestart(reason);
    }

    /** Posta o ack do probe na MAIN thread. */
    void postMainProbe(Runnable ack);

    /** Activity visível (entre onStart e onStop). Diálogo translúcido por
     *  cima pausa a activity, mas não a esconde. */
    default boolean isActivityVisible() {
      return isActivityResumed();
    }

    /** O relaunch passaria agora: isenção de background start (ver
     *  {@link RelaunchPermission}) e tela ligada. */
    default boolean canRelaunchNow() {
      return true;
    }

    /** O próprio app abriu uma tela do sistema a pedido do operador (o
     *  desinstalador): não puxar a tela de volta até o totem retomar. */
    default boolean isExternalScreenAllowed() {
      return false;
    }

    /** A capa ({@link KioskCover}) pode ser desenhada. */
    default boolean canCover() {
      return false;
    }

    default void showCover() {}

    /** Suspensão temporária com prazo — ver {@link WatchdogSuspension}.
     *  Consultado a cada tick porque o prazo expira sozinho: quem re-arma
     *  é a passagem do tempo, não uma segunda ação de alguém. */
    boolean isWatchdogSuspended();
  }

  private final Deps deps;

  private int misses;

  /** Probe em voo: ligado no post (watchdog thread), desligado pelo ack
   *  (main thread) → volatile. Um ack "atrasado" só existe se a main o
   *  RODOU — ou seja, main viva naquele instante — então zerar a flag é
   *  sempre informação verdadeira; o próximo tick re-posta. */
  private volatile boolean probeInFlight;
  /** Só lido/escrito na thread do watchdog. */
  private long probePostedAt;

  /** Espaçamento das tentativas de restart por JS-wedge: uma por janela,
   *  não uma por tick — restart suprimido pelo anti-loop não vira spam de
   *  log remoto. */
  private long nextJsAttemptAt;

  WatchdogCore(Deps deps) {
    this.deps = deps;
  }

  /** Uma rodada de vigilância. Chamado a cada CHECK_INTERVAL na
   *  HandlerThread do KeepAliveService (nunca na main). */
  void tick() {
    long now = deps.nowMs();
    if (deps.isWatchdogSuspended()) {
      // Os TRÊS vigias desligados. Meia suspensão seria pior que nenhuma:
      // o técnico continuaria levando restart de processo no meio da
      // manutenção e teria que adivinhar qual dos três disparou.
      //
      // Zerar o estado aqui não é higiene, é correção: sem isso, ao voltar
      // do prazo o misses acumulado relançaria a activity na hora — e,
      // pior, um probe em voo desde antes da suspensão apareceria com
      // idade de minutos, batendo o MAIN_STUCK_TIMEOUT e MATANDO O PROCESSO
      // no primeiro tick pós-retomada. O vigia tem que voltar do zero.
      misses = 0;
      probeInFlight = false;
      nextJsAttemptAt = 0;
      return;
    }
    checkForeground();
    checkMainThread(now);
    checkJsHeartbeat(now);
  }

  /**
   * Relaunch rápido: o service chama a cada {@link #FAST_RELAUNCH_MS}
   * enquanto a tela do totem estiver fora de vista (HOME, recentes, outro
   * app em tela cheia). Diálogo por cima não esconde a activity e fica com
   * o {@link #checkForeground}, que espera duas rodadas para não brigar com
   * ele. Retorna se deve continuar vigiando.
   */
  boolean checkHidden() {
    if (deps.isWatchdogSuspended() || deps.isActivityVisible()) {
      return false;
    }
    if (mayGuard()) {
      Log.w(TAG, "tela do totem fora de vista, relançando");
      guard();
    }
    return true;
  }

  /**
   * O usuário está tirando o totem da tela (onUserLeaveHint: HOME,
   * recentes) — avisado antes da animação, o que permite cobrir a tela
   * antes de a tela inicial aparecer. Retorna se agiu.
   */
  boolean onUserLeaving() {
    if (!mayGuard()) {
      return false;
    }
    Log.w(TAG, "usuário saindo do totem, cobrindo e relançando");
    guard();
    return true;
  }

  private boolean mayGuard() {
    return !deps.isWatchdogSuspended()
        && !deps.isTransactionActive()
        && !deps.isExternalScreenAllowed()
        && deps.canRelaunchNow();
  }

  private void guard() {
    if (deps.canCover()) {
      deps.showCover();
    }
    deps.relaunchActivity();
  }

  /** Vigia de foreground — mesma semântica do watchdog original. */
  private void checkForeground() {
    if (deps.isActivityResumed()) {
      misses = 0;
    } else if (deps.isExternalScreenAllowed()) {
      misses = 0;
    } else if (deps.isTransactionActive()) {
      // Transação TEF em curso: a CliSiTef pode ter o diálogo de
      // permissão USB do pinpad na frente da MainActivity — relançar
      // agora rouba o foco do diálogo e a transação morre como "31 -
      // Erro Pinpad". O watchdog da própria CliSiTef garante que
      // "em transação" não é eterno (libera com TRANSACTION_STUCK).
      misses = 0;
      Log.i(TAG, "fora de foreground com transacao TEF em curso — em espera");
    } else {
      misses++;
      if (misses >= MISSES_BEFORE_RELAUNCH) {
        Log.w(TAG, "MainActivity fora de foreground, relançando");
        misses = 0;
        deps.relaunchActivity();
      }
    }
  }

  /** Probe da main: detecta ANR/deadlock da main thread. */
  private void checkMainThread(long now) {
    if (!probeInFlight) {
      probePostedAt = now;
      probeInFlight = true;
      deps.postMainProbe(() -> probeInFlight = false);
      return;
    }
    if (now - probePostedAt < MAIN_STUCK_TIMEOUT_MS) {
      return;
    }
    if (deps.isTransactionActive()) {
      // Nunca matar o processo com transação viva. Mantém o probe em voo:
      // assim que o TRANSACTION_STUCK da CliSiTef liberar o gate, o
      // próximo tick dispara sem esperar nova janela.
      Log.w(TAG, "main presa MAS transacao TEF ativa — aguardando gate");
      return;
    }
    long stuckMs = now - probePostedAt;
    Log.e(TAG, "main thread presa ha " + stuckMs + "ms — restart de processo");
    Map<String, Object> extras = new HashMap<>();
    extras.put("cause", "main_stuck");
    extras.put("stuckMs", stuckMs);
    // `now` vem de deps.nowMs(), que é SystemClock.uptimeMillis() — já é o
    // tempo de processo, só faltava nome.
    extras.put("uptimeMs", now);
    extras.put("isTransactionActive", deps.isTransactionActive());
    extras.put("isActivityResumed", deps.isActivityResumed());
    deps.requestProcessRestart(
        "watchdog_main_stuck: probe na main sem resposta ha " + stuckMs
            + "ms", extras);
    // Re-arma o ciclo: agendado → o processo morre já já; suprimido pelo
    // anti-loop → nova tentativa só depois de mais uma janela cheia de
    // probe (>= MAIN_STUCK_TIMEOUT), com no máximo UM runnable extra
    // enfileirado na main presa por ciclo.
    probeInFlight = false;
  }

  /** Vigia do heartbeat JS: detecta thread JS em wedge com main viva. */
  private void checkJsHeartbeat(long now) {
    long beat = deps.lastJsHeartbeatMs();
    if (beat == 0) {
      // Desarmado: o JS ainda não deu a 1ª batida (boot frio / processo
      // recém-reiniciado). Sem isto, boot lento viraria restart-loop.
      return;
    }
    if (!deps.isActivityResumed()) {
      // Timers do RN pausam legitimamente com o host pausado (diálogo de
      // permissão USB do pinpad, overlay de sistema) — silêncio aqui não
      // é wedge. Quem traz a activity de volta é o checkForeground.
      return;
    }
    // Grace de janela cheia após cada retomada: ao voltar de um pause os
    // timers JS retomam, mas a última batida é antiga — sem esta base o
    // vigia dispararia nos primeiros segundos pós-resume.
    long base = Math.max(beat, deps.lastResumeTouchMs());
    if (now - base < JS_WEDGE_TIMEOUT_MS) {
      return;
    }
    if (now < nextJsAttemptAt) {
      return;
    }
    if (deps.isTransactionActive()) {
      // Fase 1 viva (prompts/pinpad): nunca matar agora. Sem espaçar a
      // próxima tentativa: assim que o gate liberar, o tick seguinte age.
      Log.w(TAG, "JS sem heartbeat MAS transacao TEF ativa — aguardando gate");
      return;
    }
    long silentMs = now - beat;
    Log.e(TAG, "JS sem heartbeat ha " + silentMs + "ms — restart de processo");
    Map<String, Object> extras = new HashMap<>();
    extras.put("cause", "js_wedge");
    extras.put("silentMs", silentMs);
    extras.put("uptimeMs", now);
    extras.put("isTransactionActive", deps.isTransactionActive());
    extras.put("isActivityResumed", deps.isActivityResumed());
    deps.requestProcessRestart(
        "watchdog_js_wedge: sem heartbeat JS ha " + silentMs + "ms", extras);
    nextJsAttemptAt = now + JS_WEDGE_TIMEOUT_MS;
  }
}
