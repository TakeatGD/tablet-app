// ABOUTME: Fake dirigível de @react-native-community/netinfo (Fase 0, F8) —
// `setConnected(bool)` dispara os callbacks registrados via addEventListener.
// Peça central pra testar o efeito NetInfo do useWebViewRecovery
// (offline→overlay; reconecta→retry). Passe `harness.mock` no
// `jest.mock('@react-native-community/netinfo', () => harness.mock)`.

export interface NetInfoState {
    isConnected: boolean;
    isInternetReachable: boolean | null;
    type: string;
}

export interface FakeNetInfo {
    /** O default export mockado (addEventListener/fetch). */
    mock: {
        addEventListener: jest.Mock;
        fetch: jest.Mock;
    };
    /** Listeners ativos (inspecionável). */
    listeners: ((state: NetInfoState) => void)[];
    /** Muda o estado e notifica todos os listeners. */
    setConnected(connected: boolean): void;
}

export const makeNetInfo = (initialConnected = true): FakeNetInfo => {
    const listeners: ((state: NetInfoState) => void)[] = [];
    let connected = initialConnected;

    const snapshot = (): NetInfoState => ({
        isConnected: connected,
        isInternetReachable: connected,
        type: connected ? 'wifi' : 'none',
    });

    const mock = {
        addEventListener: jest.fn((cb: (state: NetInfoState) => void) => {
            listeners.push(cb);
            // NetInfo real entrega o estado corrente na assinatura.
            cb(snapshot());
            return () => {
                const i = listeners.indexOf(cb);
                if (i >= 0) {
                    listeners.splice(i, 1);
                }
            };
        }),
        fetch: jest.fn(() => Promise.resolve(snapshot())),
    };

    return {
        mock,
        listeners,
        setConnected(next: boolean) {
            connected = next;
            listeners.forEach((cb) => cb(snapshot()));
        },
    };
};
