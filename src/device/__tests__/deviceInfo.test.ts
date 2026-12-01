// ABOUTME: Testes de readDeviceInfo (device/deviceInfo) — parsing
// defensivo de Platform.constants no Android; fora do Android e sem Model
// cai em UNKNOWN_DEVICE.
jest.mock('react-native', () => ({
    Platform: { OS: 'ios', constants: {} },
}));

import { Platform } from 'react-native';
import { readDeviceInfo, UNKNOWN_DEVICE } from '../deviceInfo';

type MutablePlatform = { OS: string; constants: unknown };
const plat = Platform as unknown as MutablePlatform;

beforeEach(() => {
    plat.OS = 'ios';
    plat.constants = {};
});

const K2_CONSTANTS = {
    Model: 'K2',
    Brand: 'SUNMI',
    Manufacturer: 'SUNMI',
    Fingerprint: 'SUNMI/K2/K2:7.1.1/NMF26F/1234:user/release-keys',
    Version: 25,
};

describe('readDeviceInfo', () => {
    it('fora do Android (OS ≠ android) → UNKNOWN_DEVICE', () => {
        plat.OS = 'ios';
        expect(readDeviceInfo()).toEqual(UNKNOWN_DEVICE);
    });

    it('Android com identidade completa → DeviceInfo do K2', () => {
        plat.OS = 'android';
        plat.constants = K2_CONSTANTS;
        expect(readDeviceInfo()).toEqual({
            model: 'K2',
            brand: 'SUNMI',
            manufacturer: 'SUNMI',
            fingerprint: 'SUNMI/K2/K2:7.1.1/NMF26F/1234:user/release-keys',
            apiLevel: 25,
            isAndroidDevice: true,
        });
    });

    it('Android sem Model mas com Brand → device REAL (fail-closed)', () => {
        // ROM que perdeu só o Model NÃO pode cair no perfil emulador: os
        // drivers mock de lá aprovam venda sem cobrar (achado 10/0804).
        plat.OS = 'android';
        plat.constants = { Brand: 'SUNMI', Version: 25 };
        expect(readDeviceInfo()).toEqual({
            model: '',
            brand: 'SUNMI',
            manufacturer: '',
            fingerprint: '',
            apiLevel: 25,
            isAndroidDevice: true,
        });
    });

    it('Android com identidade TODA ilegível → UNKNOWN_DEVICE (jest/dev)', () => {
        plat.OS = 'android';
        plat.constants = { Model: '' };
        expect(readDeviceInfo()).toEqual(UNKNOWN_DEVICE);
    });

    it('Android com constants ausente (?? {}) → UNKNOWN_DEVICE', () => {
        plat.OS = 'android';
        plat.constants = undefined;
        expect(readDeviceInfo()).toEqual(UNKNOWN_DEVICE);
    });

    it('campos não-string viram "" e Version não-number vira 0', () => {
        plat.OS = 'android';
        plat.constants = {
            Model: 'K2',
            Brand: 123,
            Manufacturer: null,
            Fingerprint: undefined,
            Version: '25',
        };
        expect(readDeviceInfo()).toEqual({
            model: 'K2',
            brand: '',
            manufacturer: '',
            fingerprint: '',
            apiLevel: 0,
            isAndroidDevice: true,
        });
    });

    it('Model presente sem os demais → só o model preenchido, apiLevel 0', () => {
        plat.OS = 'android';
        plat.constants = { Model: 'TB-X606F' };
        expect(readDeviceInfo()).toEqual({
            model: 'TB-X606F',
            brand: '',
            manufacturer: '',
            fingerprint: '',
            apiLevel: 0,
            isAndroidDevice: true,
        });
    });
});
