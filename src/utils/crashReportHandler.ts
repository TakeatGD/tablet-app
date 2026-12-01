import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';

const { LoggingModule } = NativeModules;

const CRASH_REPORT_KEY = '@Takeat:crashReport';

export interface CrashReport {
    /** The error message string */
    errorMessage: string;
    /** The full stack trace, or 'No stack trace available' */
    stackTrace: string;
    /** ISO 8601 UTC timestamp of when the crash occurred */
    timestamp: string;
    /** Whether React Native flagged this as a fatal error */
    isFatal: boolean;
}

/**
 * Builds a CrashReport object from an Error.
 * Exported for testing purposes.
 */
export function buildCrashReport(error: Error, isFatal: boolean): CrashReport {
    return {
        errorMessage: error.message,
        stackTrace: error.stack || 'No stack trace available',
        timestamp: new Date().toISOString(),
        isFatal,
    };
}

/**
 * Persists a CrashReport to AsyncStorage as JSON.
 * Catches and logs errors without re-throwing.
 * Exported for testing purposes.
 */
export async function saveCrashReport(report: CrashReport): Promise<void> {
    try {
        await AsyncStorage.setItem(CRASH_REPORT_KEY, JSON.stringify(report));
    } catch (error) {
        console.error('Failed to save crash report:', error);
    }
}

/**
 * Registers global error handlers. Call once at app startup (index.js),
 * before the React tree mounts.
 */
export function initCrashReportHandler(): void {
    const previous = ErrorUtils.getGlobalHandler();
    ErrorUtils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
        const report = buildCrashReport(
            error instanceof Error ? error : new Error(String(error)),
            isFatal ?? false
        );
        // Encadeia o handler anterior DEPOIS do save (AsyncStorage é
        // assíncrono — delegar antes deixaria o crash nativo matar o
        // processo sem o report no disco). Em release o handler nativo
        // derruba o app e KeepAlive/BootReceiver relançam: melhor que
        // quiosque congelado com o JS quebrado.
        void saveCrashReport(report).finally(() => {
            previous?.(error, isFatal);
        });
    });

    if (typeof globalThis !== 'undefined') {
        // unhandledrejection não é padrão em RN (por isso o `?.`); nem o
        // addEventListener nem o evento são tipados no global do RN — cast
        // estrutural contido no boundary da plataforma.
        const g = globalThis as {
            addEventListener?: (
                type: string,
                listener: (event: unknown) => void
            ) => void;
        };
        g.addEventListener?.('unhandledrejection', (event: unknown) => {
            const reason = (event as { reason?: unknown } | undefined)?.reason;
            const error =
                reason instanceof Error ? reason : new Error(String(reason));
            const report = buildCrashReport(error, false);
            void saveCrashReport(report);
        });
    }
}

/**
 * Checks AsyncStorage for a pending crash report. If found, sends it
 * via LoggingModule and deletes it from storage — mas SÓ depois do ack
 * de entrega (2xx do backend). Sem token provisionado ou sem rede o
 * report fica retido para o próximo boot/provisionamento.
 */
export async function sendPendingCrashReport(): Promise<void> {
    try {
        const raw = await AsyncStorage.getItem(CRASH_REPORT_KEY);
        if (!raw) {
            return;
        }

        let report: CrashReport;
        try {
            report = JSON.parse(raw);
        } catch {
            console.error('Corrupted crash report in storage, deleting entry');
            await AsyncStorage.removeItem(CRASH_REPORT_KEY);
            return;
        }

        if (LoggingModule) {
            try {
                const bundleData = JSON.stringify({
                    stackTrace: report.stackTrace,
                    timestamp: report.timestamp,
                    isFatal: report.isFatal,
                });

                const delivered = (await LoggingModule.sendLogAck(
                    'crash_report',
                    bundleData,
                    report.errorMessage
                )) as boolean;

                if (delivered) {
                    await AsyncStorage.removeItem(CRASH_REPORT_KEY);
                }
            } catch (error) {
                console.error('Failed to send crash report:', error);
            }
        }
    } catch (error) {
        console.error('Failed to read crash report from storage:', error);
    }
}

// Dedupe do provisionamento — HELLO e PAY chegam com o mesmo Bearer, o
// primeiro a cada WebView nova e o segundo a cada venda.
let provisionedToken: string | null = null;

/**
 * Provisiona o Bearer do waiter como token do log remoto e tenta
 * despachar report pendente. O shell não tem login próprio: a única
 * credencial que passa por aqui é a que o webapp manda — no HELLO do
 * handshake e no payload do PAY (dedupe acima).
 *
 * Enquanto só o PAY provisionava, um totem que ainda não tinha vendido
 * ficava mudo no log remoto: os watchdog_restart eram montados e enviados,
 * e o LoggingModule os descartava por falta de Bearer.
 */
export function provisionCrashReportToken(token: string): void {
    if (!token || token === provisionedToken) {
        return;
    }
    provisionedToken = token;
    LoggingModule?.setAuthToken(token);
    void sendPendingCrashReport();
}
