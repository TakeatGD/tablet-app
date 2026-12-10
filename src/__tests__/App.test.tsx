// ABOUTME: Render do composition root App.tsx — só o wiring: gate da splash
// (config null), WebView × overlay de erro conforme a recovery, gesto oculto,
// leitura do token do front, update automático do boot e a tela
// "Atualizando". useAppConfig/useWebViewRecovery/WebView/ConfigScreen e o
// autoUpdate são mockados; Splash, useHiddenGesture e o parse do token são
// reais.
jest.mock('../utils/fileLogger');

const mockInjectJavaScript = jest.fn();
const mockGoBack = jest.fn();
jest.mock('react-native-webview', () => {
    const rn = require('react-native');
    const ReactLib = require('react');
    return {
        __esModule: true,
        WebView: ReactLib.forwardRef(
            (props: Record<string, unknown>, ref: unknown) => {
                ReactLib.useImperativeHandle(ref, () => ({
                    injectJavaScript: mockInjectJavaScript,
                    goBack: mockGoBack,
                    reload: jest.fn(),
                }));
                return ReactLib.createElement(rn.View, {
                    testID: 'webview',
                    onMessage: props.onMessage,
                    onLoadEnd: props.onLoadEnd,
                    onNavigationStateChange: props.onNavigationStateChange,
                    onShouldStartLoadWithRequest:
                        props.onShouldStartLoadWithRequest,
                    applicationNameForUserAgent:
                        props.applicationNameForUserAgent,
                });
            }
        ),
    };
});

// Reload diário: no-op (coberto em useDailyReload.test).
jest.mock('../hooks/useDailyReload', () => ({ useDailyReload: jest.fn() }));

let mockConfigScreenSpy: jest.Mock;
jest.mock('../config/ConfigScreen', () => ({
    ConfigScreen: (props: { visible: boolean }) => {
        mockConfigScreenSpy(props);
        return null;
    },
}));

let mockAppCfg: {
    config: unknown;
    activeUrl: string;
    handleConfigSave: jest.Mock;
};
jest.mock('../hooks/useAppConfig', () => ({
    __esModule: true,
    TOTEM_URL: 'https://main.dhs1151rg8mt8.amplifyapp.com',
    useAppConfig: (onUrlChanged: () => void) => {
        void onUrlChanged;
        return mockAppCfg;
    },
}));

let mockRecovery: Record<string, unknown>;
jest.mock('../hooks/useWebViewRecovery', () => ({
    useWebViewRecovery: () => mockRecovery,
}));

jest.mock('../update/appUpdate', () => ({
    reportPendingUpdateOutcome: jest.fn(() => Promise.resolve()),
}));
let mockWindowRun: (() => Promise<unknown>) | null = null;
jest.mock('../update/autoUpdate', () => ({
    runAutoUpdate: jest.fn(() => Promise.resolve('none')),
    bootPending: jest.fn(() => Promise.resolve(true)),
    subscribeUpdateWindow: jest.fn((run: () => Promise<unknown>) => {
        mockWindowRun = run;
        return { remove: jest.fn() };
    }),
}));
jest.mock('../utils/backend', () => ({
    ...jest.requireActual('../utils/backend'),
    rememberAuthToken: jest.fn(),
    setBackendUrl: jest.fn(),
}));

import { render, screen, fireEvent, act } from '../test-utils/renderHarness';
import React from 'react';
import App, { TOKEN_REFRESH_TIMEOUT_MS, UPDATING_TEXT } from '../App';
import { makeAppConfig } from '../test-utils/makeAppConfig';
import { bootPending, runAutoUpdate } from '../update/autoUpdate';
import {
    READ_TOKEN_SCRIPT,
    rememberAuthToken,
    setBackendUrl,
} from '../utils/backend';

const HOST = 'https://main.dhs1151rg8mt8.amplifyapp.com';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJpZCI6Mn0.c2lnbmF0dXJh';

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

const tokenMessage = (
    url = `${HOST}/menu`,
    token: unknown = JSON.stringify(JWT)
) => ({
    nativeEvent: {
        url,
        data: JSON.stringify({ type: 'TAKEAT_TABLET_TOKEN', token }),
    },
});

const flush = async () => {
    await act(async () => {
        for (let i = 0; i < 5; i++) {
            await Promise.resolve();
        }
    });
};

