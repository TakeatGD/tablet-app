// ABOUTME: Seção "Atualização do app" da tela oculta — instalada,
// verificar (disponível × atualizado × erro), bloqueio com o motivo e o
// fluxo de "Baixar e instalar" com confirmação e progresso. O serviço é
// mockado; o que se testa é o estado de tela.
jest.mock('../../utils/fileLogger');
jest.mock('react-native-fs', () => ({ DocumentDirectoryPath: '/docs' }));
jest.mock('../appUpdate', () => ({
    checkForUpdate: jest.fn(),
    downloadAndInstall: jest.fn(),
    getInstalledVersionCode: jest.fn(() => 15999),
    getUpdateBlockReason: jest.fn(() => Promise.resolve(null)),
    getInstallState: jest.fn(() => Promise.resolve(null)),
    openInstallSourceSettings: jest.fn(() => Promise.resolve()),
    describeSilentUpdate:
        jest.requireActual('../appUpdate').describeSilentUpdate,
}));

import '@testing-library/react-native/extend-expect';
import React from 'react';
import { Alert, AlertButton } from 'react-native';
import { APP_VERSION } from '../../config';
import { act, fireEvent, render, screen } from '../../test-utils/renderHarness';
import {
    checkForUpdate,
    downloadAndInstall,
    getInstallState,
    getUpdateBlockReason,
    InstallCallbacks,
    openInstallSourceSettings,
} from '../appUpdate';
import { AppUpdateSection, formatBytes } from '../AppUpdateSection';

const checkMock = checkForUpdate as jest.Mock;
const installMock = downloadAndInstall as jest.Mock;
const blockMock = getUpdateBlockReason as jest.Mock;

const AVAILABLE = {
    available: true,
    latest: {
        versionName: '0.1.0-rc16',
        versionCode: 16999,
        sha256: 'a'.repeat(64),
        size: 31 * 1024 * 1024,
        notes: 'corrige impressão',
    },
    downloadUrl: 'https://s3.test/x.apk',
};

const flush = () => act(async () => {});

const pressCheck = async () => {
    fireEvent.press(screen.getByTestId('update-check'));
    await flush();
};

/** Aperta "Instalar" no Alert de confirmação. */
const confirmAlert = async () => {
    const buttons = (Alert.alert as jest.Mock).mock
        .calls[0][2] as AlertButton[];
    await act(async () => {
        buttons.find((b) => b.text === 'Instalar')?.onPress?.();
    });
};

