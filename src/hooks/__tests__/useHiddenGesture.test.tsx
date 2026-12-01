// ABOUTME: Batch B6 (HOOK-8) — wiring React do gesto da tela oculta. A regra
// pura (registerTap) já está coberta em gestureWindow.test.ts; aqui só o
// acumulador de taps do hook (7 taps → onTrigger 1×) + o log __DEV__.
jest.mock('../../utils/fileLogger');

import { renderHook, act } from '../../test-utils/renderHarness';
import { useHiddenGesture } from '../useHiddenGesture';
import { logInfo } from '../../utils/fileLogger';

describe('useHiddenGesture', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('7 taps na janela → onTrigger 1×', () => {
        const onTrigger = jest.fn();
        const { result } = renderHook(() => useHiddenGesture(onTrigger));
        act(() => {
            for (let i = 0; i < 7; i++) {
                result.current();
            }
        });
        expect(onTrigger).toHaveBeenCalledTimes(1);
    });

    it('<7 taps → não dispara', () => {
        const onTrigger = jest.fn();
        const { result } = renderHook(() => useHiddenGesture(onTrigger));
        act(() => {
            for (let i = 0; i < 6; i++) {
                result.current();
            }
        });
        expect(onTrigger).not.toHaveBeenCalled();
    });

    it('dispara de novo depois de completar (taps zeram no trigger)', () => {
        const onTrigger = jest.fn();
        const { result } = renderHook(() => useHiddenGesture(onTrigger));
        act(() => {
            for (let i = 0; i < 14; i++) {
                result.current();
            }
        });
        expect(onTrigger).toHaveBeenCalledTimes(2);
    });

    it('callback estável entre renders (mesmo onTrigger)', () => {
        const onTrigger = jest.fn();
        const { result, rerender } = renderHook(() =>
            useHiddenGesture(onTrigger)
        );
        const first = result.current;
        rerender({});
        expect(result.current).toBe(first);
    });

    it('__DEV__ → loga cada tap', () => {
        // __DEV__ é true no ambiente de teste do RN.
        const onTrigger = jest.fn();
        const { result } = renderHook(() => useHiddenGesture(onTrigger));
        act(() => {
            result.current();
        });
        expect(logInfo).toHaveBeenCalledWith(
            'config',
            expect.stringContaining('tap do gesto')
        );
    });

    it('loga o reconhecimento do gesto ao disparar', () => {
        const onTrigger = jest.fn();
        const { result } = renderHook(() => useHiddenGesture(onTrigger));
        act(() => {
            for (let i = 0; i < 7; i++) {
                result.current();
            }
        });
        expect(logInfo).toHaveBeenCalledWith(
            'config',
            'gesto da tela oculta reconhecido'
        );
    });
});
