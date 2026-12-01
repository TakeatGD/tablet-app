// ABOUTME: Testes dos wrappers de kiosk (device/kiosk) — exitKiosk e
// clearDeviceOwner delegam ao KioskModule nativo e propagam a recusa
// (ex.: app não é Device Owner).
let mockNM: import('../../test-utils/fakeNativeModules').FakeNativeModules;

jest.mock('react-native', () => {
    const {
        installNativeModules,
    } = require('../../test-utils/fakeNativeModules');
    mockNM = installNativeModules();
    return mockNM.reactNativeMock;
});

import { NativeModules } from 'react-native';
import { clearDeviceOwner, exitKiosk } from '../kiosk';

const exitMock = (): jest.Mock =>
    NativeModules.KioskModule.exitKiosk as jest.Mock;

const clearMock = (): jest.Mock =>
    NativeModules.KioskModule.clearDeviceOwner as jest.Mock;

afterEach(() => jest.clearAllMocks());

describe('exitKiosk', () => {
    it('delega para KioskModule.exitKiosk e resolve', async () => {
        await expect(exitKiosk()).resolves.toBeUndefined();
        expect(exitMock()).toHaveBeenCalledTimes(1);
    });

    it('propaga a recusa do nativo (app não é Device Owner)', async () => {
        const err = new Error('not device owner');
        exitMock().mockRejectedValueOnce(err);
        await expect(exitKiosk()).rejects.toBe(err);
    });

    it('devolve a MESMA promise do módulo nativo (wrapper fino)', () => {
        const promise = Promise.resolve();
        exitMock().mockReturnValueOnce(promise);
        expect(exitKiosk()).toBe(promise);
    });
});

describe('clearDeviceOwner', () => {
    it('delega para KioskModule.clearDeviceOwner e resolve', async () => {
        await expect(clearDeviceOwner()).resolves.toBeUndefined();
        expect(clearMock()).toHaveBeenCalledTimes(1);
    });

    it('propaga a recusa do nativo (app não é Device Owner)', async () => {
        const err = new Error('not device owner');
        clearMock().mockRejectedValueOnce(err);
        await expect(clearDeviceOwner()).rejects.toBe(err);
    });

    it('devolve a MESMA promise do módulo nativo (wrapper fino)', () => {
        const promise = Promise.resolve();
        clearMock().mockReturnValueOnce(promise);
        expect(clearDeviceOwner()).toBe(promise);
    });

    it('não encosta no exitKiosk (são ações distintas)', async () => {
        await clearDeviceOwner();
        expect(exitMock()).not.toHaveBeenCalled();
    });
});
