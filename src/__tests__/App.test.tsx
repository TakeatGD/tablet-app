// ABOUTME: Render do composition root App.tsx (Onda 3, RENDER) — só o wiring:
// gate da splash (config null), WebView × overlay de erro conforme a recovery,
// gesto oculto e abertura da config pela bridge, e o registro/limpeza dos
// event emitters. useAppConfig/useWebViewRecovery/createBridgeRouter/WebView/
// ConfigScreen/CaptureHosts são mockados; Splash e useHiddenGesture são reais.
jest.mock('../utils/fileLogger');

// WebView nativo → View marcada (não montamos o webview real no jsdom).
// Encaminha onMessage/onShouldStartLoadWithRequest pro teste inspecionar e
// expõe postMessage/reload no ref (usados pelo App) via imperative handle.
const mockPostMessage = jest.fn();
jest.mock('react-native-webview', () => {
    const rn = require('react-native');
    const ReactLib = require('react');
    return {
        __esModule: true,
        WebView: ReactLib.forwardRef(
            (
                props: {
                    onMessage?: unknown;
                    onShouldStartLoadWithRequest?: unknown;
                },
                ref: unknown
            ) => {
                ReactLib.useImperativeHandle(ref, () => ({
                    postMessage: mockPostMessage,
                    reload: jest.fn(),
                }));
                return ReactLib.createElement(rn.View, {
                    testID: 'webview',
                    onMessage: props.onMessage,
                    onShouldStartLoadWithRequest:
                        props.onShouldStartLoadWithRequest,
                });
            }
        ),
    };
});

// Host de captura offscreen → nada (tem cadeia RNFS/view-shot).
jest.mock('../printing/nfce/HtmlCaptureHost', () => ({
    HtmlCaptureHost: () => null,
}));

// Emitters espontâneos RN→web + gates de ciclo de vida (12/0804): o App
// consulta printQueue.size e isTefBusy() no reload diário/gesto/overlay.
jest.mock('../printing/printerService', () => ({
    setBridgeEventEmitter: jest.fn(),
    printQueue: { size: 0 },
}));
jest.mock('../tef/tefService', () => ({
    setTefEventEmitter: jest.fn(),
    isTefBusy: jest.fn(() => false),
}));

// Reload diário: no-op (coberto em useDailyReload.test).
jest.mock('../hooks/useDailyReload', () => ({ useDailyReload: jest.fn() }));

// ConfigScreen → espião das props (visible). Retorna null.
let mockConfigScreenSpy: jest.Mock;
jest.mock('../config/ConfigScreen', () => ({
    ConfigScreen: (props: { visible: boolean }) => {
        mockConfigScreenSpy(props);
        return null;
    },
}));

// Bridge: captura (setLastHello, openConfig) e devolve um router inerte.
let mockBridgeArgs: { setHello: (h: string) => void; openConfig: () => void };
let mockHandleRawMessage: jest.Mock;
jest.mock('../bridge/createBridgeRouter', () => ({
    createBridgeRouter: (
        setHello: (h: string) => void,
        openConfig: () => void
    ) => {
        mockBridgeArgs = { setHello, openConfig };
        return { handleRawMessage: mockHandleRawMessage };
    },
}));

// useAppConfig / useWebViewRecovery dirigíveis por variável de módulo.
let mockAppCfg: {
    config: unknown;
    activeUrl: string;
    handleConfigSave: jest.Mock;
};
jest.mock('../hooks/useAppConfig', () => ({
    __esModule: true,
    TOTEM_URL: 'https://auto.takeat.app',
    useAppConfig: (onUrlChanged: () => void) => {
        void onUrlChanged;
        return mockAppCfg;
    },
}));

let mockRecovery: Record<string, unknown>;
jest.mock('../hooks/useWebViewRecovery', () => ({
    useWebViewRecovery: () => mockRecovery,
}));

import { render, screen, fireEvent, act } from '../test-utils/renderHarness';
import React from 'react';
import App from '../App';
import { makeAppConfig } from '../test-utils/makeAppConfig';
import { setBridgeEventEmitter } from '../printing/printerService';
import { isTefBusy, setTefEventEmitter } from '../tef/tefService';

