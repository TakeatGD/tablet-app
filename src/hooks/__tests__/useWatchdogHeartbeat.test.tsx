// ABOUTME: Wiring do heartbeat JS→nativo (P1 09/09) — batida imediata no
// mount (arma o vigia nativo), interval de 15s, para no unmount e não
// explode sem o módulo (Jest/ambiente sem bridge). A política de restart
// (deadline/gates/anti-loop) é nativa: WatchdogCoreTest.

import { NativeModules } from 'react-native';
import { act, renderHook } from '../../test-utils/renderHarness';
import {
    HEARTBEAT_INTERVAL_MS,
    useWatchdogHeartbeat,
} from '../useWatchdogHeartbeat';

describe('useWatchdogHeartbeat', () => {
    let heartbeat: jest.Mock;

    beforeEach(() => {
        jest.useFakeTimers();
        heartbeat = jest.fn();
        NativeModules.TotemWatchdog = { heartbeat };
    });

    afterEach(() => {
        jest.useRealTimers();
        delete NativeModules.TotemWatchdog;
    });

    it('bate imediatamente no mount — é a 1ª batida que arma o vigia', () => {
        renderHook(() => useWatchdogHeartbeat());
        expect(heartbeat).toHaveBeenCalledTimes(1);
    });

    it('bate a cada HEARTBEAT_INTERVAL_MS', () => {
        renderHook(() => useWatchdogHeartbeat());
        act(() => {
            jest.advanceTimersByTime(3 * HEARTBEAT_INTERVAL_MS);
        });
        // 1 do mount + 3 do interval.
        expect(heartbeat).toHaveBeenCalledTimes(4);
    });

    it('interval registrado sobrevive a re-renders (deps [])', () => {
        const { rerender } = renderHook(() => useWatchdogHeartbeat());
        rerender({});
        rerender({});
        act(() => {
            jest.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
        });
        // Sem duplicar batida por render: 1 mount + 1 tick.
        expect(heartbeat).toHaveBeenCalledTimes(2);
    });

    it('para de bater no unmount', () => {
        const { unmount } = renderHook(() => useWatchdogHeartbeat());
        unmount();
        act(() => {
            jest.advanceTimersByTime(10 * HEARTBEAT_INTERVAL_MS);
        });
        expect(heartbeat).toHaveBeenCalledTimes(1);
    });

    it('sem módulo nativo → não bate nem lança', () => {
        delete NativeModules.TotemWatchdog;
        expect(() => {
            renderHook(() => useWatchdogHeartbeat());
            act(() => {
                jest.advanceTimersByTime(2 * HEARTBEAT_INTERVAL_MS);
            });
        }).not.toThrow();
        expect(heartbeat).not.toHaveBeenCalled();
    });
});
