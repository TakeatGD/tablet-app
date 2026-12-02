// ABOUTME: Estado do kiosk visto pela tela oculta — ligado/desligado. Antes
// só existia o `exitKiosk`, que o onResume desfazia em segundos; isto é
// ESTADO, que é o que um toggle Ativo/Desativado precisa para não se
// desfazer sozinho.
import { NativeModules } from 'react-native';

export interface KioskState {
    isDeviceOwner: boolean;
    inLockTask: boolean;
    /** Desligado DE PROPÓSITO pela tela oculta — e fica até religarem. */
    suspended: boolean;
}

interface KioskNativeExtra {
    getKioskStatus?: () => Promise<KioskState>;
    suspendKiosk?: () => Promise<boolean>;
    resumeKiosk?: () => Promise<boolean>;
    uninstallApp?: () => Promise<boolean>;
    isLegacyAppInstalled?: () => Promise<boolean>;
    uninstallLegacyApp?: () => Promise<boolean>;
}

/** Fail-closed: sem resposta, a UI mostra "Ativo". Um toggle que diz
 *  "Desativado" num aparelho protegido é pior que o contrário — leva o
 *  operador a achar que pode mexer. */
const ATIVO: KioskState = {
    isDeviceOwner: false,
    inLockTask: false,
    suspended: false,
};

const native = (): KioskNativeExtra =>
    (NativeModules.KioskModule ?? {}) as KioskNativeExtra;

export const getKioskState = async (): Promise<KioskState> => {
    try {
        return (await native().getKioskStatus?.()) ?? ATIVO;
    } catch {
        return ATIVO;
    }
};

/** Desliga o kiosk até alguém religar e sai do lock task agora. O app
 *  continua na frente — sair do app é decisão de quem está no aparelho. */
export const suspendKiosk = async (): Promise<void> => {
    await native().suspendKiosk?.();
};

export const resumeKiosk = async (): Promise<void> => {
    await native().resumeKiosk?.();
};

/** Remove o Device Owner e abre o desinstalador do Android (quem confirma é
 *  o diálogo do sistema — não há desinstalação silenciosa). */
export const uninstallApp = async (): Promise<void> => {
    await native().uninstallApp?.();
};

/** O app antigo (`com.tablettakeat`) ainda está instalado? null = não deu
 *  para saber (APK sem o método). */
export const isLegacyAppInstalled = async (): Promise<boolean | null> => {
    try {
        return (await native().isLegacyAppInstalled?.()) ?? null;
    } catch {
        return null;
    }
};

/** Abre o desinstalador do Android para o app antigo. */
export const uninstallLegacyApp = async (): Promise<void> => {
    await native().uninstallLegacyApp?.();
};
