// ABOUTME: Composition root do shell — WebView fullscreen + splash, bridge
// web↔RN, tela de config oculta e emitters de evento. A lógica vive nos
// hooks (src/hooks), na bridge (src/bridge/createBridgeRouter) e nos
// services; aqui só o wiring e o JSX.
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
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { PROTOCOL_VERSION } from './bridge/BridgeRouter';
import { createBridgeRouter } from './bridge/createBridgeRouter';
import { createMessageOriginGuard } from './bridge/messageOriginGuard';
import { Splash } from './components/Splash';
import { APP_VERSION } from './config';
import type { ScreenScale } from './config/AppConfig';
import { ConfigScreen } from './config/ConfigScreen';
import { TOTEM_URL, useAppConfig } from './hooks/useAppConfig';
import { HtmlCaptureHost } from './printing/nfce/HtmlCaptureHost';
import { useDailyReload } from './hooks/useDailyReload';
import { useHiddenGesture } from './hooks/useHiddenGesture';
import { useMemoryPressure } from './hooks/useMemoryPressure';
import { useWatchdogHeartbeat } from './hooks/useWatchdogHeartbeat';
import { useWebViewRecovery } from './hooks/useWebViewRecovery';
import { printQueue, setBridgeEventEmitter } from './printing/printerService';
import { isTefBusy, setTefEventEmitter } from './tef/tefService';
import { reportPendingUpdateOutcome } from './update/appUpdate';
import { logInfo, logWarn } from './utils/fileLogger';
import { hostOf, isAllowedUrl } from './utils/navigationAllowlist';

// Marca o wrapper; o agentClient do self-service decide bridge×HTTP por
// window.__TAKEAT_TOTEM__ (protocolo: docs/arquitetura-totem-android-rn.md
// §3.3). Injetado ANTES do load e de novo no fim: no WebView 55 o
// beforeContentLoaded (onPageStarted) pode executar no documento anterior e
// o marcador se perder.
const INJECTED_MARKER = `window.__TAKEAT_TOTEM__={appVersion:'${APP_VERSION}',protocolVersion:${PROTOCOL_VERSION}};true;`;

// O webapp lê a escala do UA (index.html do self-service): o UA chega antes
// da página, o marcador acima não.
const userAgentSuffix = (screenScale: ScreenScale): string =>
    `TakeatTotem/${APP_VERSION}` +
    (screenScale === 'nativa' ? ' TakeatEscala/nativa' : '');

