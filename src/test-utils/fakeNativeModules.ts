// ABOUTME: Builder de NativeModules + emissor de evento nativo (Fase 0, F6).
// Monta o objeto pro jest.mock('react-native', () => harness.reactNativeMock)
// injetando KioskModule/TotemConfigModule/SunmiK2Printer/LoggingModule/
// FiservSitefModule + `emitNative(name, payload)` que dispara os listeners do
// DeviceEventEmitter (o wiring de produção assina o emitter, não uma prop).

export interface NativeModulesOverrides {
    KioskModule?: Record<string, unknown>;
    TotemConfigModule?: Record<string, unknown>;
    SunmiK2Printer?: Record<string, unknown>;
    LoggingModule?: Record<string, unknown>;
    FiservSitefModule?: Record<string, unknown>;
}

export interface FakeNativeModules {
    NativeModules: Record<string, Record<string, unknown>>;
    DeviceEventEmitter: {
        addListener: jest.Mock;
        removeAllListeners: jest.Mock;
    };
    /** Dispara os listeners registrados para `name`. */
    emitNative(name: string, payload?: unknown): void;
    listeners: Map<string, ((payload: unknown) => void)[]>;
    /** Objeto pronto pro jest.mock('react-native', () => this). */
    reactNativeMock: Record<string, unknown>;
}

export const installNativeModules = (
    overrides: NativeModulesOverrides = {}
): FakeNativeModules => {
    const listeners = new Map<string, ((payload: unknown) => void)[]>();

    const DeviceEventEmitter = {
        addListener: jest.fn((name: string, cb: (payload: unknown) => void) => {
            const arr = listeners.get(name) ?? [];
            arr.push(cb);
            listeners.set(name, arr);
            return {
                remove: () => {
                    const current = listeners.get(name);
                    if (current) {
                        const i = current.indexOf(cb);
                        if (i >= 0) {
                            current.splice(i, 1);
                        }
                    }
                },
            };
        }),
        removeAllListeners: jest.fn((name?: string) => {
            if (name) {
                listeners.delete(name);
            } else {
                listeners.clear();
            }
        }),
    };

    const NativeModules: Record<string, Record<string, unknown>> = {
        KioskModule: {
            exitKiosk: jest.fn(() => Promise.resolve()),
            clearDeviceOwner: jest.fn(() => Promise.resolve()),
            enterKioskIfOwner: jest.fn(() => Promise.resolve()),
            ...overrides.KioskModule,
        },
        TotemConfigModule: {
            TOTEM_URL: 'https://auto.takeat.app',
            APP_VERSION: '0.1.0',
            ...overrides.TotemConfigModule,
        },
        SunmiK2Printer: {
            printProbe: jest.fn(() => Promise.resolve(true)),
            ...overrides.SunmiK2Printer,
        },
        LoggingModule: {
            sendLog: jest.fn(() => Promise.resolve()),
            // Ack de entrega (2xx) — o crash report só apaga o pendente
            // quando isto resolve true.
            sendLogAck: jest.fn(() => Promise.resolve(true)),
            setAuthToken: jest.fn(),
            BOOT_ID: 'boot-teste',
            ...overrides.LoggingModule,
        },
        FiservSitefModule: {
            startPayment: jest.fn(() =>
                Promise.resolve({ stage: 1, resultCode: 0, fields: {} })
            ),
            continueTransaction: jest.fn(() => Promise.resolve(true)),
            abortCurrent: jest.fn(() => Promise.resolve(true)),
            confirmTransaction: jest.fn(() => Promise.resolve(true)),
            finishPending: jest.fn(() =>
                Promise.resolve({ stage: 0, resultCode: 0, fields: {} })
            ),
            getQttPendingTransactions: jest.fn(() => Promise.resolve(0)),
            isAvailable: jest.fn(() => Promise.resolve(true)),
            // Identidade REAL da lib embarcada (bloco <vinfo> do libclisitef.so).
            // Era `{}`, que faz o detectLibVariant devolver 'desconhecido' — os
            // testes nunca exercitavam o caminho em que a lib se identifica, que
            // e o unico que acontece no device (T-14d).
            getVersions: jest.fn(() =>
                Promise.resolve({
                    clisitef: '7.0.117.123P.r1',
                    clisitefI: '7.0.117.123P.r1',
                })
            ),
            ...overrides.FiservSitefModule,
        },
    };

    const emitNative = (name: string, payload?: unknown): void => {
        (listeners.get(name) ?? []).forEach((cb) => cb(payload));
    };

    return {
        NativeModules,
        DeviceEventEmitter,
        emitNative,
        listeners,
        reactNativeMock: { NativeModules, DeviceEventEmitter },
    };
};
