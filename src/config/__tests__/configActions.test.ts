// ABOUTME: Testes das orquestrações da tela oculta (configActions.ts) —
// kiosk, watchdog, Device Owner e app antigo. Deps (kiosk/suspensões) são
// mockadas; errMessage/errProp são reais.

// --- mocks de módulo (factories: nunca carregam o real, que puxa nativo) ---
jest.mock('../../device/kiosk', () => ({
    exitKiosk: jest.fn(() => Promise.resolve()),
    clearDeviceOwner: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../device/watchdogSuspension', () => ({
    suspendWatchdog: jest.fn(() => Promise.resolve({ suspended: true })),
    resumeWatchdog: jest.fn(() => Promise.resolve({ suspended: false })),
}));
jest.mock('../../device/kioskSuspension', () => ({
    suspendKiosk: jest.fn(() => Promise.resolve()),
    resumeKiosk: jest.fn(() => Promise.resolve()),
    uninstallApp: jest.fn(() => Promise.resolve()),
    uninstallLegacyApp: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../utils/fileLogger');
jest.mock('react-native-fs', () => ({ DocumentDirectoryPath: '/docs' }));

import { clearDeviceOwner, exitKiosk } from '../../device/kiosk';
import { suspendKiosk, uninstallLegacyApp } from '../../device/kioskSuspension';
import { suspendWatchdog } from '../../device/watchdogSuspension';
import { logInfo } from '../../utils/fileLogger';
import {
    runClearDeviceOwner,
    runExitKiosk,
    runSuspendKiosk,
    runSuspendWatchdog,
    runUninstallLegacyApp,
} from '../configActions';

const mock = (fn: unknown): jest.Mock => fn as jest.Mock;

beforeEach(() => {
    jest.clearAllMocks();
    mock(exitKiosk).mockResolvedValue(undefined);
    mock(clearDeviceOwner).mockResolvedValue(undefined);
    // clearAllMocks limpa as CHAMADAS, não a implementação — sem isto o
    // mockResolvedValue de um teste vaza para os seguintes.
    mock(suspendWatchdog).mockResolvedValue({ suspended: true });
    mock(suspendKiosk).mockResolvedValue(undefined);
    mock(uninstallLegacyApp).mockResolvedValue(undefined);
});

describe('runExitKiosk', () => {
    it('sucesso encerra o kiosk e registra', async () => {
        const msg = await runExitKiosk();
        expect(exitKiosk).toHaveBeenCalledTimes(1);
        expect(msg).toBe('Kiosk encerrado.');
        expect(logInfo).toHaveBeenCalledWith(
            'config',
            'kiosk encerrado pela tela de config'
        );
    });

    it('falha vira "Sair do kiosk falhou: …"', async () => {
        mock(exitKiosk).mockRejectedValue(new Error('não é device owner'));
        await expect(runExitKiosk()).rejects.toThrow(
            'Sair do kiosk falhou: não é device owner'
        );
    });
});

// As duas proteções são INTERRUPTOR, não temporizador: nada de prazo para o
// nativo, e a mensagem não pode prometer um religar automático que não vem.
describe('desligar as proteções (sem prazo)', () => {
    it('watchdog: chama o nativo sem prazo e avisa que não volta sozinho', async () => {
        const msg = await runSuspendWatchdog();
        expect(suspendWatchdog).toHaveBeenCalledWith();
        expect(msg).toContain('até religarem aqui');
        expect(msg).not.toMatch(/\bmin\b/);
    });

    it('watchdog: se o nativo não confirmou, falha em vez de mentir', async () => {
        mock(suspendWatchdog).mockResolvedValue({ suspended: false });
        await expect(runSuspendWatchdog()).rejects.toThrow(
            'Não consegui desligar o watchdog'
        );
    });

    it('kiosk: chama o nativo sem prazo e avisa que não volta sozinho', async () => {
        const msg = await runSuspendKiosk();
        expect(suspendKiosk).toHaveBeenCalledWith();
        expect(msg).toContain('até religarem aqui');
        expect(msg).not.toMatch(/\bmin\b/);
    });
});

describe('runClearDeviceOwner', () => {
    it('sucesso desprovisiona e registra', async () => {
        const msg = await runClearDeviceOwner();
        expect(clearDeviceOwner).toHaveBeenCalledTimes(1);
        expect(msg).toContain('Device Owner removido');
        expect(logInfo).toHaveBeenCalledWith(
            'config',
            'device owner removido pela tela de config'
        );
    });

    it('a mensagem diz como reativar (só por adb, sem conta Google)', async () => {
        const msg = await runClearDeviceOwner();
        expect(msg).toContain('dpm set-device-owner');
        expect(msg).toContain('sem conta Google');
    });

    it('falha vira "Remover Device Owner falhou: …"', async () => {
        mock(clearDeviceOwner).mockRejectedValue(
            new Error('não é device owner')
        );
        await expect(runClearDeviceOwner()).rejects.toThrow(
            'Remover Device Owner falhou: não é device owner'
        );
    });

    it('não encosta no exitKiosk — quem encerra o lock task é o nativo', async () => {
        await runClearDeviceOwner();
        expect(exitKiosk).not.toHaveBeenCalled();
    });
});

describe('runUninstallLegacyApp', () => {
    it('abre o desinstalador do app antigo e registra', async () => {
        const msg = await runUninstallLegacyApp();
        expect(uninstallLegacyApp).toHaveBeenCalledTimes(1);
        expect(msg).toMatch(/app antigo/);
        expect(logInfo).toHaveBeenCalledWith(
            'config',
            expect.stringContaining('app antigo')
        );
    });

    it('falha vira "Desinstalar o app antigo falhou: …"', async () => {
        mock(uninstallLegacyApp).mockRejectedValueOnce(
            new Error('O app antigo não está instalado')
        );
        await expect(runUninstallLegacyApp()).rejects.toThrow(
            'Desinstalar o app antigo falhou: O app antigo não está instalado'
        );
    });
});
