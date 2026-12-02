// ABOUTME: Reload diário do WebView (04:00) — pega deploys do webapp e
// limpa memória. Hora fixa por ora; virar campo da tela oculta se algum
// restaurante precisar.
import { useEffect, useRef } from 'react';
import { logInfo } from '../utils/fileLogger';

export const DAILY_RELOAD_HOUR = 4;
/** Adiamento quando o totem está ocupado às 04:00 (transação TEF viva ou
 *  fila de impressão não vazia) — restaurante que fecha às 05:00 pode ter
 *  pagamento em curso na hora do reload. */
export const DAILY_RELOAD_DEFER_MS = 10 * 60 * 1000;

export const msUntilNextReload = (now: Date): number => {
    const next = new Date(now);
    next.setHours(DAILY_RELOAD_HOUR, 0, 0, 0);
    if (next <= now) {
        next.setDate(next.getDate() + 1);
    }
    return next.getTime() - now.getTime();
};

export const useDailyReload = (
    onReload: () => void,
    /** Gate opcional: false = totem ocupado (transação TEF/fila) — o
     *  reload é ADIADO em janelas de DAILY_RELOAD_DEFER_MS até liberar. */
    canReloadNow?: () => boolean
): void => {
    // Refs pros callbacks: o agendamento vive o app inteiro ([]), não pode
    // reagendar a cada render por identidade nova.
    const onReloadRef = useRef(onReload);
    onReloadRef.current = onReload;
    const canReloadRef = useRef(canReloadNow);
    canReloadRef.current = canReloadNow;

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>;
        const fire = () => {
            if (canReloadRef.current && !canReloadRef.current()) {
                logInfo(
                    'app',
                    'reload diário ADIADO ' +
                        `${Math.round(DAILY_RELOAD_DEFER_MS / 60000)}min — ` +
                        'transação TEF/fila de impressão em andamento'
                );
                timer = setTimeout(fire, DAILY_RELOAD_DEFER_MS);
                return;
            }
            logInfo('app', 'reload diário (04:00) disparado');
            onReloadRef.current();
            schedule();
        };
        const schedule = () => {
            const delay = msUntilNextReload(new Date());
            logInfo(
                'app',
                `reload diário agendado em ${Math.round(delay / 60000)}min`
            );
            timer = setTimeout(fire, delay);
        };
        schedule();
        return () => clearTimeout(timer);
    }, []);
};
