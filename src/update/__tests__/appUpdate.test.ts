// ABOUTME: Serviço de atualização do APK — consulta ao backend (Bearer,
// contrato da resposta), gate do watchdog sem DO, modo automático, etapas do log
// remoto (check/download/verify/install), alvo guardado antes de instalar e
// o app_update_installed do boot seguinte.
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { DeviceEventEmitter, NativeModules } from 'react-native';

jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('../../utils/fileLogger');
jest.mock('../../utils/remoteLog', () => ({
    ...jest.requireActual('../../utils/remoteLog'),
    sendRemoteAlert: jest.fn(),
}));
jest.mock('../../utils/backend', () => ({
    getBackendUrl: jest.fn(() => 'https://api.test'),
}));
jest.mock('../../device/kioskSuspension', () => ({
    getKioskState: jest.fn(() =>
        Promise.resolve({
            isDeviceOwner: true,
            inLockTask: true,
            suspended: false,
        })
    ),
}));
jest.mock('../../device/watchdogSuspension', () => ({
    getWatchdogSuspension: jest.fn(() => Promise.resolve({ suspended: true })),
}));

import { getKioskState } from '../../device/kioskSuspension';
import { getWatchdogSuspension } from '../../device/watchdogSuspension';
import { sendRemoteAlert } from '../../utils/remoteLog';
import {
    checkForUpdate,
    describeSilentUpdate,
    minTargetSdkForSilentUpdate,
    downloadAndInstall,
    getUpdateBlockReason,
    PENDING_UPDATE_KEY,
    PROGRESS_EVENT,
    reportPendingUpdateOutcome,
    STATUS_EVENT,
    UpdateCheck,
} from '../appUpdate';

const getMock = axios.get as jest.Mock;
const alertMock = sendRemoteAlert as jest.Mock;

const SHA = 'a'.repeat(64);
const RELEASE = {
    versionName: '0.1.0-rc16',
    versionCode: 16999,
    sha256: SHA,
    size: 30 * 1024 * 1024,
    notes: 'corrige impressão',
    publishedAt: '2026-10-08T12:00:00.000Z',
};
const AVAILABLE: UpdateCheck = {
    available: true,
    latest: RELEASE,
    downloadUrl:
        'https://s3.test/tablet-app/apk/x.apk?X-Amz-Signature=deadbeef',
};

const nativeMock = () => ({
    VERSION_CODE: 15999,
    getAuthToken: jest.fn(() => Promise.resolve('tok-123')),
    getInstallState: jest.fn(),
    cleanupDownloads: jest.fn(() => Promise.resolve(1)),
    download: jest.fn(() =>
        Promise.resolve({ path: '/data/files/updates/16999.apk', size: 1 })
    ),
    install: jest.fn(() => Promise.resolve({ status: 'pending_user_action' })),
    installAuto: jest.fn(() => Promise.resolve({ status: 'success' })),
});

let native: ReturnType<typeof nativeMock>;

const nativeError = (code: string, message: string) =>
    Object.assign(new Error(message), { code });

beforeEach(async () => {
    jest.clearAllMocks();
    native = nativeMock();
    NativeModules.AppUpdateModule = native;
    await AsyncStorage.clear();
});

afterEach(() => {
    delete NativeModules.AppUpdateModule;
    DeviceEventEmitter.removeAllListeners(STATUS_EVENT);
});