const App = () => {
    const webViewRef = useRef<WebView>(null);
    const [configVisible, setConfigVisible] = useState(false);
    const [lastHello, setLastHello] = useState<string | null>(null);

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
    // Recreates AUTOMÁTICOS adiados com transação TEF viva: recriar o
    // WebView no meio do pagamento descarta a resposta do PAY (cliente
    // cobrado, webapp de volta no /welcome).
    const recovery = useWebViewRecovery(activeUrl, {
        deferAutoRecreate: isTefBusy,
    });
    resetForNewUrlRef.current = recovery.resetForNewUrl;
    // Ref pro reload diário ([] no useDailyReload): identidade fresca a
    // cada render sem reagendar o timer.
    const recoveryRef = useRef(recovery);
    recoveryRef.current = recovery;

    const activeHost = hostOf(activeUrl);
    const bridgeRouter = useMemo(
        () => createBridgeRouter(setLastHello, () => setConfigVisible(true)),
        []
    );

    // Eventos espontâneos RN→web (PRINTER_STATUS/PAY_STATUS) saem pelo WebView.
    useEffect(() => {
        const emit = (event: string, payload: object) => {
            webViewRef.current?.postMessage(JSON.stringify({ event, payload }));
        };
        setBridgeEventEmitter(emit);
        setTefEventEmitter(emit);
        return () => {
            setBridgeEventEmitter(null);
            setTefEventEmitter(null);
        };
    }, []);

    // Totem não tem botão back; no emulador, ignorar.
    useEffect(() => {
        const sub = BackHandler.addEventListener(
            'hardwareBackPress',
            () => true
        );
        return () => sub.remove();
    }, []);

    useEffect(() => {
        logInfo('app', `boot v${APP_VERSION} url=${TOTEM_URL}`);
        void reportPendingUpdateOutcome();
    }, []);

    // Reload diário às 04:00 (deploys/limpeza de memória). Recria pela KEY
    // (recovery.retryNow) — o `reload()` imperativo sobre carga pendente
    // emite loadEnd fantasma e deixa WebView em branco com o watchdog
    // desarmado (medido no K2, ver useWebViewRecovery). Ocupado (TEF/fila)
    // → adia em janelas de 10min.
    useDailyReload(
        useCallback(() => recoveryRef.current.retryNow(), []),
        useCallback(() => !isTefBusy() && printQueue.size === 0, [])
    );

    const handleCornerTap = useHiddenGesture(
        useCallback(() => {
            // Gesto ativo durante o pagamento cobriria o fluxo TEF com o
            // modal de config (prompts invisíveis → transação morre em
            // timeout). O watchdog nativo garante que "ocupado" não é
            // eterno mesmo com a lib travada.
            if (isTefBusy()) {
                logInfo(
                    'config',
                    'gesto da tela oculta ignorado — transação TEF em curso'
                );
                return;
            }
            setConfigVisible(true);
        }, [])
    );

    // Só documento da allowlist fala com a bridge: postMessage é global no
    // WebView — sem esta guarda, QUALQUER página carregada alcançaria
    // PAY/PRINT/TEF_REPLY. Mesma allowlist da navegação (isAllowedUrl).
    const messageOriginGuard = useMemo(
        () => createMessageOriginGuard((message) => logWarn('bridge', message)),
        []
    );

    const handleMessage = useCallback(
        (event: WebViewMessageEvent) => {
            if (!messageOriginGuard(event.nativeEvent.url, activeHost)) {
                return;
            }
            void bridgeRouter
                .handleRawMessage(event.nativeEvent.data)
                .then((response) => {
                    if (response) {
                        webViewRef.current?.postMessage(response);
                    }
                });
        },
        [bridgeRouter, messageOriginGuard, activeHost]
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

    // Blip de rede durante o pagamento NÃO cobre a tela: a Splash de erro
    // esconderia os prompts do TEF ("insira o cartão"/senha) com o pinpad
    // ativo. `failed` (página realmente quebrada) continua cobrindo.
    // isTefBusy é lido no render; o tick abaixo re-renderiza enquanto
    // estivermos offline pra reavaliar quando a transação terminar.
    const suppressOfflineOverlay = !recovery.connected && isTefBusy();
    const [, forceTick] = useState(0);
    useEffect(() => {
        if (recovery.connected) {
            return;
        }
        const timer = setInterval(() => forceTick((n) => n + 1), 3000);
        return () => clearInterval(timer);
    }, [recovery.connected]);

    const showOverlay =
        !config ||
        !recovery.loaded ||
        recovery.failed ||
        (!recovery.connected && !suppressOfflineOverlay);
    const showError = recovery.failed || !recovery.connected;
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
            {/* Captura offscreen de DANFE/via do cliente HTML: primeiro filho
                = desenhada ATRÁS do WebView principal (cobre a tela toda). */}
            <HtmlCaptureHost />
            <WebView
                key={`${recovery.webviewKey}-${activeUrl}-${config.screenScale}`}
                ref={webViewRef}
                source={{ uri: activeUrl }}
                style={styles.webview}
                onLoadEnd={recovery.handleLoadEnd}
                onError={recovery.handleError}
                onHttpError={recovery.handleError}
                onRenderProcessGone={recovery.handleRenderProcessGone}
                onShouldStartLoadWithRequest={handleShouldStartLoad}
                onMessage={handleMessage}
                injectedJavaScriptBeforeContentLoaded={INJECTED_MARKER}
                injectedJavaScript={INJECTED_MARKER}
                applicationNameForUserAgent={userAgentSuffix(
                    config.screenScale
                )}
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
                    version={APP_VERSION}
                />
            )}
            {/* Área invisível do gesto da tela oculta — TOPO, AO CENTRO.
                Pressable (não View+onTouchEnd): o WebView consome o toque
                nativamente e um View cru nunca recebe o evento.

                ⚠️ Ela é INVISÍVEL mas ENGOLE O TOQUE, então o critério do
                lugar não é "não esconde nada": é "nunca tem nada clicável
                embaixo". Até 01/09 ela ficava em 90×90 no canto superior
                ESQUERDO — exatamente onde o self-service desenha o botão
                Voltar (TotemHeader tem padding 40, o ícone cai em 40–76).
                O cliente tocava a seta, nada acontecia, ele batia de novo —
                e 7 toques em 5s abriam esta tela de técnico na cara dele.
                Também cobria "Continuar comprando" do carrinho, o "Voltar
                para o cardápio" e o logo da SideBar (que é clicável).

                O topo central é o único vão que sobrevive a todas as 18
                rotas e aos overlays: dentro do wrapper ele cai no espaço
                morto da HomologNav, que é `space-between` com um
                `<span aria-hidden>` vazio à esquerda e o ENCERRAR à direita.
                Sem a nav, o topo central é banner, logo ou título — todos
                `<img>`/texto sem handler. Ver docs/dev/tasklist §varredura
                01/09. */}
            <Pressable
                style={styles.gestureArea}
                onPress={handleCornerTap}
                testID="config-gesture-area"
            />
            <ConfigScreen
                visible={configVisible}
                config={config}
                activeUrl={activeUrl}
                lastHello={lastHello}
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
        // 200×64 no topo, centrado (left 50% + metade da largura negativa,
        // que é como se centraliza absoluto no Yoga). A altura é EXATAMENTE
        // a da HomologNav (64) de propósito: assim a área nunca desce abaixo
        // dela. Maior que os 90×90 antigos em área, e num vão de verdade.
        //
        // Resíduo conhecido: sem nav E sem banner, o conteúdo do Menu começa
        // em y=32 e a busca ficaria sob a metade de baixo desta faixa. No
        // wrapper isso só acontece na janela de boot frio, antes de o
        // marcador do wrapper existir — o cliente ainda não está usando.
        height: 64,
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
