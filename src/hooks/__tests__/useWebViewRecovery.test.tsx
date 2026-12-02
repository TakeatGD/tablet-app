// ABOUTME: Batch B6 (HOOK-6) — máquina de recuperação do WebView. Watchdog,
// backoff, NetInfo, loadEnd/error/rendererGone, retryNow/resetForNewUrl e
// cleanup. Usa renderHarness + fakeNetInfo (driven) + fake timers. É a
// resiliência de campo do K2 (bug da splash muda ~2min medido).
jest.mock('../../utils/fileLogger');
// O alerta remoto é efeito colateral do crash de renderer; aqui só importa
// QUE ele sai e com o quê — o transporte tem contrato próprio.
jest.mock('../../utils/remoteLog', () => ({ sendRemoteAlert: jest.fn() }));

// NetInfo dirigível: o factory (hoisted) delega pro harness mutável criado no
// beforeEach; addEventListener/fetch só leem mockNetHarness quando o hook roda.
let mockNetHarness: ReturnType<typeof makeNetInfo>;
jest.mock('@react-native-community/netinfo', () => ({
    __esModule: true,
    default: {
        addEventListener: (
            cb: Parameters<typeof mockNetHarness.mock.addEventListener>[0]
        ) => mockNetHarness.mock.addEventListener(cb),
        fetch: () => mockNetHarness.mock.fetch(),
    },
}));

import { renderHook, act } from '../../test-utils/renderHarness';
import { makeNetInfo } from '../../test-utils/fakeNetInfo';
import { useWebViewRecovery } from '../useWebViewRecovery';
import { sendRemoteAlert } from '../../utils/remoteLog';
import {
    LOAD_TIMEOUT_MS,
    RENDERER_CRASH_LIMIT,
    RENDERER_CRASH_WINDOW_MS,
    retryDelay,
} from '../webviewTimings';

const ACTIVE_URL = 'https://auto.takeat.app';

const loadEndEvent = (url: string) => ({ nativeEvent: { url } });
const errorEvent = (over: {
    url?: string;
    code?: number;
    statusCode?: number;
}) => ({
    nativeEvent: { url: ACTIVE_URL, ...over },
});
const rendererGoneEvent = (didCrash = true) => ({
    nativeEvent: { didCrash },
});

