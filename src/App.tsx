// ABOUTME: Composition root do shell do tablet — WebView fullscreen + splash,
// tela de config oculta, leitura do token do front e update automático. A
// lógica vive nos hooks (src/hooks) e nos services; aqui só o wiring e o JSX.
import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import {
    BackHandler,
    Pressable,
    StatusBar,
    StyleSheet,
    View,
} from 'react-native';
import {
    WebView,
    WebViewMessageEvent,
    WebViewNavigation,
} from 'react-native-webview';
import { createMessageOriginGuard } from './bridge/messageOriginGuard';
import { Splash } from './components/Splash';
import { APP_VERSION } from './config';
import { ConfigScreen } from './config/ConfigScreen';
import { TOTEM_URL, useAppConfig } from './hooks/useAppConfig';
import { useDailyReload } from './hooks/useDailyReload';
import { useHiddenGesture } from './hooks/useHiddenGesture';
import { useMemoryPressure } from './hooks/useMemoryPressure';
import { useWatchdogHeartbeat } from './hooks/useWatchdogHeartbeat';
import { useWebViewRecovery } from './hooks/useWebViewRecovery';
import { reportPendingUpdateOutcome } from './update/appUpdate';
import {
    bootPending,
    runAutoUpdate,
    subscribeUpdateWindow,
} from './update/autoUpdate';
import {
    parseFrontToken,
    READ_TOKEN_SCRIPT,
    rememberAuthToken,
    setBackendUrl,
    TOKEN_MESSAGE_TYPE,
} from './utils/backend';
import { logInfo, logWarn } from './utils/fileLogger';
import { hostOf, isAllowedUrl } from './utils/navigationAllowlist';

// A versão do shell no UA: a adoção de cada release aparece no RUM do
// Datadog (service:tablet) sem rota nova.
const USER_AGENT_SUFFIX = `TakeatTablet/${APP_VERSION}`;

export const UPDATING_TEXT = 'Atualizando o app. Volta em instantes.';

// Espera da resposta do front antes da consulta das 04:00. Sem resposta
// (página em branco, WebView parado), a consulta segue com o token guardado.
export const TOKEN_REFRESH_TIMEOUT_MS = 3000;

