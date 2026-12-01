import { NativeModules } from 'react-native';
import {
    describeRelaunch,
    getRelaunchStatus,
    openRelaunchSettings,
} from '../relaunchPermission';

const setNative = (mod: Record<string, unknown> | undefined) => {
    (NativeModules as Record<string, unknown>).TotemWatchdog = mod;
};

describe('relaunchPermission', () => {
    afterEach(() => setNative(undefined));

    it('repassa o estado do nativo', async () => {
        const status = { allowed: false, via: 'none', sdkInt: 36 };
        setNative({
            getRelaunchStatus: jest.fn(() => Promise.resolve(status)),
        });
        await expect(getRelaunchStatus()).resolves.toEqual(status);
    });

    it('sem resposta do nativo devolve null em vez de afirmar um estado', async () => {
        setNative({
            getRelaunchStatus: jest.fn(() => Promise.reject(new Error('x'))),
        });
        await expect(getRelaunchStatus()).resolves.toBeNull();
        setNative({});
        await expect(getRelaunchStatus()).resolves.toBeNull();
        setNative(undefined);
        await expect(getRelaunchStatus()).resolves.toBeNull();
    });

    it('abre a tela da permissão pelo nativo', async () => {
        const open = jest.fn(() => Promise.resolve(true));
        setNative({ openRelaunchSettings: open });
        await openRelaunchSettings();
        expect(open).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['unrestricted', 'liberado (Android anterior ao 10)'],
        ['device_owner', 'liberado (Device Owner)'],
        ['overlay', 'liberado (Sobrepor a outros apps)'],
        ['none', 'BLOQUEADO'],
    ] as const)('descreve %s', (via, text) => {
        expect(
            describeRelaunch({ allowed: via !== 'none', via, sdkInt: 30 })
        ).toBe(text);
    });
});
