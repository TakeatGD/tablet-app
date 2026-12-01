import { GESTURE_TAPS, GESTURE_WINDOW_MS, registerTap } from '../gestureWindow';

const run = (timestamps: number[]) => {
    let taps: number[] = [];
    let fired = false;
    for (const t of timestamps) {
        const result = registerTap(taps, t);
        taps = result.taps;
        if (result.triggered) {
            fired = true;
        }
    }
    return fired;
};

describe('gesto da tela oculta (7 taps em ≤5s)', () => {
    it('dispara com 7 taps rápidos (humano: ~2s)', () => {
        const taps = Array.from({ length: 7 }, (_, i) => i * 300);
        expect(run(taps)).toBe(true);
    });

    it('dispara com 7 taps no limite da janela', () => {
        const taps = Array.from({ length: 7 }, (_, i) => i * 700); // 4,2s
        expect(run(taps)).toBe(true);
    });

    it('NÃO dispara com taps lentos (adb: ~1,24s cada = 8,7s)', () => {
        const taps = Array.from({ length: 7 }, (_, i) => i * 1243);
        expect(run(taps)).toBe(false);
    });

    it('NÃO dispara com 6 taps', () => {
        const taps = Array.from({ length: 6 }, (_, i) => i * 100);
        expect(run(taps)).toBe(false);
    });

    it('janela desliza: taps antigos expiram mas contínuos disparam', () => {
        // 5 taps rápidos, pausa de 6s, mais 7 rápidos → dispara no 2º grupo.
        const group1 = Array.from({ length: 5 }, (_, i) => i * 200);
        const group2 = Array.from({ length: 7 }, (_, i) => 7000 + i * 200);
        expect(run([...group1, ...group2])).toBe(true);
        expect(run(group1)).toBe(false);
    });

    it('zera após disparar', () => {
        const first = Array.from({ length: GESTURE_TAPS }, (_, i) => i * 100);
        let taps: number[] = [];
        for (const t of first) {
            taps = registerTap(taps, t).taps;
        }
        expect(taps).toHaveLength(0);
        // Próximo tap sozinho não dispara de novo.
        expect(registerTap(taps, GESTURE_WINDOW_MS + 1000).triggered).toBe(
            false
        );
    });

    it('constantes conforme spec', () => {
        expect(GESTURE_TAPS).toBe(7);
        expect(GESTURE_WINDOW_MS).toBe(5000);
    });
});
