// ABOUTME: Batch B6 (HOOK-7) — boot da config + serviços (initPrinting →
// await initTef → setConfig, com gate da splash em config=null) e o
// handleConfigSave (urlChanged, guard config null, saveConfig rejeita →
// logError sem lançar). Também o export TOTEM_URL (BuildConfig × default).
jest.mock('../../printing/printerService', () => ({
    initPrinting: jest.fn(),
    applyPrinterConfig: jest.fn(),
    printQueue: { openTefViasGate: jest.fn() },
}));
jest.mock('../../tef/tefService', () => ({
    initTef: jest.fn(() => Promise.resolve()),
    applyTefConfig: jest.fn(),
    isTefBusy: jest.fn(() => false),
    tefJournal: { load: jest.fn() },
    whenTefRecoveryDone: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../tef/viasGate', () => ({
    releaseHeldTefVias: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../device/deviceInfo', () => ({
    readDeviceInfo: jest.fn(() => ({
        model: 'K2',
        brand: 'SUNMI',
        apiLevel: 33,
    })),
}));
jest.mock('../../device/profiles', () => ({
    getDeviceProfile: jest.fn(() => ({
        name: 'test',
        defaults: { printerDriver: 'mock', tefDriver: 'mock' },
    })),
}));
jest.mock('../../utils/fileLogger');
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
import {
    applyPrinterConfig,
    initPrinting,
} from '../../printing/printerService';
import {
    applyTefConfig,
    initTef,
    isTefBusy,
    whenTefRecoveryDone,
} from '../../tef/tefService';
import { printQueue } from '../../printing/printerService';
import { releaseHeldTefVias } from '../../tef/viasGate';
import { logError } from '../../utils/fileLogger';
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

/** Stubs padrão dos apply* (N2): outcome estruturado sem recusa —
 *  effectiveDriver ecoa o driver do snapshot. Chamar DEPOIS do
 *  clearAllMocks de cada describe. */
const stubApplyOutcomes = (): void => {
    mock(applyPrinterConfig).mockImplementation((s: { driver: string }) => ({
        warning: null,
        effectiveDriver: s.driver,
    }));
    mock(applyTefConfig).mockImplementation((s: { driver: string }) => ({
        warning: null,
        effectiveDriver: s.driver,
    }));
};

describe('useAppConfig — boot', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        stubApplyOutcomes();
        mock(initTef).mockResolvedValue(undefined);
        mock(saveConfig).mockResolvedValue(undefined);
        mock(releaseHeldTefVias).mockResolvedValue(undefined);
    });

    it('gate da splash: config null até initTef resolver; ordem initPrinting → initTef', async () => {
        const cfg = makeAppConfig({ urlPreset: 'local' });
        mock(loadConfig).mockResolvedValue(cfg);
        let resolveTef!: () => void;
        mock(initTef).mockReturnValue(
            new Promise<void>((r) => {
                resolveTef = r;
            })
        );

        const { result } = renderHook(() => useAppConfig(jest.fn()));
        await flush();

        expect(initPrinting).toHaveBeenCalledTimes(1);
        expect(initTef).toHaveBeenCalledTimes(1);
        expect(mock(initPrinting).mock.invocationCallOrder[0]).toBeLessThan(
            mock(initTef).mock.invocationCallOrder[0]
        );

        // Ainda esperando initTef → config null (WebView segurado).
        expect(result.current.config).toBeNull();
        expect(result.current.activeUrl).toBe(DEFAULT_TOTEM_URL);

        await act(async () => {
            resolveTef();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(result.current.config).toEqual(cfg);
        expect(result.current.activeUrl).toBe(LOCAL_URL);
    });

    it('libera as vias TEF retidas — depois do initTef e sem segurar a splash', async () => {
        const cfg = makeAppConfig({});
        mock(loadConfig).mockResolvedValue(cfg);
        // Portão que nunca resolve: o boot não pode ficar preso nele.
        mock(releaseHeldTefVias).mockReturnValue(
            new Promise<void>(() => undefined)
        );

        const { result } = renderHook(() => useAppConfig(jest.fn()));
        await flush();

        expect(releaseHeldTefVias).toHaveBeenCalledTimes(1);
        expect(mock(initTef).mock.invocationCallOrder[0]).toBeLessThan(
            mock(releaseHeldTefVias).mock.invocationCallOrder[0]
        );
        expect(result.current.config).toEqual(cfg);
        // Deps ligadas nos singletons reais (recovery → journal → fila).
        const deps = mock(releaseHeldTefVias).mock.calls[0][0] as {
            awaitRecovery: unknown;
            openGate: (v: unknown) => unknown;
        };
        expect(deps.awaitRecovery).toBe(whenTefRecoveryDone);
        const isVoided = jest.fn();
        deps.openGate(isVoided);
        expect(printQueue.openTefViasGate).toHaveBeenCalledWith(isVoided);
    });

    it('initTef lançando não impede a liberação das vias retidas', async () => {
        mock(loadConfig).mockResolvedValue(makeAppConfig({}));
        mock(initTef).mockRejectedValue(new Error('lib fora'));
        mock(releaseHeldTefVias).mockResolvedValue(undefined);

        renderHook(() => useAppConfig(jest.fn()));
        await flush();

        expect(releaseHeldTefVias).toHaveBeenCalledTimes(1);
    });

    it('initPrinting recebe o snapshot da config carregada', async () => {
        const cfg = makeAppConfig({ printerDriver: 'mock', printerWidth: 384 });
        mock(loadConfig).mockResolvedValue(cfg);
        renderHook(() => useAppConfig(jest.fn()));
        await flush();
        expect(initPrinting).toHaveBeenCalledWith(
            expect.objectContaining({ driver: 'mock', widthDots: 384 })
        );
        expect(initTef).toHaveBeenCalledWith(
            expect.objectContaining({ driver: 'mock' })
        );
    });
});

