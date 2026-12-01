// ABOUTME: Logger com tag fixa e nível opcional (default INFO) — o formato
// que TEF/impressão recebem por injeção. Módulo à parte do fileLogger para
// as suítes que mockam o fileLogger por factory (logInfo/logWarn/logError)
// continuarem valendo sem conhecer este helper.
import { logError, logInfo, logWarn, type LeveledLogger } from './fileLogger';

export const tagLogger =
    (tag: string): LeveledLogger =>
    (message, level = 'INFO') => {
        if (level === 'ERROR') {
            logError(tag, message);
        } else if (level === 'WARN') {
            logWarn(tag, message);
        } else {
            logInfo(tag, message);
        }
    };
