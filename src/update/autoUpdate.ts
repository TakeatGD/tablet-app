// ABOUTME: Update automático, sem ninguém no laço — consulta e instala na
// janela diária das 04:00 (alarme do sistema, que dispara com a tela
// apagada, e re-tenta até ter resposta do backend) e, no boot, só se a
// última janela nem chegou a ser tentada (tablet desligado de madrugada).
// Um restart do watchdog no meio do dia não vira instalação com cliente na
// mesa, nem quando a consulta da madrugada ficou sem resposta.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DeviceEventEmitter, NativeModules } from 'react-native';
import { errMessage } from '../utils/errors';
import { logInfo, logWarn } from '../utils/fileLogger';
import {
    checkForUpdate,
    describeSilentUpdate,
    downloadAndInstall,
    getInstallState,
    reportSetupBlocked,
    silentUpdateBlockCode,
    UpdateError,
} from './appUpdate';

const TAG = 'update';
export const LAST_WINDOW_KEY = 'tablet.appUpdate.lastWindow';
export const LAST_ATTEMPT_KEY = 'tablet.appUpdate.lastAttempt';
export const SETUP_REPORTED_KEY = 'tablet.appUpdate.setupReported';
export const INSTALL_BLOCKED_KEY = 'tablet.appUpdate.installBlocked';
/** Auto Blocker da Samsung: o Android diz que o app pode instalar, e a
 *  recusa só vem no commit, depois do download. A mesma versão volta a ser
 *  baixada depois deste prazo (alguém pode ter desligado o bloqueio). */
export const INSTALL_BLOCKED_RETRY_MS = 7 * 24 * 60 * 60 * 1000;
export const DAILY_HOUR = 4;
/** UpdateWindowAlarm.java: dispara entre 04:00 e 06:00, com a CPU presa
 *  por wake lock até o JS devolver. */
export const UPDATE_WINDOW_EVENT = 'AppUpdateWindow';

export type AutoUpdateReason = 'boot' | 'daily';
export type AutoUpdateResult =
    'installing' | 'none' | 'blocked' | 'failed' | 'skipped';

/** Início da janela diária mais recente (04:00 de hoje ou de ontem). */
export const latestWindowStart = (now: Date): Date => {
    const start = new Date(now);
    start.setHours(DAILY_HOUR, 0, 0, 0);
    if (start.getTime() > now.getTime()) {
        start.setDate(start.getDate() - 1);
    }
    return start;
};

/** A janela mais recente passou sem rodar? Marcador ausente ou ilegível
 *  conta como perdida (primeiro boot do app instala a versão oferecida). */
export const missedWindow = (lastRunIso: string | null, now: Date): boolean => {
    if (!lastRunIso) {
        return true;
    }
    const lastRun = Date.parse(lastRunIso);
    if (Number.isNaN(lastRun)) {
        return true;
    }
    return lastRun < latestWindowStart(now).getTime();
};

const readMark = async (key: string): Promise<string | null> => {
    try {
        return await AsyncStorage.getItem(key);
    } catch {
        return null;
    }
};

const writeMark = async (key: string, now: Date): Promise<void> => {
    try {
        await AsyncStorage.setItem(key, now.toISOString());
    } catch (e: unknown) {
        logWarn(TAG, `não gravou ${key}: ${errMessage(e)}`);
    }
};

/** A janela mais recente ainda não teve resposta do backend (alarme). */
export const windowPending = async (now: Date = new Date()): Promise<boolean> =>
    missedWindow(await readMark(LAST_WINDOW_KEY), now);

/** A janela mais recente nem foi tentada (boot). Tentada sem resposta fica
 *  para os próximos disparos do alarme, não para o boot. */
export const bootPending = async (now: Date = new Date()): Promise<boolean> =>
    missedWindow(await readMark(LAST_ATTEMPT_KEY), now) &&
    (await windowPending(now));

/** Um `app_update_failed` por versão e motivo — sem isso o aparelho que não
 *  atualiza sozinho relataria o mesmo preparo pendente toda madrugada. */