describe('checkForUpdate', () => {
    it('consulta com o versionCode instalado e o Bearer persistido', async () => {
        getMock.mockResolvedValue({
            data: { ...AVAILABLE, latest: RELEASE },
        });
        const check = await checkForUpdate();
        expect(getMock).toHaveBeenCalledWith(
            'https://api.test/restaurants/tablet/android/update?versionCode=15999',
            expect.objectContaining({
                headers: { Authorization: 'Bearer tok-123' },
            })
        );
        expect(check.available).toBe(true);
        expect(check.latest?.versionCode).toBe(16999);
    });

    it('atualizado: available=false sem latest nem URL', async () => {
        getMock.mockResolvedValue({
            data: { available: false, latest: null, downloadUrl: null },
        });
        await expect(checkForUpdate()).resolves.toEqual({
            available: false,
            latest: null,
            downloadUrl: null,
        });
        expect(alertMock).not.toHaveBeenCalled();
    });

    it('sem Bearer não consulta e relata etapa check', async () => {
        native.getAuthToken.mockResolvedValue(null as never);
        await expect(checkForUpdate()).rejects.toMatchObject({
            code: 'NO_TOKEN',
        });
        expect(getMock).not.toHaveBeenCalled();
        expect(alertMock).toHaveBeenCalledWith(
            'app_update_failed',
            expect.any(String),
            expect.objectContaining({ etapa: 'check', code: 'NO_TOKEN' })
        );
    });

    it('HTTP de erro vira HTTP_<status> no log remoto', async () => {
        getMock.mockRejectedValue({ response: { status: 404 } });
        await expect(checkForUpdate()).rejects.toMatchObject({
            code: 'HTTP_404',
        });
        expect(alertMock).toHaveBeenCalledWith(
            'app_update_failed',
            expect.any(String),
            expect.objectContaining({
                etapa: 'check',
                code: 'HTTP_404',
                versionCode: 15999,
                targetVersionCode: null,
            })
        );
    });

    it('resposta fora do contrato é recusada', async () => {
        getMock.mockResolvedValue({
            data: { available: true, latest: RELEASE, downloadUrl: null },
        });
        await expect(checkForUpdate()).rejects.toMatchObject({
            code: 'BAD_RESPONSE',
        });
    });
});

describe('getUpdateBlockReason', () => {
    it('sem Device Owner e com watchdog ativo bloqueia', async () => {
        (getKioskState as jest.Mock).mockResolvedValueOnce({
            isDeviceOwner: false,
            inLockTask: false,
            suspended: false,
        });
        (getWatchdogSuspension as jest.Mock).mockResolvedValueOnce({
            suspended: false,
        });
        await expect(getUpdateBlockReason()).resolves.toMatch(/Watchdog/);
    });

    it('livre → null', async () => {
        await expect(getUpdateBlockReason()).resolves.toBeNull();
    });
});