const App = () => {
    const webViewRef = useRef<WebView>(null);
    const [configVisible, setConfigVisible] = useState(false);
    const [updating, setUpdating] = useState(false);
    const canGoBackRef = useRef(false);
    const bootUpdateDoneRef = useRef(false);
    const tokenWaitersRef = useRef<Array<() => void>>([]);
    const lastTokenRef = useRef<string | null>(null);

    // Prova de vida da thread JS pro watchdog nativo (JS-wedge → restart
    // de processo). Fica no App, não atrelado ao WebView: recreate/daily
    // reload não param a batida.
    useWatchdogHeartbeat();

    // Aperto de memória do sistema. Só guarda o último; quem lê é a morte do
    // renderer, para não precisar mais adivinhar pelo didCrash.
    useMemoryPressure();

    // useAppConfig precisa avisar a recovery na troca de URL e a recovery
    // precisa da activeUrl — o ref quebra a dependência circular entre os
    // dois hooks sem estado extra.
    const resetForNewUrlRef = useRef<() => void>(() => undefined);
    const { config, activeUrl, handleConfigSave } = useAppConfig(
        useCallback(() => resetForNewUrlRef.current(), [])
    );
    const recovery = useWebViewRecovery(activeUrl);
    resetForNewUrlRef.current = recovery.resetForNewUrl;
    // Ref pro reload diário ([] no useDailyReload): identidade fresca a
    // cada render sem reagendar o timer.
    const recoveryRef = useRef(recovery);
    recoveryRef.current = recovery;

    useEffect(() => {
        if (config) {
            setBackendUrl(config.backendUrl);
        }
    }, [config]);

    // Voltar do Android: navega no histórico do front; na raiz, não sai.
    useEffect(() => {
        const sub = BackHandler.addEventListener('hardwareBackPress', () => {
            if (canGoBackRef.current) {
                webViewRef.current?.goBack();
            }
            return true;
        });
        return () => sub.remove();
    }, []);

    useEffect(() => {
        logInfo('app', `boot v${APP_VERSION} url=${TOTEM_URL}`);
        void reportPendingUpdateOutcome();
    }, []);

    const startAutoUpdate = useCallback(async (reason: 'boot' | 'daily') => {
        const result = await runAutoUpdate(reason, () => setUpdating(true));
        if (result !== 'installing') {
            setUpdating(false);
        }
    }, []);

    const requestFrontToken = useCallback(() => {
        webViewRef.current?.injectJavaScript(READ_TOKEN_SCRIPT);
    }, []);

    // O token guardado pode não existir (login do front não recarrega a
    // página) ou estar vencido (o front renova a cada 24 h): a consulta das
    // 04:00 pede o atual ao front antes.
    const refreshFrontToken = useCallback(
        () =>
            new Promise<void>((resolve) => {
                let timer: ReturnType<typeof setTimeout> | null = null;
                const finish = () => {
                    if (timer !== null) {
                        clearTimeout(timer);
                    }
                    tokenWaitersRef.current = tokenWaitersRef.current.filter(
                        (waiter) => waiter !== finish
                    );
                    resolve();
                };
                timer = setTimeout(finish, TOKEN_REFRESH_TIMEOUT_MS);
                tokenWaitersRef.current.push(finish);
                requestFrontToken();
            }),
        [requestFrontToken]
    );

    useEffect(() => {
        const sub = subscribeUpdateWindow(async () => {
            await refreshFrontToken();
            await startAutoUpdate('daily');
        });
        return () => sub.remove();
    }, [refreshFrontToken, startAutoUpdate]);

    // Reload diário das 04:00 (deploys do front/limpeza de memória). Recria
    // pela KEY (recovery.retryNow) — o `reload()` imperativo sobre carga
    // pendente emite loadEnd fantasma e deixa WebView em branco com o
    // watchdog desarmado (ver useWebViewRecovery).
    useDailyReload(
        useCallback(() => recoveryRef.current.retryNow(), []),
        useCallback(() => true, [])
    );

    const handleCornerTap = useHiddenGesture(
        useCallback(() => setConfigVisible(true), [])
    );

    // Só documento da allowlist fala com o shell: postMessage é global no
    // WebView — sem esta guarda, QUALQUER página carregada entregaria um
    // "token" ao shell. Mesma allowlist da navegação (isAllowedUrl).
    const messageOriginGuard = useMemo(
        () => createMessageOriginGuard((message) => logWarn('bridge', message)),
        []
    );
    const activeHost = hostOf(activeUrl);

    const handleMessage = useCallback(
        (event: WebViewMessageEvent) => {
            if (!messageOriginGuard(event.nativeEvent.url, activeHost)) {
                return;
            }
            let message: { type?: unknown; token?: unknown } | null = null;
            try {
                message = JSON.parse(event.nativeEvent.data);
            } catch {
                return;
            }
            if (!message || message.type !== TOKEN_MESSAGE_TYPE) {
                return;
            }
            const token = parseFrontToken(message.token);
            if (token && token !== lastTokenRef.current) {
                lastTokenRef.current = token;
                rememberAuthToken(token);
            }
            [...tokenWaitersRef.current].forEach((finish) => finish());
            if (!token || bootUpdateDoneRef.current) {
                return;
            }
            bootUpdateDoneRef.current = true;
            void bootPending().then((run) => {
                if (run) {
                    void startAutoUpdate('boot');
                }
            });
        },
        [messageOriginGuard, activeHost, startAutoUpdate]
    );

    const handleLoadEnd = useCallback(
        (event: Parameters<typeof recovery.handleLoadEnd>[0]) => {
            recovery.handleLoadEnd(event);
            requestFrontToken();
        },
        [recovery, requestFrontToken]
    );

    // Troca de rota sem recarregar a página (o login do front, inclusive)
    // também chega aqui.
    const handleNavigationStateChange = useCallback(
        (state: WebViewNavigation) => {
            canGoBackRef.current = state.canGoBack;
            requestFrontToken();
        },
        [requestFrontToken]
    );

    const handleShouldStartLoad = useCallback(
        (request: { url: string }) => {
            const allowed = isAllowedUrl(request.url, activeHost);
            if (!allowed && __DEV__) {
                console.log('[nav bloqueada]', request.url);
            }
            return allowed;
        },
        [activeHost]
    );

    const showOverlay =
        !config ||
        !recovery.loaded ||
        recovery.failed ||
        !recovery.connected ||
        updating;
    const showError = !updating && (recovery.failed || !recovery.connected);
    // Só o caminho de falha com causa conhecida (laço de crash de renderer)
    // sobrescreve o texto; queda de rede segue no default da Splash.
    const errorText = recovery.failed ? recovery.errorText : null;

    if (!config) {
        // Config ainda carregando do AsyncStorage — splash pura.
        return (
            <View style={styles.container}>
                <StatusBar hidden />
                <Splash />
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <StatusBar hidden />
            <WebView
                key={`${recovery.webviewKey}-${activeUrl}`}
                ref={webViewRef}
                source={{ uri: activeUrl }}
                style={styles.webview}
                onLoadEnd={handleLoadEnd}
                onError={recovery.handleError}
                onHttpError={recovery.handleError}
                onRenderProcessGone={recovery.handleRenderProcessGone}
                onShouldStartLoadWithRequest={handleShouldStartLoad}
                onNavigationStateChange={handleNavigationStateChange}
                onMessage={handleMessage}
                applicationNameForUserAgent={USER_AGENT_SUFFIX}
                domStorageEnabled
                cacheEnabled
                javaScriptEnabled
                mediaPlaybackRequiresUserAction={false}
                allowsBackForwardNavigationGestures={false}
                allowFileAccess={false}
                setSupportMultipleWindows={false}
                setBuiltInZoomControls={false}
                setDisplayZoomControls={false}
                textZoom={100}
                webviewDebuggingEnabled={__DEV__ || undefined}
            />
            {showOverlay && (
                <Splash
                    showError={showError}
                    errorText={errorText}
                    statusText={updating ? UPDATING_TEXT : null}
                    version={APP_VERSION}
                />
            )}
            {/* Área invisível do gesto da tela oculta — TOPO, AO CENTRO.
                Pressable (não View+onTouchEnd): o WebView consome o toque
                nativamente e um View cru nunca recebe o evento.

                ⚠️ Ela é INVISÍVEL mas ENGOLE O TOQUE, então o critério do
                lugar não é "não esconde nada": é "nunca tem nada clicável
                embaixo" no front do tablet. */}
            <Pressable
                style={styles.gestureArea}
                onPress={handleCornerTap}
                testID="config-gesture-area"
            />
            <ConfigScreen
                visible={configVisible}
                config={config}
                activeUrl={activeUrl}
                onSave={handleConfigSave}
                onClose={() => setConfigVisible(false)}
                onReloadWebView={recovery.retryNow}
            />
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    gestureArea: {
        height: 40,
        left: '50%',
        marginLeft: -100,
        position: 'absolute',
        top: 0,
        width: 200,
    },
    webview: {
        flex: 1,
    },
});

export default App;
