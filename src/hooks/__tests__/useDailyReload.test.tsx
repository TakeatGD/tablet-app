// ABOUTME: Batch B6 — useDailyReload. Descreve a parte PURA (msUntilNextReload,
// CFG-5/item #5) e a parte HOOK (agenda/reagenda/ref/cleanup, HOOK-9/item #9)
// no mesmo arquivo (ordem obrigatória do plano: #9 acrescenta ao arquivo de #5).
jest.mock('../../utils/fileLogger');

import { renderHook, act } from '../../test-utils/renderHarness';
import {
    DAILY_RELOAD_DEFER_MS,
    DAILY_RELOAD_HOUR,
    msUntilNextReload,
    useDailyReload,
} from '../useDailyReload';
import { logInfo } from '../../utils/fileLogger';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

describe('msUntilNextReload (pura)', () => {
    it('DAILY_RELOAD_HOUR é 04:00', () => {
        expect(DAILY_RELOAD_HOUR).toBe(4);
    });

    it('antes de 04:00 (mesmo dia) → agenda hoje 04:00', () => {
        const now = new Date(2026, 6, 23, 1, 30, 0, 0);
        const expected =
            new Date(2026, 6, 23, 4, 0, 0, 0).getTime() - now.getTime();
        expect(msUntilNextReload(now)).toBe(expected);
    });

    it('depois de 04:00 → next <= now → +1 dia', () => {
        const now = new Date(2026, 6, 23, 10, 0, 0, 0);
        const expected =
            new Date(2026, 6, 24, 4, 0, 0, 0).getTime() - now.getTime();
        expect(msUntilNextReload(now)).toBe(expected);
    });

    it('exatamente 04:00:00.000 → next <= now → +24h', () => {
        const now = new Date(2026, 6, 23, 4, 0, 0, 0);
        expect(msUntilNextReload(now)).toBe(DAY_MS);
    });
});

describe('useDailyReload (hook)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers();
        jest.setSystemTime(new Date(2026, 6, 23, 10, 0, 0, 0));
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    const untilTomorrow4 = (): number =>
        new Date(2026, 6, 24, 4, 0, 0, 0).getTime() -
        new Date(2026, 6, 23, 10, 0, 0, 0).getTime();

    it('agenda no mount, dispara no horário e reagenda', () => {
        const onReload = jest.fn();
        renderHook(() => useDailyReload(onReload));

        act(() => {
            jest.advanceTimersByTime(untilTomorrow4());
        });
        expect(onReload).toHaveBeenCalledTimes(1);

        // Reagendou: agora são 04:00 exato → próximo é +24h.
        act(() => {
            jest.advanceTimersByTime(DAY_MS);
        });
        expect(onReload).toHaveBeenCalledTimes(2);
    });

    it('atualizar onReload NÃO reagenda (ref) e usa o callback mais novo', () => {
        const first = jest.fn();
        const second = jest.fn();
        const { rerender } = renderHook(({ cb }) => useDailyReload(cb), {
            initialProps: { cb: first },
        });

        const scheduledLogs = () =>
            (logInfo as jest.Mock).mock.calls.filter((c) =>
                String(c[1]).includes('agendado')
            ).length;

        const before = scheduledLogs();
        rerender({ cb: second });
        // Efeito com deps [] não re-roda: nenhum novo agendamento.
        expect(scheduledLogs()).toBe(before);

        act(() => {
            jest.advanceTimersByTime(untilTomorrow4());
        });
        expect(first).not.toHaveBeenCalled();
        expect(second).toHaveBeenCalledTimes(1);
    });

    it('cleanup limpa o timer no unmount', () => {
        const onReload = jest.fn();
        const { unmount } = renderHook(() => useDailyReload(onReload));
        unmount();
        act(() => {
            jest.advanceTimersByTime(2 * DAY_MS);
        });
        expect(onReload).not.toHaveBeenCalled();
    });

    it('ocupado às 04:00 → ADIA em janelas de 10min até liberar (12.1/0804)', () => {
        const onReload = jest.fn();
        let busy = true;
        renderHook(() => useDailyReload(onReload, () => !busy));

        act(() => {
            jest.advanceTimersByTime(untilTomorrow4());
        });
        // Transação/fila em andamento — não recarrega.
        expect(onReload).not.toHaveBeenCalled();

        act(() => {
            jest.advanceTimersByTime(DAILY_RELOAD_DEFER_MS);
        });
        // Ainda ocupado: segue adiando.
        expect(onReload).not.toHaveBeenCalled();

        busy = false;
        act(() => {
            jest.advanceTimersByTime(DAILY_RELOAD_DEFER_MS);
        });
        expect(onReload).toHaveBeenCalledTimes(1);
    });
});