describe('AppUpdateSection', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        blockMock.mockResolvedValue(null);
    });

    it('mostra a versão instalada com o versionCode', () => {
        render(<AppUpdateSection />);
        expect(screen.getByTestId('update-installed')).toHaveTextContent(
            `Instalada: ${APP_VERSION} (versionCode 15999)`
        );
        expect(screen.queryByTestId('update-install')).toBeNull();
    });

    it('atualizado → "Está atualizado." sem botão de instalar', async () => {
        checkMock.mockResolvedValue({
            available: false,
            latest: null,
            downloadUrl: null,
        });
        render(<AppUpdateSection />);
        await pressCheck();
        expect(screen.getByTestId('update-current')).toBeTruthy();
        expect(screen.queryByTestId('update-install')).toBeNull();
    });

    it('disponível → versão, versionCode, tamanho e notas', async () => {
        checkMock.mockResolvedValue(AVAILABLE);
        render(<AppUpdateSection />);
        await pressCheck();
        const text = screen.getByTestId('update-available');
        expect(text).toHaveTextContent(/0\.1\.0-rc16/);
        expect(text).toHaveTextContent(/16999/);
        expect(text).toHaveTextContent(/31,0 MB/);
        expect(text).toHaveTextContent(/corrige impressão/);
        expect(screen.getByTestId('update-install')).toBeTruthy();
    });

    it('erro da verificação aparece na tela', async () => {
        checkMock.mockRejectedValue(new Error('backend respondeu 404'));
        render(<AppUpdateSection />);
        await pressCheck();
        expect(screen.getByTestId('update-message')).toHaveTextContent(
            'Verificação falhou: backend respondeu 404'
        );
    });

    it('bloqueado (watchdog sem DO) mostra o motivo e não abre a confirmação', async () => {
        checkMock.mockResolvedValue(AVAILABLE);
        render(<AppUpdateSection />);
        await pressCheck();
        blockMock.mockResolvedValue(
            'Watchdog ativo: sem Device Owner a confirmação do Android ficaria atrás do app.'
        );
        fireEvent.press(screen.getByTestId('update-install'));
        await flush();
        expect(screen.getByTestId('update-message')).toHaveTextContent(
            /Watchdog ativo/
        );
        expect(Alert.alert).not.toHaveBeenCalled();
        expect(installMock).not.toHaveBeenCalled();
    });

    it('confirma → progresso → aguardando a confirmação do Android', async () => {
        checkMock.mockResolvedValue(AVAILABLE);
        let resolveInstall: (v: string) => void = () => undefined;
        let callbacks: InstallCallbacks = {};
        installMock.mockImplementation(
            (_check: unknown, cb: InstallCallbacks) => {
                callbacks = cb;
                return new Promise((resolve) => {
                    resolveInstall = resolve;
                });
            }
        );
        render(<AppUpdateSection />);
        await pressCheck();
        fireEvent.press(screen.getByTestId('update-install'));
        await flush();
        await confirmAlert();
        expect(installMock).toHaveBeenCalledWith(AVAILABLE, expect.anything());

        await act(async () => {
            callbacks.onProgress?.({
                received: 15.5 * 1024 * 1024,
                total: 31 * 1024 * 1024,
            });
        });
        expect(screen.getByTestId('update-progress')).toHaveTextContent(
            'Baixando… 50% (15,5 MB de 31,0 MB)'
        );

        await act(async () => resolveInstall('pending_user_action'));
        expect(screen.getByTestId('update-message')).toHaveTextContent(
            /Confirme a instalação na tela do Android/
        );
        expect(screen.queryByTestId('update-progress')).toBeNull();
    });

    it('falha do download/instalação aparece na tela', async () => {
        checkMock.mockResolvedValue(AVAILABLE);
        installMock.mockRejectedValue(
            new Error('APK assinado com certificado diferente do instalado')
        );
        render(<AppUpdateSection />);
        await pressCheck();
        fireEvent.press(screen.getByTestId('update-install'));
        await flush();
        await confirmAlert();
        expect(screen.getByTestId('update-message')).toHaveTextContent(
            /Atualização falhou: APK assinado com certificado diferente/
        );
    });

    it('cancelar no Alert não baixa nada', async () => {
        checkMock.mockResolvedValue(AVAILABLE);
        render(<AppUpdateSection />);
        await pressCheck();
        fireEvent.press(screen.getByTestId('update-install'));
        await flush();
        expect(Alert.alert).toHaveBeenCalled();
        expect(installMock).not.toHaveBeenCalled();
    });
});

describe('formatBytes', () => {
    it('KB abaixo de 1 MB, MB com vírgula', () => {
        expect(formatBytes(512)).toBe('1 KB');
        expect(formatBytes(300 * 1024)).toBe('300 KB');
        expect(formatBytes(27.14 * 1024 * 1024)).toBe('27,1 MB');
        expect(formatBytes(-1)).toBe('?');
    });

    describe('atualiza sozinho', () => {
        const state = (over: Record<string, unknown>) => ({
            isDeviceOwner: false,
            canRequestPackageInstalls: true,
            versionCode: 15999,
            sdkInt: 36,
            targetSdk: 34,
            ...over,
        });

        it('Android 16 com permissão e targetSdk 34 → sim, sem botão', async () => {
            (getInstallState as jest.Mock).mockResolvedValue(state({}));
            render(<AppUpdateSection />);
            await flush();
            expect(screen.getByTestId('update-silent')).toHaveTextContent(
                /sim \(sem confirmação\)/
            );
            expect(
                screen.queryByTestId('update-install-permission')
            ).toBeNull();
        });

        it('sem "instalar desta fonte" → não, e o botão abre o ajuste', async () => {
            (getInstallState as jest.Mock).mockResolvedValue(
                state({ canRequestPackageInstalls: false })
            );
            render(<AppUpdateSection />);
            await flush();
            expect(screen.getByTestId('update-silent')).toHaveTextContent(
                /instalar apps desta fonte/
            );
            fireEvent.press(screen.getByTestId('update-install-permission'));
            await flush();
            expect(openInstallSourceSettings).toHaveBeenCalledTimes(1);
        });
    });
});