describe('useWebViewRecovery', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers();
        mockNetHarness = makeNetInfo(true);
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it('estado inicial: não carregado, sem falha, conectado', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        expect(result.current.loaded).toBe(false);
        expect(result.current.failed).toBe(false);
        expect(result.current.connected).toBe(true);
        expect(result.current.webviewKey).toBe(0);
    });

    it('watchdog: sem loadEnd, estoura LOAD_TIMEOUT_MS → failed + retry recria o WebView', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));

        act(() => {
            jest.advanceTimersByTime(LOAD_TIMEOUT_MS);
        });
        expect(result.current.failed).toBe(true);
        expect(result.current.webviewKey).toBe(0);

        act(() => {
            jest.advanceTimersByTime(retryDelay(0));
        });
        expect(result.current.webviewKey).toBe(1);
        // retryNow NÃO limpa failed (a mensagem fica de pé enquanto reconecta).
        expect(result.current.failed).toBe(true);

        // failedRef zerado → o próximo loadEnd na URL ativa conta.
        act(() => {
            result.current.handleLoadEnd(loadEndEvent(ACTIVE_URL));
        });
        expect(result.current.loaded).toBe(true);
    });

    it('handleLoadEnd na URL ativa → loaded e limpa o watchdog', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleLoadEnd(loadEndEvent(ACTIVE_URL + '/home'));
        });
        expect(result.current.loaded).toBe(true);
        expect(result.current.failed).toBe(false);

        // Watchdog desarmado: passar do timeout não derruba a tela.
        act(() => {
            jest.advanceTimersByTime(LOAD_TIMEOUT_MS * 2);
        });
        expect(result.current.failed).toBe(false);
        expect(result.current.loaded).toBe(true);
    });

    it('handleLoadEnd de about:blank / URL alheia é ignorado', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleLoadEnd(loadEndEvent('about:blank'));
        });
        expect(result.current.loaded).toBe(false);
        act(() => {
            result.current.handleLoadEnd(loadEndEvent('https://outra.app/x'));
        });
        expect(result.current.loaded).toBe(false);
    });

    it('invariante: com failedRef true, loadEnd OK NÃO seta loaded (a falha fica de pé)', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleError(errorEvent({ code: -8 }));
        });
        expect(result.current.failed).toBe(true);
        act(() => {
            result.current.handleLoadEnd(loadEndEvent(ACTIVE_URL));
        });
        expect(result.current.loaded).toBe(false);
        expect(result.current.failed).toBe(true);
    });

    it('handleError: frame principal com code presente → derruba a tela', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleError(errorEvent({ code: -8 }));
        });
        expect(result.current.failed).toBe(true);
    });

    it('handleError: HTTP >= 500 no frame principal → derruba', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleError(errorEvent({ statusCode: 502 }));
        });
        expect(result.current.failed).toBe(true);
    });

    it('handleError: subresource statusCode < 500 (favicon 404) é ignorado', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleError(errorEvent({ statusCode: 404 }));
        });
        expect(result.current.failed).toBe(false);
    });

    it('handleError: URL diferente da ativa é ignorada', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleError({
                nativeEvent: { url: 'https://outra.app/y', code: -8 },
            });
        });
        expect(result.current.failed).toBe(false);
    });

    it('handleRenderProcessGone: recria o WebView e zera a falha pendente', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleLoadEnd(loadEndEvent(ACTIVE_URL));
        });
        expect(result.current.loaded).toBe(true);

        act(() => {
            result.current.handleRenderProcessGone(rendererGoneEvent());
        });
        expect(result.current.loaded).toBe(false);
        expect(result.current.webviewKey).toBe(1);

        // failedRef zerado → loadEnd volta a contar.
        act(() => {
            result.current.handleLoadEnd(loadEndEvent(ACTIVE_URL));
        });
        expect(result.current.loaded).toBe(true);
    });

    // 🔴 O didCrash sozinho é INFERÊNCIA: `false` cobre "o sistema matou por
    // memória" e mais um punhado de causas. A leitura do onTrimMemory entra
    // aqui para o registro da morte sair com MEDIDA junto — e ela é síncrona
    // de propósito: um await neste ponto arriscaria não registrar a morte.
    it('o registro da morte do renderer carrega a pressão de memória', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleRenderProcessGone(rendererGoneEvent(false));
        });
        expect(sendRemoteAlert).toHaveBeenCalledWith(
            'webview_renderer_gone',
            expect.stringContaining('memoria:'),
            expect.objectContaining({
                didCrash: false,
                memoriaLabel: null,
                memoriaAvailMb: null,
            })
        );
    });

    // 🔴 O onRenderProcessGone é API 26+ — o K2 é API 25, então o MK15 é o
    // PRIMEIRO aparelho da frota em que este caminho dispara. O handler
    // recriava o WebView na hora, para sempre, sem contar tentativa: renderer
    // morrendo por memória (didCrash=false, 1,9 GB) vira laço invisível aos
    // dois watchdogs (heartbeat batendo, main livre) e o cliente vê a splash
    // piscando com o carrinho voltando do zero.
    it('crash de renderer em laço para de recriar ao bater o teto', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));

        for (let i = 1; i < RENDERER_CRASH_LIMIT; i++) {
            act(() => {
                result.current.handleRenderProcessGone(
                    rendererGoneEvent(false)
                );
            });
            // Abaixo do teto segue recriando NA HORA — um crash isolado se
            // recupera em ~2s e o cliente mal vê.
            expect(result.current.webviewKey).toBe(i);
            expect(result.current.failed).toBe(false);
        }

        act(() => {
            result.current.handleRenderProcessGone(rendererGoneEvent(false));
        });

        // No teto: NÃO recria (key parada) e cai na tela de erro + backoff.
        expect(result.current.webviewKey).toBe(RENDERER_CRASH_LIMIT - 1);
        expect(result.current.failed).toBe(true);
        // E a mensagem não mente sobre a causa: o Wi-Fi está ótimo.
        expect(result.current.errorText).not.toBeNull();
        expect(result.current.errorText).not.toMatch(/conex/i);
    });

    it('crashes espaçados além da janela não somam para o teto', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        for (let i = 0; i < RENDERER_CRASH_LIMIT * 2; i++) {
            act(() => {
                result.current.handleRenderProcessGone(rendererGoneEvent());
                jest.advanceTimersByTime(RENDERER_CRASH_WINDOW_MS + 1000);
            });
            expect(result.current.failed).toBe(false);
        }
    });

    it('crash de renderer também sai no log REMOTO, com o didCrash', () => {
        // O app-*.txt local é o que se perde num reboot ou num reinstall — foi
        // assim que a evidência de 11/09 sumiu. didCrash=false é o sinal de
        // que o SISTEMA matou o renderer para recuperar memória.
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleRenderProcessGone(rendererGoneEvent(false));
        });
        expect(sendRemoteAlert).toHaveBeenCalledWith(
            'webview_renderer_gone',
            expect.stringContaining('didCrash=false'),
            expect.objectContaining({ didCrash: false, crashesNaJanela: 1 })
        );
    });

    it('scheduleRetry é no-op se já há timer armado (dois erros = um retry)', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleError(errorEvent({ code: -8 }));
        });
        act(() => {
            result.current.handleError(errorEvent({ code: -8 }));
        });
        act(() => {
            jest.advanceTimersByTime(retryDelay(0));
        });
        // Só um retry disparou → webviewKey incrementou uma vez.
        expect(result.current.webviewKey).toBe(1);
    });

    it('retryNow público: recria já e cancela o retry agendado; failed permanece', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleError(errorEvent({ code: -8 }));
        });
        act(() => {
            result.current.retryNow();
        });
        expect(result.current.webviewKey).toBe(1);
        expect(result.current.failed).toBe(true);

        const key = result.current.webviewKey;
        // O retry que estava agendado foi limpo; nada dispara antes do watchdog.
        act(() => {
            jest.advanceTimersByTime(retryDelay(0) + 1000);
        });
        expect(result.current.webviewKey).toBe(key);
    });

    it('resetForNewUrl: limpa failed + timers e recria o WebView', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            result.current.handleError(errorEvent({ code: -8 }));
        });
        expect(result.current.failed).toBe(true);

        act(() => {
            result.current.resetForNewUrl();
        });
        expect(result.current.failed).toBe(false);
        expect(result.current.webviewKey).toBe(1);
        expect(result.current.loaded).toBe(false);
    });

    it('NetInfo: offline → connected false', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        expect(result.current.connected).toBe(true);
        act(() => {
            mockNetHarness.setConnected(false);
        });
        expect(result.current.connected).toBe(false);
    });

    it('NetInfo: reconectar com falha pendente → retry imediato', () => {
        const { result } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        act(() => {
            mockNetHarness.setConnected(false);
        });
        act(() => {
            result.current.handleError(errorEvent({ code: -8 }));
        });
        const key = result.current.webviewKey;
        act(() => {
            mockNetHarness.setConnected(true);
        });
        expect(result.current.connected).toBe(true);
        expect(result.current.webviewKey).toBe(key + 1);
    });

    it('troca de activeUrl rearma o watchdog', () => {
        const { result, rerender } = renderHook(
            ({ url }) => useWebViewRecovery(url),
            { initialProps: { url: ACTIVE_URL } }
        );
        act(() => {
            result.current.handleLoadEnd(loadEndEvent(ACTIVE_URL));
        });
        expect(result.current.loaded).toBe(true);

        const newUrl = 'https://totemstaging.takeat.app';
        rerender({ url: newUrl });
        act(() => {
            jest.advanceTimersByTime(LOAD_TIMEOUT_MS);
        });
        // Novo watchdog disparou na URL nova → failed.
        expect(result.current.failed).toBe(true);
    });

    it('cleanup: unmount limpa timers (nada dispara depois, sem throw)', () => {
        const { unmount } = renderHook(() => useWebViewRecovery(ACTIVE_URL));
        unmount();
        expect(() =>
            act(() => {
                jest.advanceTimersByTime(LOAD_TIMEOUT_MS * 3);
            })
        ).not.toThrow();
    });
});

