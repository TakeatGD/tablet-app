// ABOUTME: Update automático, sem ninguém no laço — consulta e instala na
// janela diária das 04:00 e, no boot, só se a última janela foi perdida
// (tablet desligado de madrugada). Um restart do watchdog no meio do dia
// não vira instalação com cliente na mesa.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { errMessage } from '../utils/errors';
import { logInfo, logWarn } from '../utils/fileLogger';
import { checkForUpdate, downloadAndInstall, UpdateError } from './appUpdate';

const TAG = 'update';
export const LAST_WINDOW_KEY = 'tablet.appUpdate.lastWindow';
export const DAILY_HOUR = 4;

export type AutoUpdateReason = 'boot' | 'daily';
export type AutoUpdateResult = 'installing' | 'none' | 'failed' | 'skipped';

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

const readLastWindow = async (): Promise<string | null> => {
    try {
        return await AsyncStorage.getItem(LAST_WINDOW_KEY);
    } catch {
        return null;
    }
};

const markWindow = async (now: Date): Promise<void> => {
    try {
        await AsyncStorage.setItem(LAST_WINDOW_KEY, now.toISOString());
    } catch (e: unknown) {
        logWarn(TAG, `não gravou a janela do update: ${errMessage(e)}`);
    }
};

export const shouldRunOnBoot = async (
    now: Date = new Date()
): Promise<boolean> => missedWindow(await readLastWindow(), now);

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
    try {
        await markWindow(now);
        const check = await checkForUpdate();
        if (!check.available || !check.latest) {
            return 'none';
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
        return 'failed';
    } finally {
        running = false;
    }
};
