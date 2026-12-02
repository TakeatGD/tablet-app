// ABOUTME: Atualização do APK — consulta a versão publicada no backend
// (GET /restaurants/tablet/android/update), baixa/confere/instala pelo
// AppUpdateModule nativo e relata desfecho no log remoto. Quem dispara é o
// autoUpdate (boot e 04:00, sem ninguém confirmar) ou o botão da tela oculta.
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { DeviceEventEmitter, NativeModules } from 'react-native';
import { getKioskState } from '../device/kioskSuspension';
import { getWatchdogSuspension } from '../device/watchdogSuspension';
import { getBackendUrl } from '../utils/backend';
import { errMessage, errProp } from '../utils/errors';
import { logError, logInfo, logWarn } from '../utils/fileLogger';
import { maskRemoteText, sendRemoteAlert } from '../utils/remoteLog';

const TAG = 'update';
const CHECK_TIMEOUT_MS = 15000;
export const PENDING_UPDATE_KEY = 'tablet.appUpdate.pending';
export const PROGRESS_EVENT = 'AppUpdateProgress';
export const STATUS_EVENT = 'AppUpdateStatus';

export interface Release {
    versionName: string;
    versionCode: number;
    sha256: string;
    size: number;
    notes?: string | null;
    publishedAt?: string | null;
}

export interface UpdateCheck {
    available: boolean;
    latest: Release | null;
    downloadUrl: string | null;
}

export interface DownloadProgress {
    received: number;
    /** ≤ 0 quando o servidor não mandou Content-Length. */
    total: number;
}

export type UpdateStage = 'check' | 'download' | 'verify' | 'install';

export type InstallOutcome = 'pending_user_action' | 'success';

export interface InstallState {
    isDeviceOwner: boolean;
    canRequestPackageInstalls: boolean;
    versionCode: number;
    sdkInt: number;
    targetSdk?: number;
}

interface AppUpdateNative {
    VERSION_CODE?: number;
    getInstallState?: () => Promise<InstallState>;
    getAuthToken?: () => Promise<string | null>;
    cleanupDownloads?: () => Promise<number>;
    download?: (
        url: string,
        sha256: string,
        expectedVersionCode: number
    ) => Promise<{ path: string; size: number }>;
    install?: (path: string) => Promise<{ status: InstallOutcome }>;
    installAuto?: (path: string) => Promise<{ status: InstallOutcome }>;
    openInstallSourceSettings?: () => Promise<boolean>;
}

interface StatusEvent {
    status: 'pending_user_action' | 'success' | 'failure';
    code: string | null;
    message: string | null;
}

const native = (): AppUpdateNative =>
    (NativeModules.AppUpdateModule ?? {}) as AppUpdateNative;

/** Recusas da conferência do APK (UpdateVerifier.java) — etapa `verify`. */
const VERIFY_CODES = new Set([
    'SHA256_MISMATCH',
    'INVALID_APK',
    'PACKAGE_MISMATCH',
    'VERSION_MISMATCH',
    'NOT_NEWER',
    'SIGNATURE_MISMATCH',
]);

/** Erro com código estável — o `code` vai pro log remoto. */
export class UpdateError extends Error {
    constructor(
        readonly code: string,
        message: string,
        readonly stage: UpdateStage
    ) {
        super(message);
        this.name = 'UpdateError';
    }
}

export const getInstalledVersionCode = (): number | null => {
    const code = native().VERSION_CODE;
    return typeof code === 'number' && code > 0 ? code : null;
};

/** URL pré-assinada carrega assinatura na query: nunca sai em log. */
const stripUrls = (text: string): string =>
    text.replace(/https?:\/\/[^\s?]+\?\S*/g, (url) => `${url.split('?')[0]}?…`);

const reportFailure = (
    stage: UpdateStage,
    code: string,
    error: string,
    targetVersionCode: number | null
): void => {
    try {
        const safe = stripUrls(error);
        logError(TAG, `${stage} falhou [${code}]: ${safe}`);
        const masked = maskRemoteText(safe);
        sendRemoteAlert(
            'app_update_failed',
            maskRemoteText(`atualizacao ${stage} falhou [${code}]: ${safe}`),
            {
                etapa: stage,
                versionCode: getInstalledVersionCode(),
                targetVersionCode,
                code,
                error: masked,
            }
        );
    } catch {
        // observabilidade nunca derruba o fluxo
    }
};

