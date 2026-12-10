// ABOUTME: Update automático — janela diária das 04:00 (qual é a mais
// recente, quando o boot instala) e o fluxo consulta → instala sem
// confirmação, que nunca lança.
import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('../../utils/fileLogger');
jest.mock('../appUpdate', () => {
    const actual = jest.requireActual('../appUpdate');
    return {
        ...actual,
        checkForUpdate: jest.fn(),
        downloadAndInstall: jest.fn(),
        getInstallState: jest.fn(() => Promise.resolve(null)),
        reportSetupBlocked: jest.fn(),
    };
});

import { DeviceEventEmitter, NativeModules } from 'react-native';
import {
    checkForUpdate,
    downloadAndInstall,
    getInstallState,
    reportSetupBlocked,
    UpdateError,
} from '../appUpdate';
import {
    bootPending,
    INSTALL_BLOCKED_KEY,
    INSTALL_BLOCKED_RETRY_MS,
    LAST_ATTEMPT_KEY,
    LAST_WINDOW_KEY,
    latestWindowStart,
    missedWindow,
    runAutoUpdate,
    subscribeUpdateWindow,
    UPDATE_WINDOW_EVENT,
    windowPending,
} from '../autoUpdate';

const at = (iso: string) => new Date(iso);
const RELEASE = {
    versionName: '2.0.1',
    versionCode: 2001999,
    sha256: 'a'.repeat(64),
    size: 1,
};

const AVAILABLE = {
    available: true,
    latest: RELEASE,
    downloadUrl: 'https://s3.test/x.apk?sig',
};

const flush = () => new Promise((r) => setImmediate(r));

beforeEach(async () => {
    jest.clearAllMocks();
    (getInstallState as jest.Mock).mockResolvedValue(null);
    await AsyncStorage.clear();
});

describe('latestWindowStart', () => {
    it('depois das 04:00 → 04:00 de hoje', () => {
        const start = latestWindowStart(at('2026-12-01T10:00:00'));
        expect(start.getDate()).toBe(1);
        expect(start.getHours()).toBe(4);
        expect(start.getMinutes()).toBe(0);
    });

    it('antes das 04:00 → 04:00 de ontem', () => {
        const start = latestWindowStart(at('2026-12-01T03:59:00'));
        expect(start.getDate()).toBe(30);
        expect(start.getHours()).toBe(4);
    });
});

describe('missedWindow', () => {
    const now = at('2026-12-01T10:00:00');

    it('sem marcador → perdida (primeiro boot instala)', () => {
        expect(missedWindow(null, now)).toBe(true);
    });

    it('marcador ilegível → perdida', () => {
        expect(missedWindow('lixo', now)).toBe(true);
    });

    it('rodou depois das 04:00 de hoje → cumprida', () => {
        expect(missedWindow(at('2026-12-01T04:00:05').toISOString(), now)).toBe(
            false
        );
    });

    it('última vez foi ontem → perdida (tablet desligado de madrugada)', () => {
        expect(missedWindow(at('2026-11-30T04:00:05').toISOString(), now)).toBe(
            true
        );
    });
});

describe('windowPending', () => {
    it('lê o marcador gravado', async () => {
        await AsyncStorage.setItem(
            LAST_WINDOW_KEY,
            at('2026-12-01T04:00:05').toISOString()
        );
        await expect(windowPending(at('2026-12-01T12:00:00'))).resolves.toBe(
            false
        );
        await expect(windowPending(at('2026-12-02T12:00:00'))).resolves.toBe(
            true
        );
    });
});

describe('bootPending', () => {
    it('nada tentado na janela → boot consulta', async () => {
        await expect(bootPending(at('2026-12-01T12:30:00'))).resolves.toBe(
            true
        );
    });

    it('madrugada tentou sem resposta → boot do meio-dia não instala', async () => {
        await AsyncStorage.setItem(
            LAST_ATTEMPT_KEY,
            at('2026-12-01T04:00:05').toISOString()
        );
        await expect(windowPending(at('2026-12-01T12:30:00'))).resolves.toBe(
            true
        );
        await expect(bootPending(at('2026-12-01T12:30:00'))).resolves.toBe(
            false
        );
        await expect(bootPending(at('2026-12-02T12:30:00'))).resolves.toBe(
            true
        );
    });

    it('janela respondida → boot não consulta', async () => {
        await AsyncStorage.setItem(
            LAST_WINDOW_KEY,
            at('2026-12-01T04:00:05').toISOString()
        );
        await expect(bootPending(at('2026-12-01T12:30:00'))).resolves.toBe(
            false
        );
    });
});