describe('App (composition root)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockConfigScreenSpy = jest.fn();
        mockAppCfg = {
            config: makeAppConfig(),
            activeUrl: HOST,
            handleConfigSave: jest.fn(),
        };
        mockRecovery = healthyRecovery();
        (bootPending as jest.Mock).mockResolvedValue(true);
        (runAutoUpdate as jest.Mock).mockResolvedValue('none');
    });

    it('config null → só a splash mínima (sem WebView, sem ConfigScreen)', () => {
        mockAppCfg.config = null;
        render(<App />);
        expect(screen.getByText('Takeat')).toBeTruthy();
        expect(screen.queryByTestId('webview')).toBeNull();
        expect(mockConfigScreenSpy).not.toHaveBeenCalled();
    });

    it('config + recovery saudável → WebView montado, sem overlay de erro', () => {
        render(<App />);
        expect(screen.getByTestId('webview')).toBeTruthy();
        expect(screen.queryByText(/Sem conexão/)).toBeNull();
        expect(mockConfigScreenSpy.mock.calls[0][0].visible).toBe(false);
    });

    it('UA leva a versão do shell (TakeatTablet/…)', () => {
        render(<App />);
        expect(
            screen.getByTestId('webview').props.applicationNameForUserAgent
        ).toMatch(/^TakeatTablet\//);
    });

    it('backend da tela oculta vai para o shell', () => {
        mockAppCfg.config = makeAppConfig({
            backendUrl: 'http://localhost:3333',
        });
        render(<App />);
        expect(setBackendUrl).toHaveBeenCalledWith('http://localhost:3333');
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
        expect(screen.getByText('Takeat')).toBeTruthy();
        expect(screen.queryByText(/Sem conexão/)).toBeNull();
    });

    it('gesto oculto: 7 toques → ConfigScreen visible=true', () => {
        render(<App />);
        const area = screen.getByTestId('config-gesture-area');
        for (let i = 0; i < 7; i++) {
            fireEvent.press(area);
        }
        expect(mockConfigScreenSpy.mock.calls.at(-1)?.[0].visible).toBe(true);
    });

    it('menos de 7 toques → config continua oculta', () => {
        render(<App />);
        const area = screen.getByTestId('config-gesture-area');
        for (let i = 0; i < 6; i++) {
            fireEvent.press(area);
        }
        expect(mockConfigScreenSpy.mock.calls.at(-1)?.[0].visible).toBe(false);
    });

    it('loadEnd → repassa à recovery e pede o token ao front', () => {
        render(<App />);
        const event = { nativeEvent: { url: HOST } };
        act(() => {
            screen.getByTestId('webview').props.onLoadEnd(event);
        });
        expect(mockRecovery.handleLoadEnd).toHaveBeenCalledWith(event);
        expect(mockInjectJavaScript).toHaveBeenCalledWith(READ_TOKEN_SCRIPT);
    });

    it('token do front → guarda e roda o update do boot UMA vez', async () => {
        render(<App />);
        const webview = screen.getByTestId('webview');
        await act(async () => {
            webview.props.onMessage(tokenMessage());
        });
        await flush();
        expect(rememberAuthToken).toHaveBeenCalledWith(JWT);
        expect(runAutoUpdate).toHaveBeenCalledWith(
            'boot',
            expect.any(Function)
        );

        await act(async () => {
            webview.props.onMessage(tokenMessage());
        });
        await flush();
        expect(rememberAuthToken).toHaveBeenCalledTimes(1);
        expect(runAutoUpdate).toHaveBeenCalledTimes(1);
    });

    it('token renovado pelo front → guarda o novo', async () => {
        const renewed = 'eyJhbGciOiJIUzI1NiJ9.eyJpZCI6M30.b3V0cmE';
        render(<App />);
        const webview = screen.getByTestId('webview');
        await act(async () => {
            webview.props.onMessage(tokenMessage());
        });
        await act(async () => {
            webview.props.onMessage(
                tokenMessage(`${HOST}/menu`, JSON.stringify(renewed))
            );
        });
        await flush();
        expect(rememberAuthToken).toHaveBeenNthCalledWith(1, JWT);
        expect(rememberAuthToken).toHaveBeenNthCalledWith(2, renewed);
    });

    it('troca de rota sem recarregar (login do front) → pede o token', () => {
        render(<App />);
        act(() => {
            screen.getByTestId('webview').props.onNavigationStateChange({
                url: `${HOST}/menu`,
                canGoBack: true,
                loading: true,
            });
        });
        expect(mockInjectJavaScript).toHaveBeenCalledWith(READ_TOKEN_SCRIPT);
    });

    it('janela das 04:00 já cumprida → boot não instala', async () => {
        (bootPending as jest.Mock).mockResolvedValue(false);
        render(<App />);
        await act(async () => {
            screen.getByTestId('webview').props.onMessage(tokenMessage());
        });
        await flush();
        expect(rememberAuthToken).toHaveBeenCalledWith(JWT);
        expect(runAutoUpdate).not.toHaveBeenCalled();
    });

    it('sem login (token null) → nada guardado, nada consultado', async () => {
        render(<App />);
        await act(async () => {
            screen
                .getByTestId('webview')
                .props.onMessage(tokenMessage(`${HOST}/login`, null));
        });
        await flush();
        expect(rememberAuthToken).not.toHaveBeenCalled();
        expect(runAutoUpdate).not.toHaveBeenCalled();
    });

    it('mensagem de origem fora da allowlist → descartada', async () => {
        render(<App />);
        await act(async () => {
            screen
                .getByTestId('webview')
                .props.onMessage(tokenMessage('https://evil.example.com/'));
        });
        await flush();
        expect(rememberAuthToken).not.toHaveBeenCalled();
    });

    it('mensagem que não é do token → ignorada', async () => {
        render(<App />);
        await act(async () => {
            screen.getByTestId('webview').props.onMessage({
                nativeEvent: { url: HOST, data: '{"t":"HELLO"}' },
            });
        });
        await flush();
        expect(rememberAuthToken).not.toHaveBeenCalled();
    });

    it('instalando → tela "Atualizando"; falhou → some', async () => {
        let finish: (r: string) => void = () => undefined;
        (runAutoUpdate as jest.Mock).mockImplementation(
            (_reason: string, onInstalling: () => void) => {
                onInstalling();
                return new Promise((r) => {
                    finish = r;
                });
            }
        );
        render(<App />);
        await act(async () => {
            screen.getByTestId('webview').props.onMessage(tokenMessage());
        });
        await flush();
        expect(screen.getByText(UPDATING_TEXT)).toBeTruthy();
        expect(screen.queryByText(/Sem conexão/)).toBeNull();
        await act(async () => {
            finish('failed');
        });
        await flush();
        expect(screen.queryByText(UPDATING_TEXT)).toBeNull();
    });

    it('alarme das 04:00 → pede o token ao front e só então consulta', async () => {
        (bootPending as jest.Mock).mockResolvedValue(false);
        render(<App />);
        expect(mockWindowRun).not.toBeNull();
        let windowDone: Promise<unknown> = Promise.resolve();
        await act(async () => {
            windowDone = mockWindowRun?.() ?? Promise.resolve();
        });
        expect(mockInjectJavaScript).toHaveBeenCalledWith(READ_TOKEN_SCRIPT);
        expect(runAutoUpdate).not.toHaveBeenCalled();

        await act(async () => {
            screen.getByTestId('webview').props.onMessage(tokenMessage());
            await windowDone;
        });
        expect(rememberAuthToken).toHaveBeenCalledWith(JWT);
        expect(runAutoUpdate).toHaveBeenCalledWith(
            'daily',
            expect.any(Function)
        );
        expect(
            (rememberAuthToken as jest.Mock).mock.invocationCallOrder[0]
        ).toBeLessThan(
            (runAutoUpdate as jest.Mock).mock.invocationCallOrder[0]
        );
    });

    it('alarme das 04:00 sem resposta do front → consulta com o token guardado', async () => {
        jest.useFakeTimers();
        try {
            render(<App />);
            let windowDone: Promise<unknown> = Promise.resolve();
            await act(async () => {
                windowDone = mockWindowRun?.() ?? Promise.resolve();
            });
            expect(runAutoUpdate).not.toHaveBeenCalled();
            await act(async () => {
                jest.advanceTimersByTime(TOKEN_REFRESH_TIMEOUT_MS);
                await windowDone;
            });
            expect(rememberAuthToken).not.toHaveBeenCalled();
            expect(runAutoUpdate).toHaveBeenCalledWith(
                'daily',
                expect.any(Function)
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it('front deslogado responde (token null) → consulta sem esperar o prazo', async () => {
        render(<App />);
        let windowDone: Promise<unknown> = Promise.resolve();
        await act(async () => {
            windowDone = mockWindowRun?.() ?? Promise.resolve();
        });
        await act(async () => {
            screen
                .getByTestId('webview')
                .props.onMessage(tokenMessage(`${HOST}/login`, null));
            await windowDone;
        });
        expect(rememberAuthToken).not.toHaveBeenCalled();
        expect(runAutoUpdate).toHaveBeenCalledWith(
            'daily',
            expect.any(Function)
        );
    });

    it('onShouldStartLoadWithRequest: host ativo e takeat.app permitidos, externo bloqueado', () => {
        render(<App />);
        const guard = screen.getByTestId('webview').props
            .onShouldStartLoadWithRequest as (r: { url: string }) => boolean;
        expect(guard({ url: `${HOST}/menu` })).toBe(true);
        expect(guard({ url: 'https://gd.takeat.app/x' })).toBe(true);
        expect(guard({ url: 'https://evil.example.com/' })).toBe(false);
    });
});