const fail = (
    stage: UpdateStage,
    code: string,
    message: string,
    target: number | null
): UpdateError => {
    reportFailure(stage, code, message, target);
    return new UpdateError(code, stripUrls(message), stage);
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null;

const parseRelease = (v: unknown): Release | null => {
    if (!isRecord(v)) {
        return null;
    }
    const { versionName, versionCode, sha256, size, notes, publishedAt } = v;
    if (
        typeof versionName !== 'string' ||
        typeof versionCode !== 'number' ||
        typeof sha256 !== 'string' ||
        typeof size !== 'number'
    ) {
        return null;
    }
    return {
        versionName,
        versionCode,
        sha256,
        size,
        notes: typeof notes === 'string' ? notes : null,
        publishedAt: typeof publishedAt === 'string' ? publishedAt : null,
    };
};

const parseCheck = (body: unknown): UpdateCheck | null => {
    if (!isRecord(body) || typeof body.available !== 'boolean') {
        return null;
    }
    const latest = body.latest == null ? null : parseRelease(body.latest);
    if (body.latest != null && latest === null) {
        return null;
    }
    const downloadUrl =
        typeof body.downloadUrl === 'string' ? body.downloadUrl : null;
    if (body.available && (latest === null || downloadUrl === null)) {
        return null;
    }
    return { available: body.available, latest, downloadUrl };
};

const httpDetail = (e: unknown): { code: string; message: string } => {
    const status = (e as { response?: { status?: unknown } } | null)?.response
        ?.status;
    if (typeof status === 'number') {
        return {
            code: `HTTP_${status}`,
            message: `backend respondeu ${status}`,
        };
    }
    return { code: errProp(e, 'code') ?? 'NETWORK', message: errMessage(e) };
};

/** GET /restaurants/tablet/android/update com o Bearer do restaurante. */
export const checkForUpdate = async (): Promise<UpdateCheck> => {
    const versionCode = getInstalledVersionCode();
    if (versionCode === null) {
        throw fail(
            'check',
            'NO_NATIVE',
            'APK sem o módulo de atualização',
            null
        );
    }
    let token: string | null = null;
    try {
        token = (await native().getAuthToken?.()) ?? null;
    } catch {
        token = null;
    }
    if (!token) {
        throw fail(
            'check',
            'NO_TOKEN',
            'tablet ainda sem credencial do backend: faça o login do tablet ' +
                'e tente de novo',
            null
        );
    }
    const url =
        `${getBackendUrl()}/restaurants/tablet/android/update` +
        `?versionCode=${versionCode}`;
    let body: unknown;
    try {
        const res = await axios.get(url, {
            headers: { Authorization: `Bearer ${token}` },
            timeout: CHECK_TIMEOUT_MS,
        });
        body = res.data;
    } catch (e: unknown) {
        const { code, message } = httpDetail(e);
        throw fail('check', code, `consulta falhou: ${message}`, null);
    }
    const check = parseCheck(body);
    if (!check) {
        throw fail('check', 'BAD_RESPONSE', 'resposta fora do contrato', null);
    }
    logInfo(
        TAG,
        check.available && check.latest
            ? `disponível ${check.latest.versionName} (${check.latest.versionCode}) ` +
                  `sobre ${versionCode}`
            : `atualizado (instalado ${versionCode})`
    );
    return check;
};

/**
 * targetSdk mínimo do APK para o Android instalar sem confirmação num
 * self-update (PackageInstallerSession.computeUserActionRequirement). null =
 * o Android deste aparelho não tem o recurso (anterior ao 12).
 */
export const minTargetSdkForSilentUpdate = (sdkInt: number): number | null => {
    if (sdkInt < 31) {
        return null;
    }
    if (sdkInt <= 32) {
        return 29;
    }
    if (sdkInt === 33) {
        return 30;
    }
    if (sdkInt === 34) {
        return 31;
    }
    if (sdkInt === 35) {
        return 33;
    }
    if (sdkInt === 36) {
        return 34;
    }
    return 35;
};

export interface SilentUpdateStatus {
    silent: boolean;
    reason: string;
    /** Falta "instalar apps desta fonte" para o app. */
    needsInstallPermission: boolean;
}

/** O aparelho atualiza o app sozinho, sem ninguém confirmar? */
export const describeSilentUpdate = (
    state: InstallState
): SilentUpdateStatus => {
    if (state.isDeviceOwner) {
        return {
            silent: true,
            reason: 'sim (Device Owner)',
            needsInstallPermission: false,
        };
    }
    const minTarget = minTargetSdkForSilentUpdate(state.sdkInt);
    if (minTarget === null) {
        return {
            silent: false,
            reason: 'não: Android 11 ou anterior sem Device Owner pede confirmação',
            needsInstallPermission: !state.canRequestPackageInstalls,
        };
    }
    if (!state.canRequestPackageInstalls) {
        return {
            silent: false,
            reason: 'não: falta "instalar apps desta fonte" (ou Auto Blocker ligado)',
            needsInstallPermission: true,
        };
    }
    if (typeof state.targetSdk === 'number' && state.targetSdk < minTarget) {
        return {
            silent: false,
            reason:
                `não: app em targetSdk ${state.targetSdk}, este Android ` +
                `exige ${minTarget}`,
            needsInstallPermission: false,
        };
    }
    return {
        silent: true,
        reason: 'sim (sem confirmação)',
        needsInstallPermission: false,
    };
};

/** Abre a tela do Android de "instalar apps desta fonte" para o app. */
export const openInstallSourceSettings = async (): Promise<void> => {
    await native().openInstallSourceSettings?.();
};

/** Recusa que o Android daria a um update automático neste aparelho — não
 *  é defeito, é preparo (permissão, Android antigo sem Device Owner). null =
 *  instala sem confirmação. */
export const silentUpdateBlockCode = (state: InstallState): string | null => {
    if (describeSilentUpdate(state).silent) {
        return null;
    }
    if (
        minTargetSdkForSilentUpdate(state.sdkInt) !== null &&
        !state.canRequestPackageInstalls
    ) {
        return 'UNKNOWN_SOURCES_REQUIRED';
    }
    return 'USER_ACTION_REQUIRED';
};

/** Aparelho que não atualiza sozinho: relata como `app_update_failed` sem
 *  ter baixado nada. */
export const reportSetupBlocked = (
    code: string,
    reason: string,
    targetVersionCode: number
): void => reportFailure('install', code, reason, targetVersionCode);

/** Motivo para NÃO instalar agora pelo botão — null = liberado. */
export const getUpdateBlockReason = async (): Promise<string | null> => {
    const [kiosk, watchdog] = await Promise.all([
        getKioskState(),
        getWatchdogSuspension(),
    ]);
    const state = await getInstallState();
    const silent = state !== null && describeSilentUpdate(state).silent;
    if (!kiosk.isDeviceOwner && !silent && !watchdog.suspended) {
        return (
            'Watchdog ativo: sem Device Owner a confirmação do Android ' +
            'ficaria atrás do app. Desligue o watchdog (seção Kiosk) e ' +
            'tente de novo.'
        );
    }
    return null;
};

export const getInstallState = async (): Promise<InstallState | null> => {
    try {
        return (await native().getInstallState?.()) ?? null;
    } catch {
        return null;
    }
};

interface PendingUpdate {
    fromVersionCode: number | null;
    toVersionCode: number;
    at: string;
}

const savePending = async (pending: PendingUpdate): Promise<void> => {
    try {
        await AsyncStorage.setItem(PENDING_UPDATE_KEY, JSON.stringify(pending));
    } catch (e: unknown) {
        logWarn(TAG, `não gravou o alvo da troca: ${errMessage(e)}`);
    }
};

const clearPending = async (): Promise<void> => {
    try {
        await AsyncStorage.removeItem(PENDING_UPDATE_KEY);
    } catch {
        // o próximo boot limpa
    }
};

export interface InstallCallbacks {
    onProgress?: (progress: DownloadProgress) => void;
    /** Recusa que chega DEPOIS da confirmação do Android (operador cancelou,
     *  conflito…) — o install já tinha resolvido com pending_user_action. */
    onLateFailure?: (error: UpdateError) => void;
    /** Boot/04:00: nunca abre tela do Android e não passa pelo bloqueio do
     *  watchdog (sem confirmação não há nada para ele cobrir). */
    auto?: boolean;
}

let lateStatusSub: { remove: () => void } | null = null;

const watchLateStatus = (
    target: number,
    onLateFailure?: (error: UpdateError) => void
): void => {
    lateStatusSub?.remove();
    lateStatusSub = DeviceEventEmitter.addListener(
        STATUS_EVENT,
        (event: StatusEvent) => {
            if (event.status !== 'failure') {
                return;
            }
            lateStatusSub?.remove();
            lateStatusSub = null;
            void clearPending();
            const code = event.code ?? 'STATUS_FAILURE';
            onLateFailure?.(
                fail('install', code, event.message ?? code, target)
            );
        }
    );
};

/**
 * Baixa, confere e instala `check.latest`. Resolve `pending_user_action`
 * quando o Android abriu a confirmação (sem Device Owner); com DO a troca é
 * silenciosa e o processo costuma morrer antes de resolver.
 */
export const downloadAndInstall = async (
    check: UpdateCheck,
    callbacks: InstallCallbacks = {}
): Promise<InstallOutcome> => {
    const latest = check.latest;
    if (!check.available || !latest || !check.downloadUrl) {
        throw new UpdateError(
            'NOTHING_TO_INSTALL',
            'nada a instalar',
            'download'
        );
    }
    const target = latest.versionCode;
    const blocked = callbacks.auto ? null : await getUpdateBlockReason();
    if (blocked) {
        throw new UpdateError('BLOCKED', blocked, 'download');
    }
    const api = native();
    const installFn = callbacks.auto ? api.installAuto : api.install;
    if (!api.download || !installFn) {
        throw fail(
            'download',
            'NO_NATIVE',
            'APK sem o módulo de atualização',
            target
        );
    }

    logInfo(
        TAG,
        `baixando ${latest.versionName} (${target}), ${latest.size} bytes`
    );
    const progressSub = DeviceEventEmitter.addListener(
        PROGRESS_EVENT,
        (p: DownloadProgress) => callbacks.onProgress?.(p)
    );
    let path: string;
    try {
        ({ path } = await api.download(
            check.downloadUrl,
            latest.sha256,
            target
        ));
    } catch (e: unknown) {
        const code = errProp(e, 'code') ?? 'DOWNLOAD_FAILED';
        throw fail(
            VERIFY_CODES.has(code) ? 'verify' : 'download',
            code,
            errMessage(e),
            target
        );
    } finally {
        progressSub.remove();
    }
    logInfo(TAG, `APK ${target} conferido, instalando`);

    await savePending({
        fromVersionCode: getInstalledVersionCode(),
        toVersionCode: target,
        at: new Date().toISOString(),
    });
    let outcome: InstallOutcome;
    try {
        outcome = (await installFn(path)).status;
    } catch (e: unknown) {
        await clearPending();
        throw fail(
            'install',
            errProp(e, 'code') ?? 'INSTALL_FAILED',
            errMessage(e),
            target
        );
    }
    if (outcome === 'pending_user_action') {
        logInfo(TAG, 'aguardando a confirmação do Android');
        watchLateStatus(target, callbacks.onLateFailure);
    }
    return outcome;
};

/**
 * Boot: se havia troca pedida e o app subiu na versão alvo, relata
 * `app_update_installed`. Em qualquer caso limpa o alvo e os APKs baixados.
 * Nunca lança.
 */
export const reportPendingUpdateOutcome = async (): Promise<void> => {
    try {
        const raw = await AsyncStorage.getItem(PENDING_UPDATE_KEY);
        if (raw) {
            await clearPending();
            const pending = JSON.parse(raw) as Partial<PendingUpdate>;
            const installed = getInstalledVersionCode();
            if (
                typeof pending.toVersionCode === 'number' &&
                installed === pending.toVersionCode
            ) {
                logInfo(
                    TAG,
                    `atualizado ${pending.fromVersionCode ?? '?'} → ${installed}`
                );
                sendRemoteAlert(
                    'app_update_installed',
                    `atualizado ${pending.fromVersionCode ?? '?'} -> ${installed}`,
                    {
                        fromVersionCode: pending.fromVersionCode ?? null,
                        toVersionCode: pending.toVersionCode,
                    }
                );
            } else {
                logWarn(
                    TAG,
                    `boot sem a troca: instalado ${installed ?? '?'}, ` +
                        `alvo ${pending.toVersionCode ?? '?'}`
                );
            }
        }
    } catch (e: unknown) {
        logWarn(TAG, `desfecho da troca não lido: ${errMessage(e)}`);
    }
    try {
        await native().cleanupDownloads?.();
    } catch {
        // sobra de APK não é falha
    }
};
