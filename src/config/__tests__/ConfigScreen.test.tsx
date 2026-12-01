// ABOUTME: Render da ConfigScreen (Onda 3, RENDER) — composition da tela
// oculta em abas (Operação · Ações · Rig): PasswordGate → unlocked, troca de
// driver, aviso da lib simulada, Alert de estorno/kiosk e validação do
// terminal no save. configActions e as deps de device/bridge são mockadas;
// PasswordGate/ActionButton/OptionRow são reais. checkPassword usa o djb2
// REAL, mas validando contra uma senha-dummy do teste (a senha oficial não
// vive no repo — P1 09/09); o resto do AppConfig é o módulo real.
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
    runPrintTest: jest.fn(() => Promise.resolve('impresso')),
    runNfceTest: jest.fn(() => Promise.resolve('nfce ok')),
    runTefAdmin: jest.fn(() => Promise.resolve('admin ok')),
    listDeadLetterCount: jest.fn(() => Promise.resolve(0)),
    runTefAdminReply: jest.fn(() => Promise.resolve()),
    runTefAdminAbort: jest.fn(() => Promise.resolve()),
    runReprint: jest.fn(() => Promise.resolve('reimpresso')),
    runExitKiosk: jest.fn(() => Promise.resolve('Kiosk encerrado.')),
    runSuspendKiosk: jest.fn(() => Promise.resolve('Kiosk desligado.')),
    runResumeKiosk: jest.fn(() => Promise.resolve('Kiosk ativo de novo.')),
    runUninstallApp: jest.fn(() => Promise.resolve('Desinstalador aberto.')),
    runOpenRelaunchSettings: jest.fn(() =>
        Promise.resolve('Permissão aberta.')
    ),
    listRecentArchive: jest.fn(() => Promise.resolve([])),
    readTefLibVariant: jest.fn(() => Promise.resolve(null)),
    readPrinterPaper: jest.fn(() => Promise.resolve(null)),
}));
jest.mock('../../bridge/capabilities', () => ({
    getCapabilities: jest.fn(() => ({ print: true, pay: true })),
}));
jest.mock('../../device/deviceInfo', () => ({
    readDeviceInfo: jest.fn(() => ({ model: 'K2' })),
}));
jest.mock('../../device/profiles', () => ({
    // `defaults` faz parte do perfil desde sempre; passou a ser LIDO aqui
    // quando o resumo de provisionamento ganhou a linha "driver × perfil"
    // (05/09) — o mock sem ele derrubava a tela inteira.
    getDeviceProfile: jest.fn(() => ({
        name: 'test-profile',
        defaults: {
            printerDriver: 'sunmi-k2',
            printerWidth: 576,
            tefDriver: 'fiserv-sitef',
        },
    })),
}));
jest.mock('../../device/relaunchPermission', () => ({
    ...jest.requireActual('../../device/relaunchPermission'),
    getRelaunchStatus: jest.fn(() => Promise.resolve(null)),
}));
// Type-only no ConfigScreen, mas cortamos a cadeia RNFS por garantia.
jest.mock('../../printing/mock/MockPrinterDriver', () => ({}));
// A seção tem suíte própria (src/update); aqui só a composição na aba.
jest.mock('../../update/AppUpdateSection', () => {
    const { Text } = jest.requireActual('react-native');
    return {
        AppUpdateSection: () => (
            <Text testID="app-update-section">Atualização do app</Text>
        ),
    };
});

import { Alert, StyleSheet } from 'react-native';
import { render, screen, fireEvent, act } from '../../test-utils/renderHarness';
import React from 'react';
import { ConfigScreen } from '../ConfigScreen';
import { TEF_LIB_VARIANT } from '../../config';
import {
    makeAppConfig,
    makeCompleteSitefConfig,
} from '../../test-utils/makeAppConfig';
import {
    listRecentArchive,
    runOpenRelaunchSettings,
    runSuspendKiosk,
    runUninstallApp,
    runNfceTest,
    runPrintTest,
    runReprint,
    runTefAdmin,
    readPrinterPaper,
    readTefLibVariant,
} from '../configActions';
import { readLatestLog } from '../../utils/fileLogger';
import { getRelaunchStatus } from '../../device/relaunchPermission';

const mockReadLatestLog = readLatestLog as jest.Mock;
const mockRunTefAdmin = runTefAdmin as jest.Mock;

const PASSWORD = 'senha-dummy-de-teste';

