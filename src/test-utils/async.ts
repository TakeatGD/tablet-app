// ABOUTME: Helpers de tempo/promise compartilhados (Fase 0, F11) — dedup do
// `tick`/flush espalhado em >4 suítes. Puro; `advanceAsync` pressupõe
// `jest.useFakeTimers()` ativo no teste chamador.

/** Cede o event loop uma vez (macrotask) — resolve microtasks pendentes. */
export const tick = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, 0));

/** Drena a fila de microtasks sem avançar timers. */
export const flushMicrotasks = (): Promise<void> =>
    Promise.resolve().then(() => undefined);

/** Avança timers falsos (jest 29 moderno) resolvendo os async no caminho.
 *  Requer `jest.useFakeTimers()` no beforeEach do teste. */
export const advanceAsync = async (ms: number): Promise<void> => {
    await jest.advanceTimersByTimeAsync(ms);
};