describe('useAppConfig — handleConfigSave', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        stubApplyOutcomes();
        mock(initTef).mockResolvedValue(undefined);
        mock(saveConfig).mockResolvedValue(undefined);
        mock(releaseHeldTefVias).mockResolvedValue(undefined);
    });

    const bootWith = async (cfg = makeAppConfig({ urlPreset: 'prod' })) => {
        mock(loadConfig).mockResolvedValue(cfg);
        const onUrlChanged = jest.fn();
        const hook = renderHook(() => useAppConfig(onUrlChanged));
        await flush();
        return { ...hook, onUrlChanged };
    };

    it('urlChanged → onUrlChanged; salva; aplica os dois snapshots', async () => {
        const { result, onUrlChanged } = await bootWith();
        const next = makeAppConfig({ urlPreset: 'local' }); // prod → local

        await act(async () => {
            result.current.handleConfigSave(next);
            await Promise.resolve();
        });

        expect(saveConfig).toHaveBeenCalledWith(next);
        expect(applyPrinterConfig).toHaveBeenCalledTimes(1);
        expect(applyTefConfig).toHaveBeenCalledTimes(1);
        expect(onUrlChanged).toHaveBeenCalledTimes(1);
        expect(result.current.config).toEqual(next);
    });

    it('repassa isTefBusy() ao applyPrinterConfig (N3: janela aprovado→vias)', async () => {
        const { result } = await bootWith();
        mock(isTefBusy).mockReturnValue(true);

        await act(async () => {
            result.current.handleConfigSave(makeAppConfig({}));
            await Promise.resolve();
        });
        expect(applyPrinterConfig).toHaveBeenLastCalledWith(
            expect.objectContaining({ driver: 'mock' }),
            { tefBusy: true }
        );

        mock(isTefBusy).mockReturnValue(false);
        await act(async () => {
            result.current.handleConfigSave(makeAppConfig({}));
            await Promise.resolve();
        });
        expect(applyPrinterConfig).toHaveBeenLastCalledWith(
            expect.objectContaining({ driver: 'mock' }),
            { tefBusy: false }
        );
    });

    it('sem troca de URL → NÃO chama onUrlChanged (mas aplica e salva)', async () => {
        const { result, onUrlChanged } = await bootWith();
        // Mesma URL efetiva (prod), muda só a largura.
        const next = makeAppConfig({ urlPreset: 'prod', printerWidth: 384 });

        await act(async () => {
            result.current.handleConfigSave(next);
            await Promise.resolve();
        });

        expect(onUrlChanged).not.toHaveBeenCalled();
        expect(applyPrinterConfig).toHaveBeenCalled();
        expect(applyTefConfig).toHaveBeenCalled();
        expect(saveConfig).toHaveBeenCalledWith(next);
    });

    it('1º save com config null: guard sem onUrlChanged, mas aplica e salva', async () => {
        // loadConfig nunca resolve → config permanece null.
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
        expect(applyPrinterConfig).toHaveBeenCalled();
        expect(applyTefConfig).toHaveBeenCalled();
        expect(saveConfig).toHaveBeenCalledWith(next);
        expect(result.current.config).toEqual(next);
    });

    // === N2 — draft recusado NÃO pode ser persistido =====================
    it('recusa TEF → persiste o driver revertido e devolve o warning (N2)', async () => {
        const { result } = await bootWith(
            makeAppConfig({ tefDriver: 'fiserv-sitef' })
        );
        mock(applyTefConfig).mockReturnValue({
            warning: 'troca de driver TEF fiserv-sitef → mock RECUSADA',
            effectiveDriver: 'fiserv-sitef',
        });
        const next = makeAppConfig({ tefDriver: 'mock', printerWidth: 384 });

        let warnings: string[] = [];
        await act(async () => {
            warnings = result.current.handleConfigSave(next);
            await Promise.resolve();
        });

        // É o teste que mata o N2: o AsyncStorage recebe a config EFETIVA
        // (driver revertido), nunca o draft recusado — senão o próximo
        // boot subiria com TEF mock (aprova sem cobrar).
        expect(saveConfig).toHaveBeenCalledWith(
            expect.objectContaining({
                tefDriver: 'fiserv-sitef',
                printerWidth: 384, // o resto do draft persiste intacto
            })
        );
        expect(warnings).toEqual([
            'troca de driver TEF fiserv-sitef → mock RECUSADA',
        ]);
        expect(result.current.config?.tefDriver).toBe('fiserv-sitef');
    });

    it('recusa impressora → persiste o driver revertido (N2, lado print)', async () => {
        const { result } = await bootWith(
            makeAppConfig({ printerDriver: 'sunmi-k2' })
        );
        mock(applyPrinterConfig).mockReturnValue({
            warning: 'troca de driver de impressão sunmi-k2 → mock RECUSADA',
            effectiveDriver: 'sunmi-k2',
        });
        const next = makeAppConfig({ printerDriver: 'mock' });

        let warnings: string[] = [];
        await act(async () => {
            warnings = result.current.handleConfigSave(next);
            await Promise.resolve();
        });

        expect(saveConfig).toHaveBeenCalledWith(
            expect.objectContaining({ printerDriver: 'sunmi-k2' })
        );
        expect(warnings).toHaveLength(1);
        expect(result.current.config?.printerDriver).toBe('sunmi-k2');
    });

    it('recusa dupla → os dois warnings e os dois drivers revertidos', async () => {
        const { result } = await bootWith(
            makeAppConfig({
                tefDriver: 'fiserv-sitef',
                printerDriver: 'sunmi-k2',
            })
        );
        mock(applyPrinterConfig).mockReturnValue({
            warning: 'print RECUSADA',
            effectiveDriver: 'sunmi-k2',
        });
        mock(applyTefConfig).mockReturnValue({
            warning: 'tef RECUSADA',
            effectiveDriver: 'fiserv-sitef',
        });

        let warnings: string[] = [];
        await act(async () => {
            warnings = result.current.handleConfigSave(
                makeAppConfig({ tefDriver: 'mock', printerDriver: 'mock' })
            );
            await Promise.resolve();
        });

        expect(warnings).toEqual(['print RECUSADA', 'tef RECUSADA']);
        expect(saveConfig).toHaveBeenCalledWith(
            expect.objectContaining({
                tefDriver: 'fiserv-sitef',
                printerDriver: 'sunmi-k2',
            })
        );
    });

    it('aplica ANTES de persistir (ordem apply → saveConfig)', async () => {
        const { result } = await bootWith();
        await act(async () => {
            result.current.handleConfigSave(makeAppConfig({}));
            await Promise.resolve();
        });
        const applyOrder = mock(applyTefConfig).mock.invocationCallOrder[0];
        const saveOrder = mock(saveConfig).mock.invocationCallOrder[0];
        expect(applyOrder).toBeLessThan(saveOrder);
    });

    it('sem recusa → devolve [] e persiste o draft como veio', async () => {
        const { result } = await bootWith();
        const next = makeAppConfig({ printerWidth: 384 });
        let warnings: string[] = ['sentinela'];
        await act(async () => {
            warnings = result.current.handleConfigSave(next);
            await Promise.resolve();
        });
        expect(warnings).toEqual([]);
        expect(saveConfig).toHaveBeenCalledWith(next);
    });

    it('saveConfig rejeita → logError, sem lançar', async () => {
        const { result } = await bootWith();
        mock(saveConfig).mockRejectedValueOnce(new Error('disco cheio'));
        const next = makeAppConfig({ printerWidth: 384 });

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
