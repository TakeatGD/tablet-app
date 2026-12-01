// ABOUTME: Harness de renderHook/render (Fase 0, F7 — DEPENDE de D-RENDER:
// react-test-renderer@18.2.0 + @testing-library/react-native). Reexporta o
// essencial de RTL e encapsula a integração fake-timers⇄act (gotcha
// conhecido: exige timers modernos + `await act(async () => { await
// jest.advanceTimersByTimeAsync(...) })`). Multiplicador do batch de UI
// (useWebViewRecovery, useAppConfig, ConfigScreen, CaptureHosts).
import { act } from '@testing-library/react-native';

export {
    render,
    renderHook,
    act,
    fireEvent,
    screen,
    waitFor,
} from '@testing-library/react-native';

/** Roda `fn` com timers falsos e restaura os reais no fim (mesmo se lançar). */
export const withFakeTimers = async (
    fn: () => Promise<void> | void
): Promise<void> => {
    jest.useFakeTimers();
    try {
        await fn();
    } finally {
        jest.useRealTimers();
    }
};

/** Avança timers falsos dentro de `act` — evita o warning de update
 *  não-envolvido e resolve os async agendados. */
export const advanceTimersByTimeAsync = async (ms: number): Promise<void> => {
    await act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
    });
};
