// ABOUTME: Heartbeat JS→nativo do watchdog (P1 09/09) — prova de vida da
// thread JS a cada 15s pro KeepAliveService. O nativo só ARMA o vigia na
// 1ª batida (boot lento não vira restart-loop) e só reinicia o processo
// após ~5min de silêncio COM a activity resumed e SEM transação TEF
// (WatchdogCore + anti-loop do LibStuckRestart). O interval vive no App
// ([]): recreate do WebView (daily reload/recovery) NÃO derruba o JS do
// RN, então a batida segue — só wedge de verdade silencia.
import { useEffect } from 'react';
import { NativeModules } from 'react-native';

export const HEARTBEAT_INTERVAL_MS = 15_000;

interface WatchdogNative {
    heartbeat(): void;
}

export const useWatchdogHeartbeat = (): void => {
    useEffect(() => {
        const native = NativeModules.TotemWatchdog as
            WatchdogNative | undefined;
        if (!native) {
            // Ambiente sem o módulo (Jest): sem batida o vigia nunca arma.
            return undefined;
        }
        const beat = () => native.heartbeat();
        // 1ª batida imediata: é ela que arma o vigia — só quando o JS de
        // fato subiu.
        beat();
        const timer = setInterval(beat, HEARTBEAT_INTERVAL_MS);
        return () => clearInterval(timer);
    }, []);
};
