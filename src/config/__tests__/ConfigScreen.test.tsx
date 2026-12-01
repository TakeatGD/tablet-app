// ABOUTME: Render da ConfigScreen — composition da tela oculta em abas
// (Operação · Ações · Testes): PasswordGate → unlocked, kiosk/watchdog,
// permissão de reabrir, app antigo, save e logs. configActions e as deps de
// device são mockadas; PasswordGate/ActionButton/OptionRow são reais.
// checkPassword usa o djb2 REAL, mas validando contra uma senha-dummy do
// teste (a senha oficial não vive no repo); o resto do AppConfig é o real.
jest.mock('../../utils/fileLogger');
jest.mock('../AppConfig', () => {
    const actual =
        jest.requireActual<typeof import('../AppConfig')>('../AppConfig');
    return {
        ...actual,
        checkPassword: (attempt: string) =>
            actual.checkPassword(attempt, actual.djb2('senha-dummy-de-teste')),
    };
});
jest.mock('../configActions', () => ({
    runExitKiosk: jest.fn(() => Promise.resolve('Kiosk encerrado.')),
    runSuspendKiosk: jest.fn(() => Promise.resolve('Kiosk desligado.')),
    runResumeKiosk: jest.fn(() => Promise.resolve('Kiosk ativo de novo.')),
    runSuspendWatchdog: jest.fn(() => Promise.resolve('Watchdog desligado.')),
    runResumeWatchdog: jest.fn(() =>
        Promise.resolve('Watchdog ativo de novo.')
    ),
    runUninstallApp: jest.fn(() => Promise.resolve('Desinstalador aberto.')),
    runUninstallLegacyApp: jest.fn(() =>
        Promise.resolve('Desinstalador do app antigo aberto.')
    ),
    runOpenRelaunchSettings: jest.fn(() =>
        Promise.resolve('Permissão aberta.')
    ),
}));
jest.mock('../../device/deviceInfo', () => ({
    readDeviceInfo: jest.fn(() => ({ model: 'SM-X230' })),
}));
jest.mock('../../device/relaunchPermission', () => ({
    ...jest.requireActual('../../device/relaunchPermission'),
    getRelaunchStatus: jest.fn(() => Promise.resolve(null)),
}));
jest.mock('../../device/kioskSuspension', () => ({
    getKioskState: jest.fn(() =>
        Promise.resolve({
            isDeviceOwner: false,
            inLockTask: false,
            suspended: false,
        })
    ),
    isLegacyAppInstalled: jest.fn(() => Promise.resolve(false)),
}));
jest.mock('../../device/watchdogSuspension', () => ({
    getWatchdogSuspension: jest.fn(() => Promise.resolve({ suspended: false })),
}));
// A seção tem suíte própria (src/update); aqui só a composição na aba.
jest.mock('../../update/AppUpdateSection', () => {
    const { Text } = jest.requireActual('react-native');
    return {
        AppUpdateSection: () => (
            <Text testID="app-update-section">Atualização do app</Text>
        ),
    };
});

import { Alert } from 'react-native';
import { render, screen, fireEvent, act } from '../../test-utils/renderHarness';
import React from 'react';
import { ConfigScreen } from '../ConfigScreen';
import { makeAppConfig } from '../../test-utils/makeAppConfig';
import {
    runOpenRelaunchSettings,
    runSuspendKiosk,
    runUninstallApp,
    runUninstallLegacyApp,
} from '../configActions';
import { readLatestLog } from '../../utils/fileLogger';
import { getRelaunchStatus } from '../../device/relaunchPermission';
import {
    getKioskState,
    isLegacyAppInstalled,
} from '../../device/kioskSuspension';
import { getWatchdogSuspension } from '../../device/watchdogSuspension';

const mockReadLatestLog = readLatestLog as jest.Mock;

const PASSWORD = 'senha-dummy-de-teste';

const baseProps = () => ({
    visible: true,
    config: makeAppConfig(),
    activeUrl: 'https://main.dhs1151rg8mt8.amplifyapp.com',
    onSave: jest.fn((): string[] => []),
    onClose: jest.fn(),
    onReloadWebView: jest.fn(),
});

