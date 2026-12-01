// ABOUTME: Wrapper tipado do KioskModule nativo — sair do lock task e
// desprovisionar (Device Owner, 1.3) sem espalhar NativeModules cru pela UI.
import { NativeModules } from 'react-native';

interface KioskNative {
    exitKiosk(): Promise<void>;
    clearDeviceOwner(): Promise<void>;
}

/** Libera o dispositivo do lock task (kiosk). Lança se o módulo nativo
 *  recusar (ex.: app não é Device Owner). */
export const exitKiosk = (): Promise<void> =>
    (NativeModules.KioskModule as KioskNative).exitKiosk();

/** Remove o app como Device Owner — desprovisiona o aparelho. O nativo
 *  encerra o lock task antes. Lança se o app não for DO.
 *
 *  Diferente do `exitKiosk`, isto NÃO é reversível pela UI: reativar exige
 *  adb (`dpm set-device-owner`) num aparelho sem conta Google. */
export const clearDeviceOwner = (): Promise<void> =>
    (NativeModules.KioskModule as KioskNative).clearDeviceOwner();
