// ABOUTME: Invariantes de tempo da recuperação do WebView.
import {
    LOAD_TIMEOUT_MS,
    OBSERVED_PLATFORM_TIMEOUT_MS,
    OBSERVED_WORST_BOOT_MS,
    RETRY_BASE_MS,
    RETRY_MAX_MS,
    retryDelay,
} from '../webviewTimings';

describe('retryDelay', () => {
    it('dobra a cada tentativa a partir da base', () => {
        expect(retryDelay(0)).toBe(RETRY_BASE_MS);
        expect(retryDelay(1)).toBe(4000);
        expect(retryDelay(2)).toBe(8000);
    });

    it('satura no teto e nunca passa dele', () => {
        expect(retryDelay(4)).toBe(RETRY_MAX_MS);
        expect(retryDelay(50)).toBe(RETRY_MAX_MS);
    });
});

describe('watchdog de load', () => {
    // A razão de existir do watchdog: se alguém subir o timeout acima do da
    // plataforma, ele vira código morto e a splash volta a ficar muda por
    // ~2min (bug medido no K2 em 22/07).
    it('dispara MUITO antes do timeout da plataforma', () => {
        expect(LOAD_TIMEOUT_MS).toBeLessThan(OBSERVED_PLATFORM_TIMEOUT_MS / 2);
    });

    // E do outro lado: baixo demais derruba boot legítimo em rede lenta.
    it('deixa folga sobre o pior boot legítimo medido', () => {
        expect(LOAD_TIMEOUT_MS).toBeGreaterThan(OBSERVED_WORST_BOOT_MS * 3);
    });

    it('dá tempo de pelo menos uma tentativa de retry antes de saturar', () => {
        expect(LOAD_TIMEOUT_MS).toBeGreaterThan(retryDelay(0));
    });
});