const baseProps = () => ({
    visible: true,
    config: makeAppConfig({ tefDriver: 'fiserv-sitef' }),
    activeUrl: 'https://auto.takeat.app',
    lastHello: null as string | null,
    // Contrato N2: onSave devolve os warnings de recusa ([] = aplicou tudo).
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
const goTab = (key: 'operacao' | 'acoes' | 'rig') =>
    fireEvent.press(screen.getByTestId(`tab-${key}`));

describe('ConfigScreen', () => {
    beforeEach(() => jest.clearAllMocks());

    it('não visível → renderiza null', () => {
        renderScreen({ visible: false });
        expect(screen.queryByTestId('config-password')).toBeNull();
        expect(screen.queryByText('Configuração do totem')).toBeNull();
    });

    it('visível começa travada no PasswordGate (conteúdo oculto)', () => {
        renderScreen();
        expect(screen.getByTestId('config-password')).toBeTruthy();
        expect(screen.queryByText('Configuração do totem')).toBeNull();
    });

    it('senha correta destrava e mostra a aba Operação', () => {
        renderScreen();
        unlock();
        expect(screen.getByText('Configuração do totem')).toBeTruthy();
        expect(screen.getByText('URL do webapp')).toBeTruthy();
    });

    // Desde o swap de 27/08 a constante real é 'producao': o aviso de
    // "não cobra de verdade" NÃO pode aparecer — ele existe justamente
    // para distinguir um APK que cobra de um que não cobra, e mostrá-lo
    // num APK de produção seria a mentira ao contrário.
    it('o aviso de lib simulada segue a VARIANTE embarcada', () => {
        renderScreen();
        unlock();
        const aviso = screen.queryByText(
            /Lib CliSiTef de HOMOLOGAÇÃO \(simulado\)/
        );
        // Deriva da constante em vez de cravar "não aparece": o aviso
        // existe para distinguir um APK que cobra de um que não cobra, e a
        // resposta certa MUDA com a lib embarcada. Cravado, este teste
        // quebrava toda vez que a Simulado voltasse para a bancada — que é
        // o que o mecanismo do §4.2 faz.
        if (TEF_LIB_VARIANT === 'simulado') {
            expect(aviso).toBeTruthy();
        } else {
            expect(aviso).toBeNull();
        }
    });

    // T-13: aviso, não trava — é com comExterna=0 que se faz o smoke da
    // lib de produção contra o SitDemo, e travar impediria o próprio teste
    // que decide o resto da migração.
    it('comExterna 0 avisa SÓ com a lib de produção embarcada', () => {
        renderScreen({
            config: makeAppConfig({
                tefDriver: 'fiserv-sitef',
                sitefComExterna: '0',
            }),
        });
        unlock();
        const aviso = screen.queryByText(
            /Lib de PRODUÇÃO com comunicação externa 0/
        );
        // Com a Simulado o `0` é o normal da bancada — avisar ali seria
        // ruído. A resposta certa muda com a variante embarcada.
        if (TEF_LIB_VARIANT === 'producao') {
            expect(aviso).toBeTruthy();
        } else {
            expect(aviso).toBeNull();
        }
    });

    it('comExterna 4 → sem o aviso', () => {
        renderScreen({
            config: makeAppConfig({
                tefDriver: 'fiserv-sitef',
                sitefComExterna: '4',
                sitefTlsToken: 'TOKEN-1',
            }),
        });
        unlock();
        expect(
            screen.queryByText(/Lib de PRODUÇÃO com comunicação externa 0/)
        ).toBeNull();
    });

    describe('largura informada pela impressora', () => {
        const paperText = async () => {
            renderScreen({ config: makeAppConfig({ printerWidth: 576 }) });
            unlock();
            await act(async () => {
                await Promise.resolve();
            });
            return screen.queryByTestId('config-printer-paper');
        };

        it('igual à escolhida → só informa', async () => {
            (readPrinterPaper as jest.Mock).mockResolvedValueOnce({
                widthDots: 576,
            });
            expect((await paperText())?.props.children).toEqual([
                'Impressora informa: ',
                '80 mm (576)',
                '.',
            ]);
        });

        it('K2 Mini em 576 → avisa que sai cortado e diz qual escolher', async () => {
            (readPrinterPaper as jest.Mock).mockResolvedValueOnce({
                widthDots: 384,
            });
            await paperText();
            expect(
                screen.getByText(/58 mm \(384\).*576.*cortado.*Escolha 384/s)
            ).toBeTruthy();
        });

        it('sem resposta → diz o motivo, não inventa largura', async () => {
            (readPrinterPaper as jest.Mock).mockResolvedValueOnce({
                widthDots: null,
                detail: 'serviço de impressão 6.4.1 não conferido',
            });
            await paperText();
            expect(
                screen.getByText(/não informou.*6\.4\.1 não conferido/)
            ).toBeTruthy();
        });

        it('driver que não sabe perguntar → nada na tela', async () => {
            expect(await paperText()).toBeNull();
        });
    });

    // T-14(b) — o mock module-level de `readTefLibVariant` é fixo em
    // `null`, então NENHUM dos testes renderizava o bloco da variante: as
    // três saídas (detected / indisponível / DIVERGEM) nunca eram
    // exercitadas, e o aviso do mismatch é o mais grave do sistema.
    it('Info mostra a variante que a LIB declarou', async () => {
        (readTefLibVariant as jest.Mock).mockResolvedValueOnce({
            detected: 'producao',
            declared: 'producao',
            mismatch: false,
            message: null,
        });
        renderScreen();
        unlock();
        goTab('rig');
        await act(async () => {
            await Promise.resolve();
        });
        expect(screen.getByText(/lib diz=/)).toBeTruthy();
    });

    it('mismatch entre a constante e a lib → NÃO OPERAR na tela', async () => {
        (readTefLibVariant as jest.Mock).mockResolvedValueOnce({
            detected: 'simulado',
            declared: 'producao',
            mismatch: true,
            message: 'CRÍTICO: ...',
        });
        renderScreen();
        unlock();
        goTab('rig');
        await act(async () => {
            await Promise.resolve();
        });
        expect(screen.getByText(/DIVERGEM — NÃO OPERAR/)).toBeTruthy();
    });

    it('lib que não respondeu → diz indisponível, não inventa', async () => {
        renderScreen();
        unlock();
        goTab('rig');
        await act(async () => {
            await Promise.resolve();
        });
        expect(screen.getByText(/\(indisponível\)/)).toBeTruthy();
    });

    // T-16: o wiring. O que cada linha significa está coberto em
    // provisioningSummary.test.ts; aqui só garantimos que o painel Info
    // renderiza o resumo e propaga o destaque de perigo.
    it('painel Info traz o resumo de provisionamento, com o perigo marcado', () => {
        renderScreen({
            config: makeAppConfig({
                tefDriver: 'fiserv-sitef',
                sitefSemPinpad: true,
            }),
        });
        unlock();
        goTab('rig');
        expect(screen.getByText('Provisionamento')).toBeTruthy();
        expect(
            screen.getByTestId('provisioning-pinpad').props.children.join('')
        ).toContain('⚠️');
    });

    it('troca de driver de impressora: mock → sunmi-k2 revela a nota AIDL', () => {
        renderScreen({ config: makeAppConfig({ printerDriver: 'mock' }) });
        unlock();
        fireEvent.press(screen.getByTestId('opt-sunmi-k2'));
        expect(screen.getByText(/Impressora embutida da série K/)).toBeTruthy();
    });

    it('troca TEF mock → fiserv-sitef revela os campos SiTef', () => {
        renderScreen({ config: makeAppConfig({ tefDriver: 'mock' }) });
        unlock();
        fireEvent.press(screen.getByTestId('opt-fiserv-sitef'));
        expect(
            screen.getByPlaceholderText('Endereço SiTef (IP[:porta])')
        ).toBeTruthy();
        expect(
            screen.getByPlaceholderText('Terminal (obrigatório)')
        ).toBeTruthy();
    });

    it('cenário mock aparece na aba Rig quando o driver TEF é mock', () => {
        renderScreen({ config: makeAppConfig({ tefDriver: 'mock' }) });
        unlock();
        // Não vaza pra Operação.
        expect(screen.queryByTestId('opt-negado')).toBeNull();
        goTab('rig');
        expect(screen.getByTestId('opt-negado')).toBeTruthy();
    });

    it('botão Estorno TEF (200) abre Alert de confirmação destrutiva', () => {
        const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        renderScreen();
        unlock();
        goTab('acoes');
        fireEvent.press(screen.getByTestId('config-tef-estorno'));
        expect(spy).toHaveBeenCalledWith(
            'Estorno TEF (200)',
            expect.stringContaining('CANCELAMENTO de venda'),
            expect.any(Array)
        );
        spy.mockRestore();
    });

    it('aba Ações traz a seção de atualização do app', () => {
        renderScreen();
        unlock();
        expect(screen.queryByTestId('app-update-section')).toBeNull();
        goTab('acoes');
        expect(screen.getByTestId('app-update-section')).toBeTruthy();
    });

    // O CNPJ da automação é o mesmo em toda a frota e vem de fábrica. Um
    // input solto ali é convite a erro que só aparece na primeira venda.
    it('CNPJ da automação vem TRAVADO, mostrando o valor', () => {
        renderScreen({
            config: makeAppConfig({
                tefDriver: 'fiserv-sitef',
                sitefCnpjSoftware: '37511891000150',
            }),
        });
        unlock();
        expect(
            screen.getByTestId('config-cnpj-automacao-travado').props.children
        ).toBe('37511891000150');
        expect(screen.queryByTestId('config-cnpj-automacao')).toBeNull();
    });

    it('destravar o CNPJ da automação exige confirmação', () => {
        const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        renderScreen({ config: makeAppConfig({ tefDriver: 'fiserv-sitef' }) });
        unlock();
        fireEvent.press(screen.getByTestId('config-cnpj-automacao-editar'));
        expect(spy).toHaveBeenCalledWith(
            'Editar o CNPJ da automação?',
            expect.any(String),
            expect.any(Array)
        );
        // Enquanto não confirmar, segue travado.
        expect(screen.queryByTestId('config-cnpj-automacao')).toBeNull();

        const buttons = spy.mock.calls[0][2] as {
            text: string;
            onPress?: () => void;
        }[];
        act(() => {
            buttons.find((b) => b.text === 'Editar')?.onPress?.();
        });
        expect(screen.getByTestId('config-cnpj-automacao')).toBeTruthy();
        spy.mockRestore();
    });

    // O kiosk virou toggle com ESTADO. O botão "Sair do kiosk" de antes era
    // transitório — o onResume re-armava o lock task em segundos —, então
    // não dava para representá-lo como Ativo/Desativado sem mentir.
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
            via: 'device_owner',
            sdkInt: 30,
        });
        renderScreen();
        unlock();
        goTab('acoes');
        expect(
            (await screen.findByTestId('config-relaunch-status')).props.children
        ).toBe('liberado (Device Owner)');
        expect(screen.queryByTestId('config-relaunch-permission')).toBeNull();
    });

    // "Remover Device Owner" nunca foi o objetivo — era o pré-requisito.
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
        const cfg = makeCompleteSitefConfig();
        const props = renderScreen({ config: cfg });
        unlock();
        fireEvent.press(screen.getByTestId('opt-384'));
        fireEvent.press(screen.getByTestId('config-save-stay'));
        expect(props.onSave).toHaveBeenCalledWith(
            expect.objectContaining({ printerWidth: 384 })
        );
        expect(props.onClose).not.toHaveBeenCalled();
        expect(screen.getByText('Salvo e aplicado.')).toBeTruthy();
    });

    it('"Salvar sem sair" segue as mesmas validações do salvar', () => {
        const props = renderScreen({
            config: makeAppConfig({
                tefDriver: 'fiserv-sitef',
                sitefTerminal: 'SE000950',
            }),
        });
        unlock();
        fireEvent.press(screen.getByTestId('config-save-stay'));
        expect(props.onSave).not.toHaveBeenCalled();
        expect(
            screen.getByText(/faixa reservada SE000900–SE000999/)
        ).toBeTruthy();
    });

    it('save com terminal na faixa proibida → bloqueia, mostra erro, NÃO salva', () => {
        const props = renderScreen({
            config: makeAppConfig({
                tefDriver: 'fiserv-sitef',
                sitefTerminal: 'SE000950',
            }),
        });
        unlock();
        fireEvent.press(screen.getByTestId('config-save'));
        expect(props.onSave).not.toHaveBeenCalled();
        expect(props.onClose).not.toHaveBeenCalled();
        expect(
            screen.getByText(/faixa reservada SE000900–SE000999/)
        ).toBeTruthy();
    });

    it('save com TLS (4) sem token e sem CA → bloqueia com a causa (F7)', () => {
        const props = renderScreen({
            config: makeAppConfig({
                tefDriver: 'fiserv-sitef',
                sitefComExterna: '4',
                sitefTlsToken: '',
                sitefCaCertPath: '',
            }),
        });
        unlock();
        fireEvent.press(screen.getByTestId('config-save'));
        expect(props.onSave).not.toHaveBeenCalled();
        expect(props.onClose).not.toHaveBeenCalled();
        expect(screen.getByText(/emitiria SSL puro/)).toBeTruthy();
    });

    it('save com TLS (4) + token → salva e fecha normalmente', () => {
        const cfg = makeCompleteSitefConfig({
            sitefComExterna: '4',
            sitefTlsToken: '1234-5678-9012-3456',
        });
        const props = renderScreen({ config: cfg });
        unlock();
        fireEvent.press(screen.getByTestId('config-save'));
        expect(props.onSave).toHaveBeenCalledWith(cfg);
        expect(props.onClose).toHaveBeenCalledTimes(1);
    });

    // T-17: NÃO bloqueia — provisionamento é feito aos poucos e travar o
    // save prenderia quem está no meio. Salva, e a tela fica aberta
    // dizendo o que ainda falta, que é o momento em que dá pra resolver.
    it('save de config incompleta → salva, avisa o que falta e NÃO fecha', () => {
        const props = renderScreen({
            config: makeAppConfig({
                tefDriver: 'fiserv-sitef',
                sitefHost: '10.0.2.2:4096',
                sitefEmpresa: '00000000',
                sitefTerminal: 'TK000001',
                // Os dois CNPJs em branco — o da automação precisa ser
                // zerado À MÃO desde que ganhou default (é o mesmo em toda
                // a frota). O que se testa aqui é a LISTA de campos que
                // faltam, com mais de um item; a premissa fica explícita em
                // vez de depender do default.
                sitefCnpjSoftware: '',
            }),
        });
        unlock();
        fireEvent.press(screen.getByTestId('config-save'));
        expect(props.onSave).toHaveBeenCalledTimes(1);
        expect(props.onClose).not.toHaveBeenCalled();
        expect(screen.getByText(/ainda falta preencher/)).toBeTruthy();
        expect(
            screen.getByText(/CNPJ da loja, CNPJ da automação/)
        ).toBeTruthy();
    });

    it('CNPJ da automação já vem preenchido (é sempre o mesmo)', () => {
        // ParmsClient=2 é o CNPJ da EMPRESA DE AUTOMAÇÃO, igual em toda a
        // frota e o que foi à homologação. Deixá-lo vazio só criava um
        // passo de provisionamento com resposta única — e um jeito de
        // errar digitando. Os campos POR LOJA seguem vazios de propósito.
        const cfg = makeAppConfig({});
        expect(cfg.sitefCnpjSoftware).toBe('37511891000150');
        expect(cfg.sitefCnpjLoja).toBe('');
    });

    it('save com terminal válido → onSave(draft) e onClose', () => {
        const cfg = makeCompleteSitefConfig({ sitefTerminal: 'SE000123' });
        const props = renderScreen({ config: cfg });
        unlock();
        fireEvent.press(screen.getByTestId('config-save'));
        expect(props.onSave).toHaveBeenCalledWith(cfg);
        expect(props.onClose).toHaveBeenCalledTimes(1);
    });

    it('save com recusa (N2) → warning visível, tela ABERTA e destravada', () => {
        const props = renderScreen({
            onSave: jest.fn(() => [
                'troca de driver TEF fiserv-sitef → mock RECUSADA: ' +
                    'transação em andamento — encerre antes de trocar',
            ]),
        });
        unlock();
        fireEvent.press(screen.getByTestId('config-save'));
        expect(props.onSave).toHaveBeenCalledTimes(1);
        // A tela NÃO fecha: o operador precisa ver que a troca não valeu.
        expect(props.onClose).not.toHaveBeenCalled();
        expect(screen.getByText(/RECUSADA/)).toBeTruthy();
        // E continua DESTRAVADA (sem cair de volta no PasswordGate).
        expect(screen.queryByTestId('config-password')).toBeNull();
        expect(screen.getByTestId('config-save')).toBeTruthy();
    });

    it('config prop mudando com a tela aberta NÃO re-tranca (N2)', () => {
        const props = {
            ...baseProps(),
            onSave: jest.fn(() => ['RECUSADA: transação em andamento']),
        };
        const view = render(<ConfigScreen {...props} />);
        unlock();
        fireEvent.press(screen.getByTestId('config-save'));
        // O pai re-renderiza com a config EFETIVA (driver revertido) —
        // regressão da pegadinha do useEffect [visible, config].
        view.rerender(
            <ConfigScreen
                {...props}
                config={makeAppConfig({ tefDriver: 'fiserv-sitef' })}
            />
        );
        expect(screen.queryByTestId('config-password')).toBeNull();
        expect(screen.getByText(/RECUSADA/)).toBeTruthy();
    });

    it('Reload WebView (aba Rig) → chama onReloadWebView e reporta o disparo', () => {
        const props = renderScreen();
        unlock();
        goTab('rig');
        fireEvent.press(screen.getByText('Reload WebView'));
        expect(props.onReloadWebView).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Reload disparado.')).toBeTruthy();
    });

    it('driver mock esconde os botões admin de TEF (110/estorno)', () => {
        renderScreen({ config: makeAppConfig({ tefDriver: 'mock' }) });
        unlock();
        goTab('acoes');
        expect(screen.queryByTestId('config-tef-admin-110')).toBeNull();
        expect(screen.queryByTestId('config-tef-estorno')).toBeNull();
        // Desinstalar App existe independente do driver.
        expect(screen.getByTestId('config-uninstall-app')).toBeTruthy();
    });

    it('Menu admin TEF (110) abre o TefPromptModal e mostra o desfecho', async () => {
        renderScreen();
        unlock();
        goTab('acoes');
        await act(async () => {
            fireEvent.press(screen.getByTestId('config-tef-admin-110'));
            await Promise.resolve();
        });
        expect(runTefAdmin).toHaveBeenCalledWith('110', expect.any(Function));
        // Modal aberto (title da sessão) + resultado propagado.
        expect(
            screen.getAllByText('Menu admin TEF (110)').length
        ).toBeGreaterThan(0);
        expect(screen.getAllByText('admin ok').length).toBeGreaterThan(0);
        // Função terminou (runTefAdmin resolveu) → botão Fechar; fecha o modal.
        fireEvent.press(screen.getByTestId('tef-close'));
        expect(screen.queryByTestId('tef-close')).toBeNull();
    });

    // Bancada 02/09 (110 com a tampa ABERTA): a via foi para dead-letter e a
    // tela cravou '⚠️ comprovante NÃO saiu' — CORRETO —, mas pintado de VERDE
    // DE SUCESSO. Causa: o desfecho admin vem PREFIXADO pelo rc, então o
    // 'startsWith(⚠️)' nunca casava. O que se assevera aqui é o contrato de
    // COR, não o texto: aviso em qualquer posição => estilo de aviso.
    it.each([
        [
            'CliSiTef Menu admin (110): rc 0 (ok) — ⚠️ comprovante NÃO saiu (ver fila/logs)',
        ],
        [
            'CliSiTef Menu admin (110): rc 0 (ok) — ⏳ comprovante ainda na fila de impressão',
        ],
    ])(
        'aviso NO SUFIXO do desfecho admin não é pintado como sucesso: %s',
        async (msg) => {
            mockRunTefAdmin.mockResolvedValueOnce(msg);
            renderScreen();
            unlock();
            goTab('acoes');
            await act(async () => {
                fireEvent.press(screen.getByTestId('config-tef-admin-110'));
                await Promise.resolve();
            });
            fireEvent.press(screen.getByTestId('tef-close'));
            const linha = screen.getByTestId('config-test-result');
            const cor = StyleSheet.flatten(linha.props.style).color;
            expect(cor).toBe('#b45309');
            expect(cor).not.toBe('#0a6b2d');
        }
    );

    it('desfecho admin SEM aviso continua verde de sucesso', async () => {
        mockRunTefAdmin.mockResolvedValueOnce(
            'CliSiTef Menu admin (110): rc 0 (ok) — comprovante impresso'
        );
        renderScreen();
        unlock();
        goTab('acoes');
        await act(async () => {
            fireEvent.press(screen.getByTestId('config-tef-admin-110'));
            await Promise.resolve();
        });
        fireEvent.press(screen.getByTestId('tef-close'));
        const linha = screen.getByTestId('config-test-result');
        expect(StyleSheet.flatten(linha.props.style).color).toBe('#0a6b2d');
    });

    it('Imprimir cupom teste (aba Rig) → chama runPrintTest e mostra o resultado', async () => {
        renderScreen();
        unlock();
        goTab('rig');
        await act(async () => {
            fireEvent.press(screen.getByText('Imprimir cupom teste'));
            await Promise.resolve();
        });
        expect(runPrintTest).toHaveBeenCalledTimes(1);
        expect(screen.getByText('impresso')).toBeTruthy();
    });

    it('Ver logs (aba Rig) → readLatestLog exibe o texto no box, mais recente PRIMEIRO', async () => {
        // Formato do readLatestLog: cabeçalho, linha vazia, linhas em ordem
        // cronológica. Em campo (18/09) a caixa cortava o fim — a tela inverte.
        mockReadLatestLog.mockResolvedValueOnce(
            'app-20260918.txt (últimas 100 linhas)\n\nantiga\nmeio\nrecente'
        );
        renderScreen();
        unlock();
        goTab('rig');
        await act(async () => {
            fireEvent.press(screen.getByText('Ver logs'));
            await Promise.resolve();
        });
        const box = screen.getByText(/mais recente primeiro/);
        const texto = String(box.props.children);
        expect(texto.indexOf('recente')).toBeLessThan(texto.indexOf('antiga'));
        expect(texto).toContain('app-20260918.txt');
    });

    it('Ver logs sem arquivo → mostra o "(sem logs)" cru', async () => {
        mockReadLatestLog.mockResolvedValueOnce('(sem logs)');
        renderScreen();
        unlock();
        goTab('rig');
        await act(async () => {
            fireEvent.press(screen.getByText('Ver logs'));
            await Promise.resolve();
        });
        expect(screen.getByText('(sem logs)')).toBeTruthy();
    });

    it('Logs completos (aba Rig) abre a subtela ao lado do Ver logs', async () => {
        renderScreen();
        unlock();
        goTab('rig');
        expect(screen.getByText('Ver logs')).toBeTruthy();
        await act(async () => {
            fireEvent.press(screen.getByTestId('config-full-logs'));
            await Promise.resolve();
        });
        // Botão + título da subtela.
        expect(screen.getAllByText('Logs completos')).toHaveLength(2);
        expect(screen.getByTestId('logs-list')).toBeTruthy();
        await act(async () => {
            fireEvent.press(screen.getByTestId('logs-close'));
            await Promise.resolve();
        });
        expect(screen.queryByTestId('logs-list')).toBeNull();
    });

    it('Reimprimir último (aba Ações) → runReprint + refresh do archive', async () => {
        renderScreen();
        unlock();
        goTab('acoes');
        await act(async () => {
            fireEvent.press(screen.getByText('Reimprimir último'));
            await Promise.resolve();
        });
        expect(runReprint).toHaveBeenCalledWith('last');
        expect(screen.getByText('reimpresso')).toBeTruthy();
    });

    it('URL custom → revela o campo de URL e edita o draft', () => {
        renderScreen({
            config: makeAppConfig({ urlPreset: 'prod', tefDriver: 'mock' }),
        });
        unlock();
        expect(screen.queryByTestId('config-custom-url')).toBeNull();
        fireEvent.press(screen.getByTestId('opt-custom'));
        const field = screen.getByTestId('config-custom-url');
        fireEvent.changeText(field, 'https://exemplo.dev');
        expect(screen.getByTestId('config-custom-url').props.value).toBe(
            'https://exemplo.dev'
        );
    });

    it('edita os campos SiTef e alterna comExterna no draft (Operação)', () => {
        renderScreen({ config: makeAppConfig({ tefDriver: 'fiserv-sitef' }) });
        unlock();
        const empresa = screen.getByPlaceholderText(
            'Empresa/loja SiTef (8 dígitos)'
        );
        fireEvent.changeText(empresa, '00000001');
        expect(empresa.props.value).toBe('00000001');

        const host = screen.getByPlaceholderText('Endereço SiTef (IP[:porta])');
        fireEvent.changeText(host, '10.0.2.2:4096');
        expect(host.props.value).toBe('10.0.2.2:4096');

        fireEvent.changeText(
            screen.getByPlaceholderText('00.000.000/0000-00'),
            '111'
        );
        fireEvent.changeText(
            screen.getByPlaceholderText('Terminal (obrigatório)'),
            'SE000123'
        );
        fireEvent.changeText(screen.getByPlaceholderText('Operador'), 'OPER');

        // comExterna 4 (TLS) revela o campo de token.
        fireEvent.press(screen.getByTestId('opt-4'));
        expect(screen.getByTestId('config-sitef-tls-token')).toBeTruthy();

        fireEvent.changeText(
            screen.getByPlaceholderText('Backend do report (vazio = produção)'),
            'http://localhost:3333'
        );
        expect(
            screen.getByPlaceholderText('Backend do report (vazio = produção)')
                .props.value
        ).toBe('http://localhost:3333');
    });

    // Com a lib de PRODUÇÃO sobra UM toggle na aba Rig: o de homologação
    // virou texto (G2 — o parâmetro é suprimido, e um controle que não
    // controla nada engana quem opera); o `semPinpad` continua alternável
    // de propósito, é o que permite o smoke isolado do configure.
    it('aba Rig: o toggle de homologação segue a variante embarcada', () => {
        const producao = TEF_LIB_VARIANT === 'producao';
        renderScreen({ config: makeAppConfig({ tefDriver: 'fiserv-sitef' }) });
        unlock();
        goTab('rig');
        expect(screen.queryByText(/Bloqueado: lib de PRODUÇÃO embarcada/))[
            producao ? 'toBeTruthy' : 'toBeNull'
        ]();
        // Com produção sobra UM toggle (só o semPinpad, que continua
        // alternável de propósito — é o que permite o smoke isolado do
        // configure); com a Simulado da bancada são DOIS.
        const esperado = producao ? 1 : 2;
        const sims = screen.getAllByTestId('opt-sim');
        expect(sims.length).toBe(esperado);
        sims.forEach((el) => fireEvent.press(el));
        // Seguem visíveis após alternar (draft atualizado).
        expect(screen.getAllByTestId('opt-sim').length).toBe(esperado);
    });

    it('NFC-e teste (aba Rig) → runNfceTest e resultado', async () => {
        renderScreen();
        unlock();
        goTab('rig');
        await act(async () => {
            fireEvent.press(screen.getByText('NFC-e teste'));
            await Promise.resolve();
        });
        expect(runNfceTest).toHaveBeenCalledTimes(1);
        expect(screen.getByText('nfce ok')).toBeTruthy();
    });

    it('Enviar trace TEF (121, aba Ações) abre o TefPromptModal', async () => {
        renderScreen();
        unlock();
        goTab('acoes');
        await act(async () => {
            fireEvent.press(screen.getByTestId('config-tef-trace-121'));
            await Promise.resolve();
        });
        expect(runTefAdmin).toHaveBeenCalledWith('121', expect.any(Function));
        expect(
            screen.getAllByText('Enviar trace TEF (121)').length
        ).toBeGreaterThan(0);
        expect(screen.getAllByText('admin ok').length).toBeGreaterThan(0);
        fireEvent.press(screen.getByTestId('tef-close'));
        expect(screen.queryByTestId('tef-close')).toBeNull();
    });

    it('Ver comprovantes (aba Ações): vazio mostra aviso; com entrada tocar reimprime', async () => {
        (listRecentArchive as jest.Mock)
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([
                { seq: 7, type: 'receipt', sessionId: 'S1' },
            ]);
        renderScreen();
        unlock();
        goTab('acoes');
        await act(async () => {
            fireEvent.press(screen.getByText('Ver últimos comprovantes'));
            await Promise.resolve();
        });
        expect(
            screen.getByText('(nenhum comprovante arquivado ainda)')
        ).toBeTruthy();

        await act(async () => {
            fireEvent.press(screen.getByText('Ver últimos comprovantes'));
            await Promise.resolve();
        });
        const entry = screen.getByText(/Nº 7 · receipt/);
        expect(entry).toBeTruthy();
        await act(async () => {
            fireEvent.press(entry);
            await Promise.resolve();
        });
        // Tocar na entrada reimprime aquele seq.
        expect(runReprint).toHaveBeenCalledWith(7);
    });

    it('Estorno TEF (200): confirmar no Alert abre o TefPromptModal (runTefAdmin 200)', async () => {
        const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        renderScreen();
        unlock();
        goTab('acoes');
        fireEvent.press(screen.getByTestId('config-tef-estorno'));
        const buttons = spy.mock.calls[0][2] as {
            text: string;
            onPress?: () => void;
        }[];
        await act(async () => {
            buttons.find((b) => b.text === 'Estornar')?.onPress?.();
            await Promise.resolve();
        });
        expect(runTefAdmin).toHaveBeenCalledWith('200', expect.any(Function));
        expect(screen.getAllByText('Estorno TEF (200)').length).toBeGreaterThan(
            0
        );
        spy.mockRestore();
    });
});
