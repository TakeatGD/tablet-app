// ABOUTME: Máquina de recuperação do WebView — retry/backoff da tela
// offline, NetInfo, crash do renderer e troca de URL. É uma máquina de
// estados coesa (3 refs + 4 states que só conversam entre si); morava
// dentro do App.tsx.
import { useCallback, useEffect, useRef, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';
import {
    describeMemoryPressure,
    getLastMemoryPressure,
} from '../device/memoryPressure';
import { logError, logInfo, logWarn } from '../utils/fileLogger';
import { sendRemoteAlert } from '../utils/remoteLog';
import { APP_VERSION } from '../config';
import {
    LOAD_TIMEOUT_MS,
    RENDERER_CRASH_LIMIT,
    RENDERER_CRASH_WINDOW_MS,
    retryDelay,
} from './webviewTimings';

// Tipos locais mínimos: o react-native-webview não reexporta os *Event no
// root do pacote (só em lib/WebViewTypes) — importá-los de lá é frágil e
// o lint os trata como `any`. Um handler que aceita o superset é
// contravariantemente compatível com onError/onHttpError/onRenderProcessGone.
interface WebViewLoadErrorEvent {
    // onError entrega `code`, onHttpError `statusCode` — lemos os dois.
    nativeEvent: { url?: string; statusCode?: number; code?: number };
}
interface WebViewRendererGoneEvent {
    // `didCrash` é a informação que importa: FALSE significa que o SISTEMA
    // matou o renderer para recuperar memória, não que a página quebrou.
    // Num aparelho de 1,9 GB com WebView 122 é a assinatura a procurar.
    nativeEvent: { didCrash?: boolean };
}
interface WebViewLoadEndEvent {
    nativeEvent: { url?: string };
}

// Backoff, watchdog e o porquê dos números: ./webviewTimings.ts

/** Re-checagem quando um recreate automático foi adiado (transação TEF em
 *  curso): recriar o WebView no meio do pagamento descarta a resposta do
 *  PAY em silêncio — o cliente é cobrado e o webapp volta pro /welcome. */
export const RECREATE_DEFER_MS = 5000;

export interface WebViewRecovery {
    loaded: boolean;
    failed: boolean;
    /** Texto do overlay de erro quando a causa NÃO é rede (hoje: laço de
     *  crash de renderer). `null` = usa o default da Splash. */
    errorText: string | null;
    connected: boolean;
    /** Trocar a key força recriação do WebView (crash do renderer). */
    webviewKey: number;
    retryNow: () => void;
    /** Troca de URL na tela oculta: recria o WebView E limpa o estado de
     *  falha pendente (mesmo reset do crash do renderer) — com failedRef
     *  ainda true o handleLoadEnd ignoraria o load OK e a splash ficaria
     *  na frente do webapp até o backoff disparar. */
    resetForNewUrl: () => void;
    handleLoadEnd: (event: WebViewLoadEndEvent) => void;
    handleError: (event: WebViewLoadErrorEvent) => void;
    handleRenderProcessGone: (event: WebViewRendererGoneEvent) => void;
}

// Não recebe mais o ref do WebView: toda recuperação agora é por recriação
// (key), nunca por `reload()` imperativo — ver o comentário do retryNow.
export const useWebViewRecovery = (
    activeUrl: string,
    options?: {
        /** true = NÃO recriar automaticamente agora (transação TEF em
         *  curso) — os recreates automáticos (backoff/reconexão) re-tentam
         *  em RECREATE_DEFER_MS até liberar. O retryNow manual (botão da
         *  tela oculta) não passa por aqui. */
        deferAutoRecreate?: () => boolean;
    }
): WebViewRecovery => {
    const [loaded, setLoaded] = useState(false);
    const [failed, setFailed] = useState(false);
    const [connected, setConnected] = useState(true);
    const [webviewKey, setWebviewKey] = useState(0);
    const [errorText, setErrorText] = useState<string | null>(null);

    const failedRef = useRef(false);
    const attemptRef = useRef(0);
    /** Timestamps dos crashes de renderer na janela rolante — ver
     *  RENDERER_CRASH_LIMIT. Ref e não state: ninguém RENDERIZA isto, e um
     *  setState aqui re-renderizaria a árvore a cada crash. */
    const rendererCrashesRef = useRef<number[]>([]);
    const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const loadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const deferRef = useRef(options?.deferAutoRecreate);
    deferRef.current = options?.deferAutoRecreate;

    const clearRetryTimer = useCallback(() => {
        if (retryTimerRef.current) {
            clearTimeout(retryTimerRef.current);
            retryTimerRef.current = null;
        }
    }, []);

    const clearLoadTimer = useCallback(() => {
        if (loadTimerRef.current) {
            clearTimeout(loadTimerRef.current);
            loadTimerRef.current = null;
        }
    }, []);

    // ⚠️ RECRIA o WebView (key) em vez de chamar `reload()`. Medido no K2
    // (22/07): `reload()` sobre uma carga ainda PENDENTE faz o Chromium
    // abortar a anterior e emitir `onPageFinished` na hora — já com a URL de
    // destino, então nenhum guard por URL distingue esse loadEnd fantasma de
    // um sucesso. O efeito era cruel: retry marcava `loaded=true`, a splash
    // sumia e sobrava um WebView em branco na tela, com o watchdog desarmado
    // junto (totem "morto" sem nenhuma mensagem). Instância nova não tem
    // carga pendente pra abortar, então o evento fantasma não existe.
    const retryNow = useCallback(() => {
        clearRetryTimer();
        // `failedRef` (quem decide se o próximo loadEnd conta) zera; `failed`
        // (o que a tela mostra) NÃO — a mensagem é "Sem conexão.
        // Reconectando...", então ela tem que ficar de pé justamente
        // enquanto reconectamos. Limpar aqui fazia o texto piscar a cada
        // tentativa e sumir de vez nas janelas curtas do backoff, deixando
        // um spinner mudo. Quem apaga é o loadEnd bem-sucedido.
        failedRef.current = false;
        setLoaded(false);
        setWebviewKey((key) => key + 1);
    }, [clearRetryTimer]);

    // Recreate AUTOMÁTICO (backoff/reconexão): com transação TEF viva,
    // adia — recriar o WebView descartaria a resposta do PAY (a página
    // nova não tem request pendente com aquele id) e o cliente pagaria
    // com o webapp de volta no /welcome.
    const autoRetryRef = useRef<() => void>(() => undefined);
    autoRetryRef.current = () => {
        if (deferRef.current?.()) {
            // Desarma qualquer backoff pendente antes de re-agendar: os
            // dois caminhos (backoff e reconexão do NetInfo) compartilham
            // o mesmo slot de timer.
            clearRetryTimer();
            logInfo(
                'webview',
                `recreate adiado ${RECREATE_DEFER_MS}ms — transação TEF ` +
                    'em curso'
            );
            retryTimerRef.current = setTimeout(() => {
                retryTimerRef.current = null;
                autoRetryRef.current();
            }, RECREATE_DEFER_MS);
            return;
        }
        retryNow();
    };

    const scheduleRetry = useCallback(() => {
        if (retryTimerRef.current) {
            return;
        }
        const delay = retryDelay(attemptRef.current);
        attemptRef.current += 1;
        retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            autoRetryRef.current();
        }, delay);
    }, []);

    /** Caminho único de falha de load — usado pelo onError da plataforma e
     *  pelo watchdog. */
    const failLoad = useCallback(
        (reason: string, overlayText: string | null = null) => {
            clearLoadTimer();
            logWarn('webview', reason);
            setFailed(true);
            setErrorText(overlayText);
            failedRef.current = true;
            setLoaded(false);
            scheduleRetry();
        },
        [clearLoadTimer, scheduleRetry]
    );

    // Watchdog armado toda vez que MANDAMOS carregar — como todo caminho de
    // carga (mount, troca de URL, crash do renderer, retry) passa por
    // `webviewKey`/`activeUrl`, essas duas deps cobrem todos. Desarma no
    // loadEnd/erro.
    //
    // ⚠️ Deliberadamente NÃO usa o `onLoadStart` do WebView: medido no K2
    // real (22/07) — com o TCP pendurado (host alcançável, porta dropada) o
    // Chromium não chama `onPageStarted`, então um watchdog ancorado nele
    // simplesmente nunca arma, que foi o primeiro desenho e não funcionou.
    // Aqui a âncora é o nosso próprio comando de carga, que sempre acontece.
    useEffect(() => {
        loadTimerRef.current = setTimeout(() => {
            loadTimerRef.current = null;
            failLoad(`load sem resposta em ${LOAD_TIMEOUT_MS}ms ${activeUrl}`);
        }, LOAD_TIMEOUT_MS);
        return clearLoadTimer;
    }, [activeUrl, webviewKey, clearLoadTimer, failLoad]);

    // Conectividade: offline → overlay; voltar → retry imediato se falhou.
    useEffect(() => {
        const unsubscribe = NetInfo.addEventListener((state) => {
            const isConnected = state.isConnected !== false;
            setConnected((prev) => {
                if (prev !== isConnected) {
                    logWarn(
                        'rede',
                        isConnected
                            ? 'conectividade voltou'
                            : 'sem conectividade'
                    );
                }
                return isConnected;
            });
            if (isConnected && failedRef.current) {
                attemptRef.current = 0;
                autoRetryRef.current();
            }
        });
        return unsubscribe;
    }, []);

    useEffect(() => {
        return () => {
            clearRetryTimer();
            clearLoadTimer();
        };
    }, [clearRetryTimer, clearLoadTimer]);

    const resetForNewUrl = useCallback(() => {
        clearRetryTimer();
        clearLoadTimer();
        setFailed(false);
        failedRef.current = false;
        attemptRef.current = 0;
        setLoaded(false);
        setWebviewKey((key) => key + 1);
    }, [clearLoadTimer, clearRetryTimer]);

    // Só conta como carregado o que terminou NA URL ativa — filtra
    // `about:blank` e loadEnd de página que não é a nossa. (Não filtra o
    // loadEnd fantasma do reload abortado: aquele vinha COM a URL certa, e é
    // por isso que ele foi eliminado na origem, no retryNow.) O log fica: em
    // campo, é a única pista de que a carga terminou e no quê.
    const handleLoadEnd = useCallback(
        (event: WebViewLoadEndEvent) => {
            const endedUrl = event.nativeEvent.url ?? '';
            logInfo(
                'webview',
                `loadEnd url=${endedUrl} failed=${failedRef.current}`
            );
            if (!endedUrl.startsWith(activeUrl)) {
                return;
            }
            clearLoadTimer();
            if (!failedRef.current) {
                setFailed(false);
                setLoaded(true);
                attemptRef.current = 0;
            }
        },
        [activeUrl, clearLoadTimer]
    );

    // onError/onHttpError disparam também para subresources (ex.: favicon
    // 404); só o frame principal derruba a tela para o retry. HTTP: só ≥500.
    // Compara com a URL ATIVA (preset/custom da tela oculta), não com a do
    // build — senão falha de load com URL custom nunca dispara o retry.
    const handleError = useCallback(
        (event: WebViewLoadErrorEvent) => {
            const native = event.nativeEvent;
            const failedUrl = native.url ?? '';
            if (!failedUrl.startsWith(activeUrl)) {
                return;
            }
            if (
                typeof native.statusCode === 'number' &&
                native.statusCode < 500
            ) {
                return;
            }
            failLoad(
                `falha de load (${native.code ?? native.statusCode ?? '?'}) ${failedUrl}`
            );
        },
        [failLoad, activeUrl]
    );

    // Crash do renderer: recriar o WebView trocando a key — mas com TETO.
    //
    // Note que este caminho NÃO passa pelo `deferAutoRecreate` (transação TEF
    // em curso), e isso é deliberado: o renderer já morreu, a página com a
    // request pendente do PAY não existe mais, então adiar não preserva nada
    // — só atrasa a volta da tela. Quem cobre a venda aqui é o replay do
    // HELLO, não o adiamento.
    const handleRenderProcessGone = useCallback(
        (event: WebViewRendererGoneEvent) => {
            clearLoadTimer();
            const didCrash = event.nativeEvent?.didCrash;
            const agora = Date.now();
            const recentes = rendererCrashesRef.current.filter(
                (ts) => agora - ts < RENDERER_CRASH_WINDOW_MS
            );
            recentes.push(agora);
            rendererCrashesRef.current = recentes;

            // Leitura SÍNCRONA do último aperto de memória: o renderer
            // morreu, o JS do RN não, então o dado já está aqui. Um await
            // neste ponto arriscaria não registrar a morte — que é a única
            // coisa que não pode faltar.
            const memoria = getLastMemoryPressure();
            const resumo =
                `renderer morreu (${recentes.length}/${RENDERER_CRASH_LIMIT} ` +
                `em ${RENDERER_CRASH_WINDOW_MS / 1000}s, didCrash=${didCrash})` +
                ` — ${describeMemoryPressure()}`;
            logError(
                'webview',
                `${resumo}: ${JSON.stringify(event.nativeEvent)}`
            );
            // Remoto também: o app-*.txt local é o que se perde num reboot ou
            // num reinstall, e foi exatamente assim que a evidência de 11/09
            // sumiu. O didCrash=false sozinho é INFERÊNCIA de pressão de
            // memória; os campos abaixo são a medida.
            sendRemoteAlert('webview_renderer_gone', resumo, {
                didCrash: didCrash ?? null,
                crashesNaJanela: recentes.length,
                janelaMs: RENDERER_CRASH_WINDOW_MS,
                appVersion: APP_VERSION,
                memoriaLabel: memoria?.label ?? null,
                memoriaAgeMs: memoria?.ageMs ?? null,
                memoriaAvailMb: memoria?.availMb ?? null,
                memoriaTotalMb: memoria?.totalMb ?? null,
                memoriaLowMemory: memoria?.lowMemory ?? null,
                memoriaTrimCount: memoria?.trimCount ?? null,
            });

            setLoaded(false);
            failedRef.current = false;

            if (recentes.length >= RENDERER_CRASH_LIMIT) {
                // Laço. Recriar de novo só alimentaria o ciclo, e ninguém
                // enxerga: heartbeat do JS batendo, main livre, os dois
                // watchdogs satisfeitos. Zera a janela pra que a próxima
                // rodada volte a ter as tentativas rápidas.
                rendererCrashesRef.current = [];
                failLoad(
                    resumo + ' — teto atingido, parando de recriar',
                    'Reiniciando o atendimento...'
                );
                return;
            }
            setWebviewKey((key) => key + 1);
        },
        [clearLoadTimer, failLoad]
    );

    return {
        loaded,
        failed,
        errorText,
        connected,
        webviewKey,
        retryNow,
        resetForNewUrl,
        handleLoadEnd,
        handleError,
        handleRenderProcessGone,
    };
};
