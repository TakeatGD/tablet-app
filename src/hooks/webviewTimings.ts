// ABOUTME: Constantes e cálculo de tempo da recuperação do WebView. Separado
// do hook para ser testável em jest (mesmo padrão do config/gestureWindow).

/** Backoff exponencial da tela offline. */
export const RETRY_BASE_MS = 2000;
export const RETRY_MAX_MS = 30000;

/**
 * Timeout de load do watchdog.
 *
 * O `onError` do WebView só chega quando a PLATAFORMA desiste. Medido no K2
 * real (22/07/26): host alcançável mas porta dropada pelo firewall → o
 * Android só reportou `-8` (ERROR_TIMEOUT) depois de ~129s. Nesse intervalo o
 * hook não tinha como saber de nada: `failed` false, `connected` true (o
 * Wi-Fi está ótimo — quem não responde é o backend) e a splash ficava com o
 * spinner mudo, sem mensagem e sem retry. Daí o watchdog próprio.
 */
export const LOAD_TIMEOUT_MS = 20000;

/** Timeout observado da plataforma (medição do K2 — ver acima). Não é usado
 *  em runtime; existe para o teste travar a invariante. */
export const OBSERVED_PLATFORM_TIMEOUT_MS = 129000;

/** Pior boot legítimo do webapp medido no K2 (dist local, WebView 62). */
export const OBSERVED_WORST_BOOT_MS = 4000;

/**
 * Teto de recriação por crash de renderer.
 *
 * O `onRenderProcessGone` é API 26+ — o K2 é API 25, então o MK15 é o PRIMEIRO
 * aparelho da frota em que este caminho sequer dispara. E o handler recriava
 * o WebView na hora, sem contar tentativa, sem backoff e sem teto.
 *
 * Um crash isolado assim se recupera em ~2s e o cliente mal vê — por isso o
 * comportamento abaixo do teto continua sendo recriar IMEDIATAMENTE. O
 * problema é o LAÇO: renderer morrendo por falta de memória (`didCrash:
 * false` = o sistema matou pra recuperar RAM, e o MK15 tem 1,9 GB) recria,
 * recarrega, estoura de novo. Esse laço é INVISÍVEL para os dois watchdogs —
 * o heartbeat do JS continua batendo e a main não está presa — e o que o
 * cliente vê é a splash piscando com o carrinho voltando do zero.
 *
 * Com o teto, o laço vira degradação visível: para de recriar cego e cai no
 * backoff da tela de erro, que alguém percebe.
 */
export const RENDERER_CRASH_WINDOW_MS = 120000;
export const RENDERER_CRASH_LIMIT = 3;

/** Atraso da n-ésima tentativa (0-based), com teto. */
export const retryDelay = (attempt: number): number =>
    Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt);
