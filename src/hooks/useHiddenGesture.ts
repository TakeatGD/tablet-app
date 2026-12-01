// ABOUTME: Gesto da tela oculta (7 taps/5s no canto) — a regra pura vive
// em config/gestureWindow; aqui só o estado React do acumulador de taps.
import { useCallback, useRef } from 'react';
import { registerTap } from '../config/gestureWindow';
import { logInfo } from '../utils/fileLogger';

export const useHiddenGesture = (onTrigger: () => void): (() => void) => {
    const tapsRef = useRef<number[]>([]);
    return useCallback(() => {
        const { taps, triggered } = registerTap(tapsRef.current, Date.now());
        tapsRef.current = taps;
        if (__DEV__) {
            logInfo('config', `tap do gesto (${taps.length || 'disparou'})`);
        }
        if (triggered) {
            logInfo('config', 'gesto da tela oculta reconhecido');
            onTrigger();
        }
    }, [onTrigger]);
};
