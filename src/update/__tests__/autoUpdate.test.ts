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
    };
});

import { checkForUpdate, downloadAndInstall, UpdateError } from '../appUpdate';
import {
    LAST_WINDOW_KEY,
    latestWindowStart,
    missedWindow,
    runAutoUpdate,
    shouldRunOnBoot,
} from '../autoUpdate';

const at = (iso: string) => new Date(iso);
const RELEASE = {
    versionName: '2.0.1',
    versionCode: 2001999,
    sha256: 'a'.repeat(64),
    size: 1,
};

beforeEach(async () => {
    jest.clearAllMocks();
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

describe('shouldRunOnBoot', () => {
    it('lê o marcador gravado', async () => {
        await AsyncStorage.setItem(
            LAST_WINDOW_KEY,
            at('2026-12-01T04:00:05').toISOString()
        );
        await expect(shouldRunOnBoot(at('2026-12-01T12:00:00'))).resolves.toBe(
            false
        );
        await expect(shouldRunOnBoot(at('2026-12-02T12:00:00'))).resolves.toBe(
            true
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
