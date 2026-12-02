// ABOUTME: Boot da config (gate da splash em config=null) e o
// handleConfigSave (urlChanged, guard config null, saveConfig rejeita →
// logError sem lançar). Também o export TOTEM_URL (BuildConfig × default).
jest.mock('../../device/deviceInfo', () => ({
    readDeviceInfo: jest.fn(() => ({
        model: 'SM-X230',
        brand: 'samsung',
        apiLevel: 36,
    })),
}));
jest.mock('../../utils/fileLogger');
jest.mock('../../utils/crashReportHandler', () => ({
    sendPendingCrashReport: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../config/AppConfig', () => {
    const actual = jest.requireActual('../../config/AppConfig');
    return {
        ...actual,
        loadConfig: jest.fn(),
        saveConfig: jest.fn(() => Promise.resolve()),
    };
});

import { renderHook, act } from '../../test-utils/renderHarness';
import { useAppConfig } from '../useAppConfig';
import { LOCAL_URL, loadConfig, saveConfig } from '../../config/AppConfig';
import { logError } from '../../utils/fileLogger';
import { sendPendingCrashReport } from '../../utils/crashReportHandler';
import { makeAppConfig } from '../../test-utils/makeAppConfig';
import { DEFAULT_TOTEM_URL } from '../../config';

const mock = (fn: unknown): jest.Mock => fn as jest.Mock;

const flush = async (): Promise<void> => {
    await act(async () => {
        for (let i = 0; i < 5; i++) {
            await Promise.resolve();
        }
    });
};

const bootWith = async (cfg = makeAppConfig()) => {
    mock(loadConfig).mockResolvedValue(cfg);
    const onUrlChanged = jest.fn();
    const hook = renderHook(() => useAppConfig(onUrlChanged));
    await flush();
    return { ...hook, onUrlChanged };
};

describe('useAppConfig — boot', () => {
    beforeEach(() => jest.clearAllMocks());

    it('gate da splash: config null até o loadConfig resolver', async () => {
        let resolve: (c: ReturnType<typeof makeAppConfig>) => void = () =>
            undefined;
        mock(loadConfig).mockReturnValue(
            new Promise((r) => {
                resolve = r;
            })
        );
        const { result } = renderHook(() => useAppConfig(jest.fn()));
        expect(result.current.config).toBeNull();
        expect(result.current.activeUrl).toBe(DEFAULT_TOTEM_URL);
        const cfg = makeAppConfig({ urlPreset: 'local' });
        await act(async () => {
            resolve(cfg);
            await Promise.resolve();
        });
        expect(result.current.config).toEqual(cfg);
        expect(result.current.activeUrl).toBe(LOCAL_URL);
    });

    it('manda o crash report pendente depois de carregar', async () => {
        await bootWith();
        expect(sendPendingCrashReport).toHaveBeenCalledTimes(1);
    });
});

describe('useAppConfig — handleConfigSave', () => {
    beforeEach(() => jest.clearAllMocks());

    it('urlChanged → onUrlChanged; salva', async () => {
        const { result, onUrlChanged } = await bootWith();
        const next = makeAppConfig({ urlPreset: 'local' });
        let warnings: string[] = ['x'];
        await act(async () => {
            warnings = result.current.handleConfigSave(next);
            await Promise.resolve();
        });
        expect(onUrlChanged).toHaveBeenCalledTimes(1);
        expect(saveConfig).toHaveBeenCalledWith(next);
        expect(warnings).toEqual([]);
        expect(result.current.activeUrl).toBe(LOCAL_URL);
    });

    it('sem troca de URL → NÃO chama onUrlChanged (mas salva)', async () => {
        const { result, onUrlChanged } = await bootWith();
        const next = makeAppConfig({ backendUrl: 'http://localhost:3333' });
        await act(async () => {
            result.current.handleConfigSave(next);
            await Promise.resolve();
        });
        expect(onUrlChanged).not.toHaveBeenCalled();
        expect(saveConfig).toHaveBeenCalledWith(next);
        expect(result.current.config).toEqual(next);
    });

    it('1º save com config null: guard sem onUrlChanged, mas salva', async () => {
        mock(loadConfig).mockReturnValue(new Promise<never>(() => undefined));
        const onUrlChanged = jest.fn();
        const { result } = renderHook(() => useAppConfig(onUrlChanged));
        expect(result.current.config).toBeNull();
        const next = makeAppConfig({ urlPreset: 'local' });
        await act(async () => {
            result.current.handleConfigSave(next);
            await Promise.resolve();
        });
        expect(onUrlChanged).not.toHaveBeenCalled();
        expect(saveConfig).toHaveBeenCalledWith(next);
    });

    it('saveConfig rejeita → logError, sem lançar', async () => {
        const { result } = await bootWith();
        mock(saveConfig).mockRejectedValueOnce(new Error('disco cheio'));
        const next = makeAppConfig({ backendUrl: 'http://x' });
        await act(async () => {
            expect(() => result.current.handleConfigSave(next)).not.toThrow();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(logError).toHaveBeenCalledWith(
            'config',
            expect.stringContaining('falha salvando config')
        );
    });
});

describe('useAppConfig — TOTEM_URL (BuildConfig)', () => {
    const rn = require('react-native');

    afterEach(() => {
        delete rn.NativeModules.TotemConfigModule;
    });

    it('sem TotemConfigModule → cai no DEFAULT_TOTEM_URL', () => {
        delete rn.NativeModules.TotemConfigModule;
        let mod: typeof import('../useAppConfig');
        jest.isolateModules(() => {
            mod = require('../useAppConfig');
        });
        expect(mod!.TOTEM_URL).toBe(DEFAULT_TOTEM_URL);
    });

    it('com BuildConfig.TOTEM_URL → usa o valor injetado', () => {
        rn.NativeModules.TotemConfigModule = {
            TOTEM_URL: 'https://staging.example',
        };
        let mod: typeof import('../useAppConfig');
        jest.isolateModules(() => {
            mod = require('../useAppConfig');
        });
        expect(mod!.TOTEM_URL).toBe('https://staging.example');
    });
});