describe('runAutoUpdate', () => {
    const now = at('2026-12-01T04:00:00');

    it('sem versão nova → none, grava a janela, não instala', async () => {
        (checkForUpdate as jest.Mock).mockResolvedValue({
            available: false,
            latest: null,
            downloadUrl: null,
        });
        const onInstalling = jest.fn();
        await expect(runAutoUpdate('daily', onInstalling, now)).resolves.toBe(
            'none'
        );
        expect(downloadAndInstall).not.toHaveBeenCalled();
        expect(onInstalling).not.toHaveBeenCalled();
        expect(await AsyncStorage.getItem(LAST_WINDOW_KEY)).toBe(
            now.toISOString()
        );
    });

    it('versão nova → avisa a UI e instala em modo automático', async () => {
        const check = {
            available: true,
            latest: RELEASE,
            downloadUrl: 'https://s3.test/x.apk?sig',
        };
        (checkForUpdate as jest.Mock).mockResolvedValue(check);
        (downloadAndInstall as jest.Mock).mockResolvedValue('success');
        const onInstalling = jest.fn();
        await expect(runAutoUpdate('boot', onInstalling, now)).resolves.toBe(
            'installing'
        );
        expect(onInstalling).toHaveBeenCalledTimes(1);
        expect(downloadAndInstall).toHaveBeenCalledWith(check, { auto: true });
    });

    it('falha na consulta ou na instalação → failed, sem lançar', async () => {
        (checkForUpdate as jest.Mock).mockRejectedValue(
            new UpdateError('NO_TOKEN', 'sem login', 'check')
        );
        await expect(runAutoUpdate('boot', undefined, now)).resolves.toBe(
            'failed'
        );
        (checkForUpdate as jest.Mock).mockResolvedValue({
            available: true,
            latest: RELEASE,
            downloadUrl: 'https://s3.test/x.apk?sig',
        });
        (downloadAndInstall as jest.Mock).mockRejectedValue(
            new UpdateError('USER_ACTION_REQUIRED', 'confirmação', 'install')
        );
        await expect(runAutoUpdate('daily', undefined, now)).resolves.toBe(
            'failed'
        );
    });

    it('consulta sem resposta → janela fica aberta para a re-tentativa', async () => {
        (checkForUpdate as jest.Mock).mockRejectedValue(
            new UpdateError('NETWORK', 'sem rede', 'check')
        );
        await expect(runAutoUpdate('daily', undefined, now)).resolves.toBe(
            'failed'
        );
        expect(await AsyncStorage.getItem(LAST_WINDOW_KEY)).toBeNull();
        expect(await AsyncStorage.getItem(LAST_ATTEMPT_KEY)).toBe(
            now.toISOString()
        );
    });

    it('aparelho que não instala sozinho → não baixa, relata uma vez por versão', async () => {
        (checkForUpdate as jest.Mock).mockResolvedValue(AVAILABLE);
        (getInstallState as jest.Mock).mockResolvedValue({
            isDeviceOwner: false,
            canRequestPackageInstalls: true,
            versionCode: 2000999,
            sdkInt: 30,
            targetSdk: 34,
        });
        const onInstalling = jest.fn();
        await expect(runAutoUpdate('daily', onInstalling, now)).resolves.toBe(
            'blocked'
        );
        await expect(runAutoUpdate('daily', onInstalling, now)).resolves.toBe(
            'blocked'
        );
        expect(downloadAndInstall).not.toHaveBeenCalled();
        expect(onInstalling).not.toHaveBeenCalled();
        expect(reportSetupBlocked).toHaveBeenCalledTimes(1);
        expect(reportSetupBlocked).toHaveBeenCalledWith(
            'USER_ACTION_REQUIRED',
            expect.any(String),
            RELEASE.versionCode
        );
        expect(await AsyncStorage.getItem(LAST_WINDOW_KEY)).toBe(
            now.toISOString()
        );

        (checkForUpdate as jest.Mock).mockResolvedValue({
            ...AVAILABLE,
            latest: { ...RELEASE, versionCode: 2002999 },
        });
        await runAutoUpdate('daily', undefined, now);
        expect(reportSetupBlocked).toHaveBeenCalledTimes(2);
    });

    it('sem "instalar desta fonte" → UNKNOWN_SOURCES_REQUIRED', async () => {
        (checkForUpdate as jest.Mock).mockResolvedValue(AVAILABLE);
        (getInstallState as jest.Mock).mockResolvedValue({
            isDeviceOwner: false,
            canRequestPackageInstalls: false,
            versionCode: 2000999,
            sdkInt: 36,
            targetSdk: 34,
        });
        await expect(runAutoUpdate('boot', undefined, now)).resolves.toBe(
            'blocked'
        );
        expect(reportSetupBlocked).toHaveBeenCalledWith(
            'UNKNOWN_SOURCES_REQUIRED',
            expect.any(String),
            RELEASE.versionCode
        );
    });

    describe('recusa do aparelho no commit (Auto Blocker)', () => {
        const AUTO_BLOCKER = new UpdateError(
            'STATUS_FAILURE_ABORTED',
            'INSTALL_FAILED_ABORTED: Self update is blocked by unknown source package',
            'install'
        );
        const later = (ms: number) => new Date(now.getTime() + ms);

        beforeEach(() => {
            (checkForUpdate as jest.Mock).mockResolvedValue(AVAILABLE);
        });

        it('mesma versão → não baixa de novo nas madrugadas seguintes', async () => {
            (downloadAndInstall as jest.Mock).mockRejectedValueOnce(
                AUTO_BLOCKER
            );
            await expect(runAutoUpdate('daily', undefined, now)).resolves.toBe(
                'failed'
            );
            expect(await AsyncStorage.getItem(INSTALL_BLOCKED_KEY)).toBe(
                `${RELEASE.versionCode}:${now.toISOString()}`
            );

            const onInstalling = jest.fn();
            await expect(
                runAutoUpdate('daily', onInstalling, later(24 * 3600 * 1000))
            ).resolves.toBe('blocked');
            expect(downloadAndInstall).toHaveBeenCalledTimes(1);
            expect(onInstalling).not.toHaveBeenCalled();
        });

        it('passado o prazo → tenta de novo (bloqueio pode ter sido desligado)', async () => {
            (downloadAndInstall as jest.Mock)
                .mockRejectedValueOnce(AUTO_BLOCKER)
                .mockResolvedValueOnce('success');
            await runAutoUpdate('daily', undefined, now);
            await expect(
                runAutoUpdate(
                    'daily',
                    undefined,
                    later(INSTALL_BLOCKED_RETRY_MS)
                )
            ).resolves.toBe('installing');
            expect(downloadAndInstall).toHaveBeenCalledTimes(2);
        });

        it('versão nova publicada → baixa mesmo dentro do prazo', async () => {
            (downloadAndInstall as jest.Mock)
                .mockRejectedValueOnce(AUTO_BLOCKER)
                .mockResolvedValueOnce('success');
            await runAutoUpdate('daily', undefined, now);
            (checkForUpdate as jest.Mock).mockResolvedValue({
                ...AVAILABLE,
                latest: { ...RELEASE, versionCode: 2002999 },
            });
            await expect(
                runAutoUpdate('daily', undefined, later(3600 * 1000))
            ).resolves.toBe('installing');
        });

        it('outra falha de instalação → segue tentando toda madrugada', async () => {
            (downloadAndInstall as jest.Mock).mockRejectedValueOnce(
                new UpdateError('STATUS_FAILURE_ABORTED', 'aborted', 'install')
            );
            await runAutoUpdate('daily', undefined, now);
            expect(await AsyncStorage.getItem(INSTALL_BLOCKED_KEY)).toBeNull();
        });
    });

    it('chamada em paralelo não roda duas vezes', async () => {
        let release: (v: unknown) => void = () => undefined;
        (checkForUpdate as jest.Mock).mockReturnValue(
            new Promise((r) => {
                release = r;
            })
        );
        const first = runAutoUpdate('boot', undefined, now);
        await expect(runAutoUpdate('daily', undefined, now)).resolves.toBe(
            'skipped'
        );
        release({ available: false, latest: null, downloadUrl: null });
        await expect(first).resolves.toBe('none');
    });
});