const healthyRecovery = () => ({
    loaded: true,
    failed: false,
    connected: true,
    webviewKey: 0,
    retryNow: jest.fn(),
    resetForNewUrl: jest.fn(),
    handleLoadEnd: jest.fn(),
    handleError: jest.fn(),
    handleRenderProcessGone: jest.fn(),
});

describe('App (composition root)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockConfigScreenSpy = jest.fn();
        mockHandleRawMessage = jest.fn(() => Promise.resolve(null));
        mockAppCfg = {
            config: makeAppConfig(),
            activeUrl: 'https://auto.takeat.app',
            handleConfigSave: jest.fn(),
        };
        mockRecovery = healthyRecovery();
    });

    it('config null → só a splash mínima (sem WebView, sem ConfigScreen)', () => {
        mockAppCfg.config = null;
        render(<App />);
        expect(screen.getByText('Totem Takeat')).toBeTruthy();
        expect(screen.queryByTestId('webview')).toBeNull();
        expect(mockConfigScreenSpy).not.toHaveBeenCalled();
    });

    it('config + recovery saudável → WebView montado, sem overlay de erro', () => {
        render(<App />);
        expect(screen.getByTestId('webview')).toBeTruthy();
        expect(screen.queryByText(/Sem conexão/)).toBeNull();
        // ConfigScreen presente porém oculto.
        expect(mockConfigScreenSpy).toHaveBeenCalled();
        expect(mockConfigScreenSpy.mock.calls[0][0].visible).toBe(false);
    });

    it('recovery.failed → overlay de erro (Sem conexão) sobre o WebView', () => {
        mockRecovery = { ...healthyRecovery(), failed: true };
        render(<App />);
        expect(screen.getByTestId('webview')).toBeTruthy();
        expect(screen.getByText('Sem conexão. Reconectando...')).toBeTruthy();
    });

    it('recovery desconectada (connected=false) → overlay de erro', () => {
        mockRecovery = { ...healthyRecovery(), connected: false };
        render(<App />);
        expect(screen.getByText('Sem conexão. Reconectando...')).toBeTruthy();
    });

    it('recovery ainda carregando (loaded=false) → overlay SEM erro', () => {
        mockRecovery = { ...healthyRecovery(), loaded: false };
        render(<App />);
        // Overlay presente (Splash), mas conexão ok → sem mensagem de erro.
        expect(screen.getByText('Totem Takeat')).toBeTruthy();
        expect(screen.queryByText(/Sem conexão/)).toBeNull();
    });

    it('gesto oculto: 7 toques no canto → ConfigScreen visible=true', () => {
        render(<App />);
        const area = screen.getByTestId('config-gesture-area');
        for (let i = 0; i < 7; i++) {
            fireEvent.press(area);
        }
        const last = mockConfigScreenSpy.mock.calls.at(-1)?.[0];
        expect(last.visible).toBe(true);
    });

    it('gesto oculto IGNORADO com transação TEF em curso (12.3/0804)', () => {
        (isTefBusy as jest.Mock).mockReturnValue(true);
        render(<App />);
        const area = screen.getByTestId('config-gesture-area');
        for (let i = 0; i < 7; i++) {
            fireEvent.press(area);
        }
        const last = mockConfigScreenSpy.mock.calls.at(-1)?.[0];
        // O modal de config cobriria os prompts do TEF — gesto não abre.
        expect(last.visible).toBe(false);
        (isTefBusy as jest.Mock).mockReturnValue(false);
    });

    it('blip de rede com TEF ocupado NÃO cobre a tela (12.2/0804)', () => {
        (isTefBusy as jest.Mock).mockReturnValue(true);
        mockRecovery = { ...healthyRecovery(), connected: false };
        render(<App />);
        // A Splash de erro esconderia "insira o cartão"/senha do pinpad.
        expect(screen.queryByText(/Sem conexão/)).toBeNull();
        (isTefBusy as jest.Mock).mockReturnValue(false);
    });

    it('menos de 7 toques → config continua oculta', () => {
        render(<App />);
        const area = screen.getByTestId('config-gesture-area');
        for (let i = 0; i < 6; i++) {
            fireEvent.press(area);
        }
        const last = mockConfigScreenSpy.mock.calls.at(-1)?.[0];
        expect(last.visible).toBe(false);
    });

    it('bridge openConfig → abre a ConfigScreen', () => {
        render(<App />);
        act(() => {
            mockBridgeArgs.openConfig();
        });
        const last = mockConfigScreenSpy.mock.calls.at(-1)?.[0];
        expect(last.visible).toBe(true);
    });

    it('onMessage do WebView → roteia a mensagem crua pela bridge', async () => {
        render(<App />);
        const webview = screen.getByTestId('webview');
        await act(async () => {
            webview.props.onMessage({ nativeEvent: { data: '{"t":"HELLO"}' } });
            await Promise.resolve();
        });
        expect(mockHandleRawMessage).toHaveBeenCalledWith('{"t":"HELLO"}');
        // Resposta null → não reposta nada pro WebView.
        expect(mockPostMessage).not.toHaveBeenCalled();
    });

    it('onMessage com resposta não-nula → reposta pro WebView', async () => {
        mockHandleRawMessage = jest.fn(() => Promise.resolve('{"ok":1}'));
        render(<App />);
        const webview = screen.getByTestId('webview');
        await act(async () => {
            webview.props.onMessage({ nativeEvent: { data: 'x' } });
            await Promise.resolve();
        });
        expect(mockPostMessage).toHaveBeenCalledWith('{"ok":1}');
    });

    // --- Guarda de origem do onMessage (P2 09/09): postMessage é global
    // no WebView; só documento da allowlist alcança a bridge. ------------
    it('onMessage com url do host ativo → roteia normal', async () => {
        render(<App />);
        const webview = screen.getByTestId('webview');
        await act(async () => {
            webview.props.onMessage({
                nativeEvent: {
                    data: '{"t":"PAY"}',
                    url: 'https://auto.takeat.app/payment',
                },
            });
            await Promise.resolve();
        });
        expect(mockHandleRawMessage).toHaveBeenCalledWith('{"t":"PAY"}');
    });

    it('onMessage de origem fora da allowlist → descartado sem eco', async () => {
        mockHandleRawMessage = jest.fn(() => Promise.resolve('{"ok":1}'));
        render(<App />);
        const webview = screen.getByTestId('webview');
        await act(async () => {
            webview.props.onMessage({
                nativeEvent: {
                    data: '{"t":"PAY"}',
                    url: 'https://evil.example.com/',
                },
            });
            await Promise.resolve();
        });
        expect(mockHandleRawMessage).not.toHaveBeenCalled();
        expect(mockPostMessage).not.toHaveBeenCalled();
    });

    it('onMessage de about:blank (boot frio) → roteia', async () => {
        render(<App />);
        const webview = screen.getByTestId('webview');
        await act(async () => {
            webview.props.onMessage({
                nativeEvent: { data: '{"t":"HELLO"}', url: 'about:blank' },
            });
            await Promise.resolve();
        });
        expect(mockHandleRawMessage).toHaveBeenCalledWith('{"t":"HELLO"}');
    });

    it('onMessage SEM url (WebView velho / getUrl null) → fail-open', async () => {
        render(<App />);
        const webview = screen.getByTestId('webview');
        await act(async () => {
            webview.props.onMessage({ nativeEvent: { data: '{"t":"X"}' } });
            await Promise.resolve();
        });
        expect(mockHandleRawMessage).toHaveBeenCalledWith('{"t":"X"}');
    });

    it('onShouldStartLoadWithRequest: host takeat.app permitido, externo bloqueado', () => {
        render(<App />);
        const guard = screen.getByTestId('webview').props
            .onShouldStartLoadWithRequest as (r: { url: string }) => boolean;
        expect(guard({ url: 'https://auto.takeat.app/menu' })).toBe(true);
        expect(guard({ url: 'https://sub.takeat.app/x' })).toBe(true);
        expect(guard({ url: 'https://evil.example.com/' })).toBe(false);
    });

    it('registra os event emitters no mount e limpa no unmount', () => {
        const view = render(<App />);
        expect(setBridgeEventEmitter).toHaveBeenCalledWith(
            expect.any(Function)
        );
        expect(setTefEventEmitter).toHaveBeenCalledWith(expect.any(Function));
        view.unmount();
        expect(setBridgeEventEmitter).toHaveBeenLastCalledWith(null);
        expect(setTefEventEmitter).toHaveBeenLastCalledWith(null);
    });
});
