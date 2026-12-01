// ABOUTME: Watchdog desligado pela tela oculta (TotemWatchdog nativo) — o
// atalho que deixa um técnico usar o aparelho sem ele puxar a tela de volta
// a cada dez segundos. Interruptor manual: fica desligado até religarem;
// o estado só é visível no toggle da tela oculta (sem faixa na tela).
import { NativeModules } from 'react-native';

export interface WatchdogSuspensionStatus {
    suspended: boolean;
}

interface WatchdogNative {
    suspend?: () => Promise<WatchdogSuspensionStatus>;
    resumeWatchdog?: () => Promise<WatchdogSuspensionStatus>;
    getSuspensionStatus?: () => Promise<WatchdogSuspensionStatus>;
}

const ARMADO: WatchdogSuspensionStatus = { suspended: false };

const native = (): WatchdogNative =>
    (NativeModules.TotemWatchdog ?? {}) as WatchdogNative;

/** Desliga os TRÊS vigias até alguém religar. */
export const suspendWatchdog = async (): Promise<WatchdogSuspensionStatus> =>
    (await native().suspend?.()) ?? ARMADO;

export const resumeWatchdog = async (): Promise<WatchdogSuspensionStatus> =>
    (await native().resumeWatchdog?.()) ?? ARMADO;

/**
 * Estado atual. Degrada para "armado" em qualquer falha — inclusive num APK
 * antigo que não tem os métodos, e nesse APK o watchdog está mesmo armado
 * (o default "nasce desligado" é de 21/09, posterior). Ninguém é levado a
 * achar que o totem está desprotegido quando não está.
 */
export const getWatchdogSuspension =
    async (): Promise<WatchdogSuspensionStatus> => {
        try {
            return (await native().getSuspensionStatus?.()) ?? ARMADO;
        } catch {
            return ARMADO;
        }
    };
