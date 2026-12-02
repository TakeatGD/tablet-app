// ABOUTME: Lógica pura do gesto da tela oculta: N taps dentro de uma
// janela deslizante. Separada do componente para ser testável em jest.

export const GESTURE_TAPS = 7;
export const GESTURE_WINDOW_MS = 5000;

/**
 * Registra um tap e diz se o gesto completou. Retorna a lista atualizada de
 * timestamps (vazia quando o gesto dispara).
 */
export const registerTap = (
    previousTaps: number[],
    now: number
): { taps: number[]; triggered: boolean } => {
    const taps = previousTaps.filter((t) => now - t < GESTURE_WINDOW_MS);
    taps.push(now);
    if (taps.length >= GESTURE_TAPS) {
        return { taps: [], triggered: true };
    }
    return { taps, triggered: false };
};