describe('useWebViewRecovery - defer com TEF ocupado (12.2/0804)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers();
        mockNetHarness = makeNetInfo(true);
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it('backoff automatico ADIA o recreate enquanto o TEF esta ocupado', async () => {
        const { RECREATE_DEFER_MS } = require('../useWebViewRecovery');
        let busy = true;
        const { result } = renderHook(() =>
            useWebViewRecovery(ACTIVE_URL, {
                deferAutoRecreate: () => busy,
            })
        );

        act(() => {
            jest.advanceTimersByTime(LOAD_TIMEOUT_MS);
        });
        expect(result.current.failed).toBe(true);

        // O backoff dispara, mas com transacao viva NAO recria (a resposta
        // do PAY seria descartada pela pagina nova).
        act(() => {
            jest.advanceTimersByTime(retryDelay(0));
        });
        expect(result.current.webviewKey).toBe(0);

        // Segue adiando em janelas curtas...
        act(() => {
            jest.advanceTimersByTime(RECREATE_DEFER_MS);
        });
        expect(result.current.webviewKey).toBe(0);

        // ...e recria assim que a transacao termina.
        busy = false;
        act(() => {
            jest.advanceTimersByTime(RECREATE_DEFER_MS);
        });
        expect(result.current.webviewKey).toBe(1);
    });
});