describe('subscribeUpdateWindow', () => {
    const release = jest.fn();

    beforeEach(() => {
        NativeModules.AppUpdateModule = {
            releaseUpdateWindowWakeLock: release,
        };
    });

    it('janela pendente → roda e solta o wake lock', async () => {
        const run = jest.fn(() => Promise.resolve('none'));
        const sub = subscribeUpdateWindow(run);
        DeviceEventEmitter.emit(UPDATE_WINDOW_EVENT);
        await flush();
        expect(run).toHaveBeenCalledTimes(1);
        expect(release).toHaveBeenCalledTimes(1);
        sub.remove();
    });

    it('tentada sem resposta → o disparo seguinte re-tenta', async () => {
        await AsyncStorage.setItem(LAST_ATTEMPT_KEY, new Date().toISOString());
        const run = jest.fn(() => Promise.resolve('failed'));
        const sub = subscribeUpdateWindow(run);
        DeviceEventEmitter.emit(UPDATE_WINDOW_EVENT);
        await flush();
        expect(run).toHaveBeenCalledTimes(1);
        sub.remove();
    });

    it('janela já respondida → não roda, solta o wake lock', async () => {
        await AsyncStorage.setItem(LAST_WINDOW_KEY, new Date().toISOString());
        const run = jest.fn(() => Promise.resolve('none'));
        const sub = subscribeUpdateWindow(run);
        DeviceEventEmitter.emit(UPDATE_WINDOW_EVENT);
        await flush();
        expect(run).not.toHaveBeenCalled();
        expect(release).toHaveBeenCalledTimes(1);
        sub.remove();
    });
});
