// ABOUTME: Identidade do hardware lida de Platform.constants (Android) —
// insumo puro para a seleção de perfil de device em profiles.ts.
import { Platform } from 'react-native';

export interface DeviceInfo {
    /** ro.product.model — ex.: 'K2' no Sunmi K2 real. */
    model: string;
    /** ro.product.brand — ex.: 'SUNMI'. */
    brand: string;
    manufacturer: string;
    /** ro.build.fingerprint — emuladores carregam 'generic'/'sdk_gphone'. */
    fingerprint: string;
    /** API level (Build.VERSION.SDK_INT) — ex.: 25 no K2; 0 = desconhecido. */
    apiLevel: number;
    /** false quando Platform.constants não expõe os campos Android
     *  (jest/ambiente não-Android) — cai no perfil de emulador/dev. */
    isAndroidDevice: boolean;
}

export const UNKNOWN_DEVICE: DeviceInfo = {
    model: '',
    brand: '',
    manufacturer: '',
    fingerprint: '',
    apiLevel: 0,
    isAndroidDevice: false,
};

/** Lê a identidade do device de Platform.constants, defensivamente:
 *  qualquer campo ausente vira string vazia; fora do Android (jest) o
 *  resultado é UNKNOWN_DEVICE. */
export const readDeviceInfo = (): DeviceInfo => {
    if (Platform.OS !== 'android') {
        return UNKNOWN_DEVICE;
    }
    const constants = (Platform.constants ?? {}) as Record<string, unknown>;
    const str = (key: string): string =>
        typeof constants[key] === 'string' ? (constants[key] as string) : '';
    const model = str('Model');
    const brand = str('Brand');
    const manufacturer = str('Manufacturer');
    const fingerprint = str('Fingerprint');
    if (!model && !brand && !manufacturer && !fingerprint) {
        // NADA legível = jest/ambiente sem os constants do Android. Um
        // device REAL que perdeu só parte da identidade (ROM capada) NÃO
        // cai aqui: contá-lo como "não-Android" o mandava pro perfil
        // emulador, cujos drivers mock aprovam venda sem cobrar
        // (fail-open no caminho do dinheiro).
        return UNKNOWN_DEVICE;
    }
    return {
        model,
        brand,
        manufacturer,
        fingerprint,
        apiLevel: typeof constants.Version === 'number' ? constants.Version : 0,
        isAndroidDevice: true,
    };
};
