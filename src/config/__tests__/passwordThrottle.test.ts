// ABOUTME: Throttle persistente do gate de senha (P1 09/09) — sequência
// erro→lockout→espera→expira→re-arma, acerto zera, clamp do relógio
// defasado (nunca trava permanente) e persistência entre "sessões"
// simuladas via AsyncStorage (mock oficial em memória).
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    EMPTY_THROTTLE_STATE,
    formatLockoutRemaining,
    isLockedOut,
    loadThrottleState,
    LOCKOUT_CAP_MS,
    lockoutDurationMs,
    registerFailure,
    registerSuccess,
    remainingLockoutMs,
    saveThrottleState,
    THROTTLE_FREE_ATTEMPTS,
    ThrottleState,
} from '../passwordThrottle';

const T0 = 1_700_000_000_000;

/** N erros seguidos a partir do estado vazio, todos no instante `now`. */
const failTimes = (n: number, now: number): ThrottleState => {
    let state = EMPTY_THROTTLE_STATE;
    for (let i = 0; i < n; i++) {
        state = registerFailure(state, now);
    }
    return state;
};

describe('lockoutDurationMs (escada exponencial com cap)', () => {
    it('abaixo do limiar não há lockout', () => {
        for (let n = 0; n < THROTTLE_FREE_ATTEMPTS; n++) {
            expect(lockoutDurationMs(n)).toBe(0);
        }
    });

    it('30s → 2min → 8min → cap 30min', () => {
        expect(lockoutDurationMs(THROTTLE_FREE_ATTEMPTS)).toBe(30_000);
        expect(lockoutDurationMs(THROTTLE_FREE_ATTEMPTS + 1)).toBe(120_000);
        expect(lockoutDurationMs(THROTTLE_FREE_ATTEMPTS + 2)).toBe(480_000);
        expect(lockoutDurationMs(THROTTLE_FREE_ATTEMPTS + 3)).toBe(
            LOCKOUT_CAP_MS
        );
    });

    it('nunca passa do cap, mesmo com muitos erros (não trava permanente)', () => {
        expect(lockoutDurationMs(50)).toBe(LOCKOUT_CAP_MS);
        expect(lockoutDurationMs(1000)).toBe(LOCKOUT_CAP_MS);
    });
});

describe('sequência erro → lockout → espera → expira → re-arma', () => {
    it('4 erros não travam; o 5º arma lockout de 30s', () => {
        const quase = failTimes(THROTTLE_FREE_ATTEMPTS - 1, T0);
        expect(isLockedOut(quase, T0)).toBe(false);
        expect(quase.lockStartedAt).toBeNull();

        const travado = registerFailure(quase, T0);
        expect(isLockedOut(travado, T0)).toBe(true);
        expect(remainingLockoutMs(travado, T0)).toBe(30_000);
    });

    it('a espera decorre e a janela expira', () => {
        const travado = failTimes(THROTTLE_FREE_ATTEMPTS, T0);
        expect(remainingLockoutMs(travado, T0 + 10_000)).toBe(20_000);
        expect(isLockedOut(travado, T0 + 29_999)).toBe(true);
        expect(isLockedOut(travado, T0 + 30_000)).toBe(false);
    });

    it('erro após a janela expirar re-arma com espera maior (2min)', () => {
        const travado = failTimes(THROTTLE_FREE_ATTEMPTS, T0);
        const depois = T0 + 31_000;
        const deNovo = registerFailure(travado, depois);
        expect(deNovo.failures).toBe(THROTTLE_FREE_ATTEMPTS + 1);
        expect(deNovo.lockStartedAt).toBe(depois);
        expect(remainingLockoutMs(deNovo, depois)).toBe(120_000);
    });

    it('acerto zera tudo — inclusive um lockout armado', () => {
        // registerSuccess não depende do estado anterior: devolve o vazio.
        const zerado = registerSuccess();
        expect(zerado).toEqual(EMPTY_THROTTLE_STATE);
        expect(isLockedOut(zerado, T0)).toBe(false);
        // E o próximo erro volta a contar do 1.
        expect(registerFailure(zerado, T0).failures).toBe(1);
    });
});

describe('relógio defasado (wall-clock do K2)', () => {
    it('relógio que anda pra TRÁS não estica a espera além da duração', () => {
        const travado = failTimes(THROTTLE_FREE_ATTEMPTS, T0);
        // now 1h antes do início do lockout: sem clamp seriam ~60min.
        const antes = T0 - 60 * 60_000;
        expect(remainingLockoutMs(travado, antes)).toBe(30_000);
    });

    it('mesmo no degrau do cap, o pior caso é LOCKOUT_CAP_MS', () => {
        const travado = failTimes(THROTTLE_FREE_ATTEMPTS + 10, T0);
        const antes = T0 - 24 * 60 * 60_000;
        expect(remainingLockoutMs(travado, antes)).toBe(LOCKOUT_CAP_MS);
    });

    it('relógio que pula pra FRENTE só encurta (imprecisão aceita)', () => {
        const travado = failTimes(THROTTLE_FREE_ATTEMPTS, T0);
        expect(remainingLockoutMs(travado, T0 + 60 * 60_000)).toBe(0);
    });
});

describe('formatLockoutRemaining', () => {
    it.each([
        [30_000, '30s'],
        [120_000, '2min'],
        [90_000, '1min 30s'],
        [500, '1s'],
    ])('%i ms → %s', (ms, text) => {
        expect(formatLockoutRemaining(ms)).toBe(text);
    });
});

describe('persistência entre "sessões" (unmount/gesto/restart simulados)', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
    });

    it('save → load devolve o mesmo estado (sessão nova vê os erros)', async () => {
        const travado = failTimes(THROTTLE_FREE_ATTEMPTS, T0);
        await saveThrottleState(travado);
        // "Nova sessão": só o storage sobrevive.
        const relido = await loadThrottleState();
        expect(relido).toEqual(travado);
        expect(isLockedOut(relido, T0 + 1000)).toBe(true);
    });

    it('sem nada salvo → estado vazio', async () => {
        expect(await loadThrottleState()).toEqual(EMPTY_THROTTLE_STATE);
    });

    it('storage corrompido → estado vazio (não tranca o técnico)', async () => {
        await AsyncStorage.setItem('@totem:password-throttle', '{lixo');
        expect(await loadThrottleState()).toEqual(EMPTY_THROTTLE_STATE);
        await AsyncStorage.setItem(
            '@totem:password-throttle',
            JSON.stringify({ failures: 'muitos', lockStartedAt: 'ontem' })
        );
        expect(await loadThrottleState()).toEqual(EMPTY_THROTTLE_STATE);
    });

    it('lockStartedAt inválido vira null, sem perder os failures', async () => {
        await AsyncStorage.setItem(
            '@totem:password-throttle',
            JSON.stringify({ failures: 3, lockStartedAt: 'lixo' })
        );
        expect(await loadThrottleState()).toEqual({
            failures: 3,
            lockStartedAt: null,
        });
    });
});