const reportSetupOnce = async (
    code: string,
    reason: string,
    target: number
): Promise<void> => {
    const mark = `${code}:${target}`;
    let last: string | null = null;
    try {
        last = await AsyncStorage.getItem(SETUP_REPORTED_KEY);
    } catch {
        last = null;
    }
    if (last === mark) {
        logInfo(TAG, `sem instalação automática [${code}], já relatado`);
        return;
    }
    reportSetupBlocked(code, reason, target);
    try {
        await AsyncStorage.setItem(SETUP_REPORTED_KEY, mark);
    } catch {
        // relata de novo na próxima janela
    }
};

/** Alarme das 04:00 → consulta, se a janela ainda não teve resposta. */
export const subscribeUpdateWindow = (
    run: () => Promise<unknown>
): { remove: () => void } =>
    DeviceEventEmitter.addListener(UPDATE_WINDOW_EVENT, () => {
        void windowPending()
            .then((pending) => (pending ? run() : undefined))
            .catch(() => undefined)
            .finally(() => {
                try {
                    NativeModules.AppUpdateModule?.releaseUpdateWindowWakeLock?.();
                } catch {
                    // o wake lock tem timeout próprio
                }
            });
    });

const isInstallBlockedByDevice = (e: unknown): boolean =>
    e instanceof UpdateError &&
    e.code === 'STATUS_FAILURE_ABORTED' &&
    /unknown source/i.test(e.message);

const installBlockedRecently = async (
    target: number,
    now: Date
): Promise<boolean> => {
    const mark = await readMark(INSTALL_BLOCKED_KEY);
    if (!mark) {
        return false;
    }
    const sep = mark.indexOf(':');
    const blockedAt = Date.parse(mark.slice(sep + 1));
    return (
        mark.slice(0, sep) === String(target) &&
        !Number.isNaN(blockedAt) &&
        now.getTime() - blockedAt < INSTALL_BLOCKED_RETRY_MS
    );
};

const markInstallBlocked = async (target: number, now: Date): Promise<void> => {
    try {
        await AsyncStorage.setItem(
            INSTALL_BLOCKED_KEY,
            `${target}:${now.toISOString()}`
        );
    } catch (e: unknown) {
        logWarn(TAG, `não gravou ${INSTALL_BLOCKED_KEY}: ${errMessage(e)}`);
    }
};

let running = false;

/**
 * Consulta e, havendo versão nova, baixa e instala sem confirmação.
 * `onInstalling` avisa a UI logo antes do download (tela "Atualizando").
 * Nunca lança: falha já foi relatada pelo appUpdate.
 */
export const runAutoUpdate = async (
    reason: AutoUpdateReason,
    onInstalling?: () => void,
    now: Date = new Date()
): Promise<AutoUpdateResult> => {
    if (running) {
        return 'skipped';
    }
    running = true;
    let target: number | null = null;
    try {
        await writeMark(LAST_ATTEMPT_KEY, now);
        const check = await checkForUpdate();
        await writeMark(LAST_WINDOW_KEY, now);
        if (!check.available || !check.latest) {
            return 'none';
        }
        target = check.latest.versionCode;
        if (await installBlockedRecently(target, now)) {
            logInfo(
                TAG,
                `${reason}: ${target} recusada pelo aparelho há menos de 7 dias, sem baixar`
            );
            return 'blocked';
        }
        const state = await getInstallState();
        const blocked = state ? silentUpdateBlockCode(state) : null;
        if (state && blocked) {
            await reportSetupOnce(
                blocked,
                describeSilentUpdate(state).reason,
                check.latest.versionCode
            );
            return 'blocked';
        }
        logInfo(
            TAG,
            `${reason}: instalando ${check.latest.versionName} (${check.latest.versionCode})`
        );
        onInstalling?.();
        await downloadAndInstall(check, { auto: true });
        return 'installing';
    } catch (e: unknown) {
        const code = e instanceof UpdateError ? e.code : 'UNEXPECTED';
        logWarn(TAG, `${reason}: update automático não instalou [${code}]`);
        if (target !== null && isInstallBlockedByDevice(e)) {
            await markInstallBlocked(target, now);
        }
        return 'failed';
    } finally {
        running = false;
    }
};