const renderScreen = (over: Partial<ReturnType<typeof baseProps>> = {}) => {
    const props = { ...baseProps(), ...over };
    render(<ConfigScreen {...props} />);
    return props;
};

/** Passa pelo PasswordGate. */
const unlock = () => {
    fireEvent.changeText(screen.getByTestId('config-password'), PASSWORD);
    fireEvent.press(screen.getByTestId('config-password-ok'));
};

/** Troca de aba. */
const goTab = (key: 'operacao' | 'acoes' | 'testes') =>
    fireEvent.press(screen.getByTestId(`tab-${key}`));

describe('ConfigScreen', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (getKioskState as jest.Mock).mockResolvedValue({
            isDeviceOwner: false,
            inLockTask: false,
            suspended: false,
        });
        (getWatchdogSuspension as jest.Mock).mockResolvedValue({
            suspended: false,
        });
        (isLegacyAppInstalled as jest.Mock).mockResolvedValue(false);
        (getRelaunchStatus as jest.Mock).mockResolvedValue(null);
    });

    it('não visível → renderiza null', () => {
        renderScreen({ visible: false });
        expect(screen.queryByTestId('config-password')).toBeNull();
        expect(screen.queryByText('Configuração do tablet')).toBeNull();
    });

    it('visível começa travada no PasswordGate (conteúdo oculto)', () => {
        renderScreen();
        expect(screen.getByTestId('config-password')).toBeTruthy();
        expect(screen.queryByText('Configuração do tablet')).toBeNull();
    });

    it('senha correta destrava e mostra a aba Operação', () => {
        renderScreen();
        unlock();
        expect(screen.getByText('Configuração do tablet')).toBeTruthy();
        expect(screen.getByText('URL do front')).toBeTruthy();
        expect(screen.getByTestId('config-backend-url')).toBeTruthy();
    });

    it('aba Ações traz a seção de atualização do app', () => {
        renderScreen();
        unlock();
        expect(screen.queryByTestId('app-update-section')).toBeNull();
        goTab('acoes');
        expect(screen.getByTestId('app-update-section')).toBeTruthy();
    });

    describe('modo quiosque', () => {
        const modo = async () =>
            String(
                (await screen.findByTestId('config-kiosk-mode')).props.children
            );

        it('sem Device Owner e com watchdog → simulado', async () => {
            renderScreen();
            unlock();
            goTab('acoes');
            await act(async () => {
                await Promise.resolve();
            });
            expect(await modo()).toContain('simulado');
        });

        it('Device Owner → real', async () => {
            (getKioskState as jest.Mock).mockResolvedValue({
                isDeviceOwner: true,
                inLockTask: true,
                suspended: false,
            });
            renderScreen();
            unlock();
            goTab('acoes');
            await act(async () => {
                await Promise.resolve();
            });
            expect(await modo()).toContain('real');
        });

        it('kiosk desligado → desativado', async () => {
            (getKioskState as jest.Mock).mockResolvedValue({
                isDeviceOwner: true,
                inLockTask: false,
                suspended: true,
            });
            renderScreen();
            unlock();
            goTab('acoes');
            await act(async () => {
                await Promise.resolve();
            });
            expect(await modo()).toContain('desativado');
        });

        it('sem Device Owner e watchdog desligado → desativado', async () => {
            (getWatchdogSuspension as jest.Mock).mockResolvedValue({
                suspended: true,
            });
            renderScreen();
            unlock();
            goTab('acoes');
            await act(async () => {
                await Promise.resolve();
            });
            expect(await modo()).toContain('watchdog desligado');
        });
    });

    it('desligar o kiosk pede confirmação e desliga sem prazo', async () => {
        const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        renderScreen();
        unlock();
        goTab('acoes');
        fireEvent.press(screen.getAllByTestId('opt-desativado')[0]);
        expect(spy).toHaveBeenCalledWith(
            'Desligar o kiosk',
            expect.any(String),
            expect.any(Array)
        );
        const buttons = spy.mock.calls[0][2] as {
            text: string;
            onPress?: () => void;
        }[];
        await act(async () => {
            buttons.find((b) => b.text?.startsWith('Desligar'))?.onPress?.();
            await Promise.resolve();
        });
        // Sem argumento de prazo: desligado fica desligado até religarem.
        expect(runSuspendKiosk).toHaveBeenCalledWith();
        spy.mockRestore();
    });

    it('Android 10+ sem isenção: mostra BLOQUEADO e o botão leva à permissão', async () => {
        (getRelaunchStatus as jest.Mock).mockResolvedValue({
            allowed: false,
            via: 'none',
            sdkInt: 36,
        });
        renderScreen();
        unlock();
        goTab('acoes');
        expect(
            (await screen.findByTestId('config-relaunch-status')).props.children
        ).toBe('BLOQUEADO');
        await act(async () => {
            fireEvent.press(screen.getByTestId('config-relaunch-permission'));
            await Promise.resolve();
        });
        expect(runOpenRelaunchSettings).toHaveBeenCalledTimes(1);
    });

    it('com isenção: mostra por onde passa e não oferece o botão', async () => {
        (getRelaunchStatus as jest.Mock).mockResolvedValue({
            allowed: true,
            via: 'overlay',
            sdkInt: 36,
        });
        renderScreen();
        unlock();
        goTab('acoes');
        expect(
            (await screen.findByTestId('config-relaunch-status')).props.children
        ).toBe('liberado (Sobrepor a outros apps)');
        expect(screen.queryByTestId('config-relaunch-permission')).toBeNull();
    });

    it('app antigo instalado: avisa e oferece a desinstalação', async () => {
        (isLegacyAppInstalled as jest.Mock).mockResolvedValue(true);
        renderScreen();
        unlock();
        goTab('acoes');
        expect(await screen.findByTestId('config-legacy-app')).toBeTruthy();
        await act(async () => {
            fireEvent.press(screen.getByTestId('config-uninstall-legacy'));
            await Promise.resolve();
        });
        expect(runUninstallLegacyApp).toHaveBeenCalledTimes(1);
    });

    it('sem o app antigo: nem aviso nem botão', async () => {
        renderScreen();
        unlock();
        goTab('acoes');
        await act(async () => {
            await Promise.resolve();
        });
        expect(screen.queryByTestId('config-legacy-app')).toBeNull();
        expect(screen.queryByTestId('config-uninstall-legacy')).toBeNull();
    });

    // Enquanto o app for Device Owner o Android RECUSA a desinstalação.
    it('Desinstalar App pede confirmação e chama runUninstallApp', async () => {
        const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        renderScreen();
        unlock();
        goTab('acoes');
        fireEvent.press(screen.getByTestId('config-uninstall-app'));
        expect(spy).toHaveBeenCalledWith(
            'Desinstalar App',
            expect.any(String),
            expect.any(Array)
        );
        const buttons = spy.mock.calls[0][2] as {
            text: string;
            onPress?: () => void;
        }[];
        await act(async () => {
            buttons.find((b) => b.text === 'Desinstalar')?.onPress?.();
            await Promise.resolve();
        });
        expect(runUninstallApp).toHaveBeenCalledTimes(1);
        spy.mockRestore();
    });

    it('"Salvar sem sair" → salva e a tela continua aberta', () => {
        const props = renderScreen();
        unlock();
        fireEvent.changeText(
            screen.getByTestId('config-backend-url'),
            'http://localhost:3333'
        );
        fireEvent.press(screen.getByTestId('config-save-stay'));
        expect(props.onSave).toHaveBeenCalledWith(
            expect.objectContaining({ backendUrl: 'http://localhost:3333' })
        );
        expect(props.onClose).not.toHaveBeenCalled();
        expect(screen.getByText('Salvo e aplicado.')).toBeTruthy();
    });

    it('"Salvar e aplicar" → onSave(draft) e onClose', () => {
        const cfg = makeAppConfig({ urlPreset: 'local' });
        const props = renderScreen({ config: cfg });
        unlock();
        fireEvent.press(screen.getByTestId('config-save'));
        expect(props.onSave).toHaveBeenCalledWith(cfg);
        expect(props.onClose).toHaveBeenCalledTimes(1);
    });

    it('save com aviso → aviso visível, tela ABERTA e destravada', () => {
        const props = renderScreen({
            onSave: jest.fn(() => ['troca RECUSADA']),
        });
        unlock();
        fireEvent.press(screen.getByTestId('config-save'));
        expect(props.onClose).not.toHaveBeenCalled();
        expect(screen.getByText(/RECUSADA/)).toBeTruthy();
        expect(screen.queryByTestId('config-password')).toBeNull();
    });

    it('config prop mudando com a tela aberta NÃO re-tranca', () => {
        const props = {
            ...baseProps(),
            onSave: jest.fn(() => ['RECUSADA']),
        };
        const view = render(<ConfigScreen {...props} />);
        unlock();
        fireEvent.press(screen.getByTestId('config-save'));
        view.rerender(
            <ConfigScreen
                {...props}
                config={makeAppConfig({ urlPreset: 'local' })}
            />
        );
        expect(screen.queryByTestId('config-password')).toBeNull();
        expect(screen.getByText(/RECUSADA/)).toBeTruthy();
    });

    it('Reload WebView (aba Testes) → chama onReloadWebView e reporta o disparo', () => {
        const props = renderScreen();
        unlock();
        goTab('testes');
        fireEvent.press(screen.getByText('Reload WebView'));
        expect(props.onReloadWebView).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Reload disparado.')).toBeTruthy();
    });

    it('Ver logs (aba Testes) → readLatestLog exibe o texto no box, mais recente PRIMEIRO', async () => {
        mockReadLatestLog.mockResolvedValueOnce(
            'app-20261201.txt (últimas 100 linhas)\n\nantiga\nmeio\nrecente'
        );
        renderScreen();
        unlock();
        goTab('testes');
        await act(async () => {
            fireEvent.press(screen.getByText('Ver logs'));
            await Promise.resolve();
        });
        const box = screen.getByText(/mais recente primeiro/);
        const texto = String(box.props.children);
        expect(texto.indexOf('recente')).toBeLessThan(texto.indexOf('antiga'));
        expect(texto).toContain('app-20261201.txt');
    });

    it('Ver logs sem arquivo → mostra o "(sem logs)" cru', async () => {
        mockReadLatestLog.mockResolvedValueOnce('(sem logs)');
        renderScreen();
        unlock();
        goTab('testes');
        await act(async () => {
            fireEvent.press(screen.getByText('Ver logs'));
            await Promise.resolve();
        });
        expect(screen.getByText('(sem logs)')).toBeTruthy();
    });

    it('Logs completos (aba Testes) abre a subtela ao lado do Ver logs', async () => {
        renderScreen();
        unlock();
        goTab('testes');
        expect(screen.getByText('Ver logs')).toBeTruthy();
        await act(async () => {
            fireEvent.press(screen.getByTestId('config-full-logs'));
            await Promise.resolve();
        });
        expect(screen.getAllByText('Logs completos')).toHaveLength(2);
        expect(screen.getByTestId('logs-list')).toBeTruthy();
        await act(async () => {
            fireEvent.press(screen.getByTestId('logs-close'));
            await Promise.resolve();
        });
        expect(screen.queryByTestId('logs-list')).toBeNull();
    });

    it('URL custom → revela o campo de URL e edita o draft', () => {
        renderScreen({ config: makeAppConfig({ urlPreset: 'prod' }) });
        unlock();
        expect(screen.queryByTestId('config-custom-url')).toBeNull();
        fireEvent.press(screen.getByTestId('opt-custom'));
        const field = screen.getByTestId('config-custom-url');
        fireEvent.changeText(field, 'https://exemplo.dev');
        expect(screen.getByTestId('config-custom-url').props.value).toBe(
            'https://exemplo.dev'
        );
    });
});