describe('downloadAndInstall', () => {
    it('baixa, guarda o alvo e instala; progresso chega ao callback', async () => {
        native.download.mockImplementation(async () => {
            DeviceEventEmitter.emit(PROGRESS_EVENT, {
                received: 10,
                total: 100,
            });
            return { path: '/data/files/updates/16999.apk', size: 100 };
        });
        const onProgress = jest.fn();
        await expect(
            downloadAndInstall(AVAILABLE, { onProgress })
        ).resolves.toBe('pending_user_action');
        expect(native.download).toHaveBeenCalledWith(
            AVAILABLE.downloadUrl,
            SHA,
            16999
        );
        expect(onProgress).toHaveBeenCalledWith({ received: 10, total: 100 });
        expect(native.install).toHaveBeenCalledWith(
            '/data/files/updates/16999.apk'
        );
        const pending = JSON.parse(
            (await AsyncStorage.getItem(PENDING_UPDATE_KEY)) ?? '{}'
        );
        expect(pending).toMatchObject({
            fromVersionCode: 15999,
            toVersionCode: 16999,
        });
    });

    it('bloqueado não baixa nem relata falha', async () => {
        (getKioskState as jest.Mock).mockResolvedValueOnce({
            isDeviceOwner: false,
            inLockTask: false,
            suspended: false,
        });
        (getWatchdogSuspension as jest.Mock).mockResolvedValueOnce({
            suspended: false,
        });
        await expect(downloadAndInstall(AVAILABLE)).rejects.toMatchObject({
            code: 'BLOCKED',
        });
        expect(native.download).not.toHaveBeenCalled();
        expect(alertMock).not.toHaveBeenCalled();
    });

    it('auto: instala pelo installAuto sem passar pelo bloqueio do watchdog', async () => {
        (getKioskState as jest.Mock).mockResolvedValue({
            isDeviceOwner: false,
            inLockTask: false,
            suspended: false,
        });
        (getWatchdogSuspension as jest.Mock).mockResolvedValue({
            suspended: false,
        });
        await expect(
            downloadAndInstall(AVAILABLE, { auto: true })
        ).resolves.toBe('success');
        expect(native.installAuto).toHaveBeenCalledWith(
            '/data/files/updates/16999.apk'
        );
        expect(native.install).not.toHaveBeenCalled();
        (getKioskState as jest.Mock).mockResolvedValue({
            isDeviceOwner: true,
            inLockTask: true,
            suspended: false,
        });
        (getWatchdogSuspension as jest.Mock).mockResolvedValue({
            suspended: true,
        });
    });

    it('auto: Android pedindo confirmação vira USER_ACTION_REQUIRED no log', async () => {
        native.installAuto.mockRejectedValue(
            nativeError('USER_ACTION_REQUIRED', 'Android pediu confirmação')
        );
        await expect(
            downloadAndInstall(AVAILABLE, { auto: true })
        ).rejects.toMatchObject({
            code: 'USER_ACTION_REQUIRED',
            stage: 'install',
        });
        expect(alertMock).toHaveBeenCalledWith(
            'app_update_failed',
            expect.any(String),
            expect.objectContaining({ code: 'USER_ACTION_REQUIRED' })
        );
        expect(await AsyncStorage.getItem(PENDING_UPDATE_KEY)).toBeNull();
    });

    it('recusa da conferência é etapa verify, sem URL assinada no log', async () => {
        native.download.mockRejectedValue(
            nativeError('SIGNATURE_MISMATCH', 'APK assinado com outro cert')
        );
        await expect(downloadAndInstall(AVAILABLE)).rejects.toMatchObject({
            code: 'SIGNATURE_MISMATCH',
            stage: 'verify',
        });
        expect(native.install).not.toHaveBeenCalled();
        expect(alertMock).toHaveBeenCalledWith(
            'app_update_failed',
            expect.any(String),
            expect.objectContaining({
                etapa: 'verify',
                code: 'SIGNATURE_MISMATCH',
                versionCode: 15999,
                targetVersionCode: 16999,
            })
        );
    });

    it('falha de rede é etapa download; erro mascarado e cortado', async () => {
        native.download.mockRejectedValue(
            nativeError(
                'DOWNLOAD_FAILED',
                `falhou em ${AVAILABLE.downloadUrl} nsu 123456789 ` +
                    'x'.repeat(400)
            )
        );
        await expect(downloadAndInstall(AVAILABLE)).rejects.toMatchObject({
            stage: 'download',
        });
        const bundle = alertMock.mock.calls[0][2] as { error: string };
        expect(bundle.error).not.toContain('deadbeef');
        expect(bundle.error).not.toContain('123456789');
        expect(bundle.error.length).toBeLessThanOrEqual(200);
    });

    it('falha do install limpa o alvo e relata etapa install', async () => {
        native.install.mockRejectedValue(
            nativeError('UNKNOWN_SOURCES_REQUIRED', 'permita a fonte')
        );
        await expect(downloadAndInstall(AVAILABLE)).rejects.toMatchObject({
            code: 'UNKNOWN_SOURCES_REQUIRED',
            stage: 'install',
        });
        expect(await AsyncStorage.getItem(PENDING_UPDATE_KEY)).toBeNull();
        expect(alertMock).toHaveBeenCalledWith(
            'app_update_failed',
            expect.any(String),
            expect.objectContaining({ etapa: 'install' })
        );
    });

    it('operador cancela na confirmação → onLateFailure + log remoto', async () => {
        const onLateFailure = jest.fn();
        await downloadAndInstall(AVAILABLE, { onLateFailure });
        DeviceEventEmitter.emit(STATUS_EVENT, {
            status: 'failure',
            code: 'STATUS_FAILURE_ABORTED',
            message: 'User rejected permissions',
        });
        await Promise.resolve();
        expect(onLateFailure).toHaveBeenCalledWith(
            expect.objectContaining({ code: 'STATUS_FAILURE_ABORTED' })
        );
        expect(alertMock).toHaveBeenCalledWith(
            'app_update_failed',
            expect.any(String),
            expect.objectContaining({
                etapa: 'install',
                code: 'STATUS_FAILURE_ABORTED',
            })
        );
    });
});

