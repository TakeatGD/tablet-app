// ABOUTME: O totem consegue trazer a própria tela de volta? Do Android 10 em
// diante o watchdog, o auto-restart do TEF e o boot só reabrem a tela com
// Device Owner ou com o "Sobrepor a outros apps" — e o bloqueio é mudo.
import { NativeModules } from 'react-native';

export type RelaunchVia = 'unrestricted' | 'device_owner' | 'overlay' | 'none';

export interface RelaunchStatus {
    allowed: boolean;
    via: RelaunchVia;
    sdkInt: number;
}

interface RelaunchNative {
    getRelaunchStatus?: () => Promise<RelaunchStatus>;
    openRelaunchSettings?: () => Promise<boolean>;
}

const native = (): RelaunchNative =>
    (NativeModules.TotemWatchdog ?? {}) as RelaunchNative;

/** `null` quando o nativo não responde — a tela oculta esconde a linha em
 *  vez de afirmar um estado que não leu. */
export const getRelaunchStatus = async (): Promise<RelaunchStatus | null> => {
    try {
        return (await native().getRelaunchStatus?.()) ?? null;
    } catch {
        return null;
    }
};

/** Leva o operador à tela do Android onde ele concede a permissão. */
export const openRelaunchSettings = async (): Promise<void> => {
    await native().openRelaunchSettings?.();
};

export const describeRelaunch = (status: RelaunchStatus): string => {
    switch (status.via) {
        case 'unrestricted':
            return 'liberado (Android anterior ao 10)';
        case 'device_owner':
            return 'liberado (Device Owner)';
        case 'overlay':
            return 'liberado (Sobrepor a outros apps)';
        default:
            return 'BLOQUEADO';
    }
};
