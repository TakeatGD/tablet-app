// ABOUTME: Throttle persistente do gate de senha da tela oculta (achado P1
// da auditoria 09/09): o contador de erros vive no AsyncStorage e sobrevive
// a unmount/gesto/restart — refazer o gesto dos 7 taps NÃO zera as
// tentativas. Lógica pura (testável) + persistência fina; o PasswordGate
// só consome.
import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = '@totem:password-throttle';

/** Erros acumulados antes do PRIMEIRO lockout. */
export const THROTTLE_FREE_ATTEMPTS = 5;
/** Espera do primeiro lockout (30s); cada erro seguinte multiplica por 4
 *  (30s → 2min → 8min → cap). */
export const LOCKOUT_BASE_MS = 30_000;
export const LOCKOUT_FACTOR = 4;
/** Teto da espera — NUNCA travar permanentemente: o técnico em loja
 *  precisa conseguir entrar. Cap de espera, não brick. */
export const LOCKOUT_CAP_MS = 30 * 60_000;

export interface ThrottleState {
    /** Erros acumulados desde o último acerto (entre sessões/restarts). */
    failures: number;
    /** Início do lockout corrente em epoch ms; null = sem lockout. */
    lockStartedAt: number | null;
}

export const EMPTY_THROTTLE_STATE: ThrottleState = {
    failures: 0,
    lockStartedAt: null,
};

/** Duração do lockout para N erros acumulados (0 = sem lockout). */
export const lockoutDurationMs = (failures: number): number => {
    if (failures < THROTTLE_FREE_ATTEMPTS) {
        return 0;
    }
    const steps = failures - THROTTLE_FREE_ATTEMPTS;
    // Exponencial com cap — calculado com clamp para não estourar em
    // failures muito alto (4^n cresce rápido).
    const duration = LOCKOUT_BASE_MS * LOCKOUT_FACTOR ** Math.min(steps, 10);
    return Math.min(duration, LOCKOUT_CAP_MS);
};

/**
 * Quanto falta de espera (0 = liberado). Relógio: o wall-clock do K2 defasa
 * (memória institucional) e não há monotônico que sobreviva a reboot, então
 * aceitamos a imprecisão com janela mínima — o restante é CLAMPADO em
 * [0, duração]: relógio que anda pra trás não estica a espera além da
 * duração cheia (pior caso = LOCKOUT_CAP_MS, nunca permanente) e relógio
 * que pula pra frente só encurta.
 */
export const remainingLockoutMs = (
    state: ThrottleState,
    now: number
): number => {
    if (state.lockStartedAt === null) {
        return 0;
    }
    const duration = lockoutDurationMs(state.failures);
    const remaining = state.lockStartedAt + duration - now;
    return Math.max(0, Math.min(remaining, duration));
};

export const isLockedOut = (state: ThrottleState, now: number): boolean =>
    remainingLockoutMs(state, now) > 0;

/** Erro de senha → novo estado; a partir do limiar, todo erro re-arma o
 *  lockout (com duração maior). */
export const registerFailure = (
    state: ThrottleState,
    now: number
): ThrottleState => {
    const failures = state.failures + 1;
    return {
        failures,
        lockStartedAt: failures >= THROTTLE_FREE_ATTEMPTS ? now : null,
    };
};

/** Acerto zera tudo. */
export const registerSuccess = (): ThrottleState => EMPTY_THROTTLE_STATE;

/** Tempo restante em texto pro gate ("30s", "2min", "1min 30s"). Arredonda
 *  pra cima: enquanto travado nunca mostra 0s. */
export const formatLockoutRemaining = (ms: number): string => {
    const totalSeconds = Math.max(1, Math.ceil(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes === 0) {
        return `${seconds}s`;
    }
    if (seconds === 0) {
        return `${minutes}min`;
    }
    return `${minutes}min ${seconds}s`;
};

/** Estado persistido → validado; lixo/ausência viram estado vazio (o
 *  throttle é mitigação de força bruta presencial, não cofre — storage
 *  corrompido não pode trancar o técnico pra fora). */
export const loadThrottleState = async (): Promise<ThrottleState> => {
    try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw === null) {
            return EMPTY_THROTTLE_STATE;
        }
        const parsed = JSON.parse(raw) as Partial<ThrottleState>;
        const failures = Number(parsed.failures);
        if (!Number.isFinite(failures) || failures < 0) {
            return EMPTY_THROTTLE_STATE;
        }
        const lockStartedAt = Number(parsed.lockStartedAt);
        return {
            failures: Math.floor(failures),
            lockStartedAt:
                parsed.lockStartedAt !== null && Number.isFinite(lockStartedAt)
                    ? lockStartedAt
                    : null,
        };
    } catch {
        return EMPTY_THROTTLE_STATE;
    }
};

/** Best-effort: falha de escrita não pode derrubar o gate. */
export const saveThrottleState = async (
    state: ThrottleState
): Promise<void> => {
    try {
        await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
        // sem storage = sem persistência; o throttle da sessão continua
    }
};