describe('reportPendingUpdateOutcome', () => {
    it('subiu na versão alvo → app_update_installed e limpa', async () => {
        await AsyncStorage.setItem(
            PENDING_UPDATE_KEY,
            JSON.stringify({ fromVersionCode: 14999, toVersionCode: 15999 })
        );
        await reportPendingUpdateOutcome();
        expect(alertMock).toHaveBeenCalledWith(
            'app_update_installed',
            expect.any(String),
            { fromVersionCode: 14999, toVersionCode: 15999 }
        );
        expect(await AsyncStorage.getItem(PENDING_UPDATE_KEY)).toBeNull();
        expect(native.cleanupDownloads).toHaveBeenCalled();
    });

    it('versão diferente do alvo → não relata instalado, mas limpa', async () => {
        await AsyncStorage.setItem(
            PENDING_UPDATE_KEY,
            JSON.stringify({ fromVersionCode: 15999, toVersionCode: 16999 })
        );
        await reportPendingUpdateOutcome();
        expect(alertMock).not.toHaveBeenCalled();
        expect(await AsyncStorage.getItem(PENDING_UPDATE_KEY)).toBeNull();
    });

    it('sem alvo guardado só limpa os APKs', async () => {
        await reportPendingUpdateOutcome();
        expect(alertMock).not.toHaveBeenCalled();
        expect(native.cleanupDownloads).toHaveBeenCalled();
    });

    it('nunca lança (alvo corrompido, nativo quebrado)', async () => {
        await AsyncStorage.setItem(PENDING_UPDATE_KEY, '{oops');
        native.cleanupDownloads.mockRejectedValue(new Error('x'));
        await expect(reportPendingUpdateOutcome()).resolves.toBeUndefined();
    });
});

describe('atualização sem confirmação', () => {
    it.each([
        [30, null],
        [31, 29],
        [33, 30],
        [34, 31],
        [35, 33],
        [36, 34],
        [37, 35],
    ])('Android API %i exige targetSdk %p', (sdkInt, expected) => {
        expect(minTargetSdkForSilentUpdate(sdkInt)).toBe(expected);
    });

    const base = {
        isDeviceOwner: false,
        canRequestPackageInstalls: true,
        versionCode: 2000999,
        sdkInt: 36,
        targetSdk: 34,
    };

    it('Device Owner → sempre silencioso', () => {
        expect(
            describeSilentUpdate({ ...base, isDeviceOwner: true, sdkInt: 30 })
        ).toMatchObject({ silent: true });
    });

    it('Android 16 + permissão + targetSdk 34 → silencioso', () => {
        expect(describeSilentUpdate(base)).toMatchObject({
            silent: true,
            needsInstallPermission: false,
        });
    });

    it('Android 16 com targetSdk 33 → pede confirmação', () => {
        expect(describeSilentUpdate({ ...base, targetSdk: 33 })).toMatchObject({
            silent: false,
        });
    });

    it('sem "instalar desta fonte" → pede a permissão', () => {
        expect(
            describeSilentUpdate({ ...base, canRequestPackageInstalls: false })
        ).toMatchObject({ silent: false, needsInstallPermission: true });
    });

    it('Android 11 sem DO → nunca silencioso', () => {
        expect(describeSilentUpdate({ ...base, sdkInt: 30 })).toMatchObject({
            silent: false,
        });
    });

    it('com o update silencioso, o watchdog ligado não bloqueia o botão', async () => {
        (getKioskState as jest.Mock).mockResolvedValueOnce({
            isDeviceOwner: false,
            inLockTask: false,
            suspended: false,
        });
        (getWatchdogSuspension as jest.Mock).mockResolvedValueOnce({
            suspended: false,
        });
        native.getInstallState.mockResolvedValueOnce(base);
        await expect(getUpdateBlockReason()).resolves.toBeNull();
    });
});
