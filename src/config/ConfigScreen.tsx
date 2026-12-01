// ABOUTME: Tela de configuração oculta do tablet — acesso por gesto +
// senha; troca URL/backend sem rebuild, kiosk, watchdog, update e
// diagnóstico. Organizada em abas (Operação · Ações · Testes); as
// orquestrações vivem em configActions.
import React, { useEffect, useRef, useState } from 'react';
import {
    Alert,
    Dimensions,
    Modal,
    PixelRatio,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { APP_VERSION } from '../config';
import { readDeviceInfo } from '../device/deviceInfo';
import { getKioskState, isLegacyAppInstalled } from '../device/kioskSuspension';
import {
    describeRelaunch,
    getRelaunchStatus,
    RelaunchStatus,
} from '../device/relaunchPermission';
import { getWatchdogSuspension } from '../device/watchdogSuspension';
import { AppUpdateSection } from '../update/AppUpdateSection';
import { errMessage } from '../utils/errors';
import { logInfo, readLatestLog } from '../utils/fileLogger';
import { ActionButton } from './ActionButton';
import { LogViewerModal } from './LogViewerModal';
import {
    AppConfig,
    camposDoClientePreenchidos,
    getDefaultConfig,
    UrlPreset,
} from './AppConfig';
import {
    runOpenRelaunchSettings,
    runResumeKiosk,
    runResumeWatchdog,
    runSuspendKiosk,
    runSuspendWatchdog,
    runUninstallApp,
    runUninstallLegacyApp,
} from './configActions';
import { PasswordGate } from './PasswordGate';

interface Props {
    visible: boolean;
    config: AppConfig;
    activeUrl: string;
    /** Devolve os avisos do save — vazio = aplicou tudo. Com aviso a tela
     *  fica aberta exibindo o texto. */
    onSave: (config: AppConfig) => string[];
    onClose: () => void;
    onReloadWebView: () => void;
}

type Tab = 'operacao' | 'acoes' | 'testes';

const TABS: { key: Tab; label: string }[] = [
    { key: 'operacao', label: 'Operação' },
    { key: 'acoes', label: 'Ações' },
    { key: 'testes', label: 'Testes' },
];

const OPTION_LABELS: Record<string, string> = {
    prod: 'Produção',
    local: 'Local',
    custom: 'Custom',
};

const describeScreen = (): string => {
    const { width, height } = Dimensions.get('window');
    const ratio = PixelRatio.get();
    return (
        `${Math.round(width * ratio)}×${Math.round(height * ratio)} px · ` +
        `densidade ${Math.round(ratio * 160)} dpi · ` +
        `${Math.round(width)}×${Math.round(height)} dp`
    );
};

function OptionRow<T extends string>({
    options,
    value,
    onChange,
}: {
    options: readonly T[];
    value: T;
    onChange: (v: T) => void;
}) {
    return (
        <View style={styles.optionRow}>
            {options.map((option) => (
                <TouchableOpacity
                    key={option}
                    testID={`opt-${option}`}
                    style={[
                        styles.option,
                        value === option && styles.optionSelected,
                    ]}
                    onPress={() => onChange(option)}
                >
                    <Text
                        style={[
                            styles.optionText,
                            value === option && styles.optionTextSelected,
                        ]}
                    >
                        {OPTION_LABELS[option] ?? option}
                    </Text>
                </TouchableOpacity>
            ))}
        </View>
    );
}

/** Rótulo + (opcional) uma linha dizendo DE ONDE vem o valor, + (opcional)
 *  um "?" que abre a explicação longa. */
const Field = ({
    label,
    hint,
    help,
    children,
}: {
    label: string;
    hint?: string;
    help?: { titulo: string; texto: string };
    children: React.ReactNode;
}) => (
    <View style={styles.field}>
        <View style={styles.labelRow}>
            <Text style={styles.label}>{label}</Text>
            {help && (
                <Text
                    style={styles.helpBadge}
                    accessibilityRole="button"
                    accessibilityLabel={`Ajuda: ${help.titulo}`}
                    onPress={() => Alert.alert(help.titulo, help.texto)}
                >
                    {'  ?  '}
                </Text>
            )}
        </View>
        {hint && <Text style={styles.hint}>{hint}</Text>}
        {children}
    </View>
);

export const ConfigScreen = ({
    visible,
    config,
    activeUrl,
    onSave,
    onClose,
    onReloadWebView,
}: Props) => {
    const [unlocked, setUnlocked] = useState(false);
    const [tab, setTab] = useState<Tab>('operacao');
    const [draft, setDraft] = useState<AppConfig>(config);
    const [logText, setLogText] = useState<string | null>(null);
    const [fullLogsOpen, setFullLogsOpen] = useState(false);
    const [testResult, setTestResult] = useState('');

    // `config` em ref: o efeito de ABERTURA roda só na transição de
    // `visible` — se dependesse da prop `config`, um save re-trancaria o
    // operador no PasswordGate.
    const configRef = useRef(config);
    configRef.current = config;

    useEffect(() => {
        if (visible) {
            setUnlocked(false);
            setTab('operacao');
            setDraft(configRef.current);
            setLogText(null);
            setFullLogsOpen(false);
            setTestResult('');
        }
    }, [visible]);

    // Kiosk e watchdog: estado REAL, lido do nativo. Não dá pra derivar do
    // draft porque não são config — são proteções persistidas, que podem ter
    // sido desligadas numa sessão anterior desta tela.
    const [protecoes, setProtecoes] = useState({
        kiosk: true,
        watchdog: true,
        isDeviceOwner: false,
        inLockTask: false,
    });

    const [relaunch, setRelaunch] = useState<RelaunchStatus | null>(null);
    const [legacyInstalled, setLegacyInstalled] = useState<boolean | null>(
        null
    );

    const lerProtecoes = React.useCallback(async () => {
        const [k, w, r, legacy] = await Promise.all([
            getKioskState(),
            getWatchdogSuspension(),
            getRelaunchStatus(),
            isLegacyAppInstalled(),
        ]);
        setProtecoes({
            kiosk: !k.suspended,
            watchdog: !w.suspended,
            isDeviceOwner: k.isDeviceOwner,
            inLockTask: k.inLockTask,
        });
        setRelaunch(r);
        setLegacyInstalled(legacy);
    }, []);

    // Relê ao abrir e a cada 10s enquanto a tela estiver aberta: o estado
    // também muda por fora (o "Desinstalar App" religa o kiosk), e um toggle
    // que mostra o contrário do que vale mente para quem opera.
    useEffect(() => {
        if (!visible) {
            return;
        }
        void lerProtecoes();
        const timer = setInterval(() => void lerProtecoes(), 10000);
        return () => clearInterval(timer);
    }, [visible, lerProtecoes]);

    // Config efetiva mudou com a tela ABERTA: re-sincroniza SÓ o draft, sem
    // re-trancar.
    useEffect(() => {
        setDraft(config);
    }, [config]);

    const set = <K extends keyof AppConfig>(key: K, value: AppConfig[K]) =>
        setDraft((d) => ({ ...d, [key]: value }));

    // Try/catch padrão das ações: resultado (ou erro já formatado) vai
    // pro testResult; label só cobre erro sem mensagem.
    const run =
        (label: string, fn: () => Promise<string>) =>
        async (): Promise<void> => {
            try {
                setTestResult(await fn());
            } catch (e: unknown) {
                setTestResult(errMessage(e) || `${label} falhou`);
            }
        };

    const handleSave = (fechar: boolean) => {
        logInfo('config', `config submetida: ${JSON.stringify(draft)}`);
        const warnings = onSave(draft);
        if (warnings.length > 0) {
            setTestResult(`⚠️ ${warnings.join('\n⚠️ ')}`);
            return;
        }
        if (fechar) {
            onClose();
        } else {
            setTestResult('Salvo e aplicado.');
        }
    };

    // Mais recente PRIMEIRO: a caixa corta as últimas linhas, e o fim do
    // log é o que interessa na hora do problema.
    const handleShowLogs = async () => {
        try {
            const raw = await readLatestLog();
            const [header, , ...lines] = raw.split('\n');
            setLogText(
                lines.length > 0
                    ? `${header} — mais recente primeiro\n\n${lines
                          .reverse()
                          .join('\n')}`
                    : raw
            );
        } catch (e: unknown) {
            setLogText(`Erro lendo logs: ${errMessage(e)}`);
        }
    };

    // Restaurar padrões: volta o RASCUNHO ao `getDefaultConfig()`. NÃO salva
    // sozinho: o operador confirma, revisa e ainda toca "Salvar e aplicar".
    const handleRestaurarPadroes = () => {
        const perdidos = camposDoClientePreenchidos(draft);
        const corpo =
            perdidos.length > 0
                ? 'Vai APAGAR deste aparelho:\n\n• ' +
                  perdidos.join('\n• ') +
                  '\n\nNada é salvo agora: revise e toque em "Salvar e ' +
                  'aplicar".'
                : 'Não há nada preenchido — a config já está nos padrões.';
        Alert.alert('Restaurar padrões', corpo, [
            { text: 'Cancelar', style: 'cancel' },
            {
                text: 'Restaurar',
                style: 'destructive',
                onPress: () => {
                    setDraft(getDefaultConfig());
                    setTestResult(
                        '✅ Padrões restaurados no RASCUNHO — toque em ' +
                            '"Salvar e aplicar" para valer, ou "Fechar sem ' +
                            'salvar" para desfazer.'
                    );
                },
            },
        ]);
    };

    // O Alert diz o preço inteiro de propósito: quem toca nisto está
    // desligando as três redes de uma vez, num aparelho na mão do cliente.
    const handleSuspendWatchdog = () => {
        Alert.alert(
            'Desligar o watchdog',
            'Enquanto estiver desligado o app NÃO se recupera sozinho:\n\n' +
                '• não volta para a frente se o cliente sair dele\n' +
                '• não reinicia se a interface travar\n\n' +
                'É o que permite usar as Configurações do Android sem o ' +
                'app puxar a tela de volta.\n\n' +
                'NÃO volta sozinho: fica desligado até você ligar aqui de ' +
                'novo, inclusive depois de reiniciar o aparelho.',
            [
                { text: 'Cancelar', style: 'cancel' },
                {
                    text: 'Desligar',
                    style: 'destructive',
                    onPress: () =>
                        void run(
                            'Desligar watchdog',
                            runSuspendWatchdog
                        )().then(lerProtecoes),
                },
            ]
        );
    };

    // Desligar o kiosk é o caminho para trocar o Wi-Fi sem expor as
    // Configurações a quem está na mesa — por isso mora aqui, atrás da senha.
    const handleSuspendKiosk = () => {
        Alert.alert(
            'Desligar o kiosk',
            'O aparelho sai do modo quiosque:\n\n' +
                '• as Configurações do Android ficam acessíveis\n' +
                '• o cliente também consegue sair do app\n\n' +
                'O app continua na frente — para sair dele, aperte HOME.' +
                '\n\nNÃO volta sozinho: fica desligado até você ligar aqui ' +
                'de novo, inclusive depois de reiniciar o aparelho.',
            [
                { text: 'Cancelar', style: 'cancel' },
                {
                    text: 'Desligar',
                    style: 'destructive',
                    onPress: () =>
                        void run('Desligar kiosk', runSuspendKiosk)().then(
                            lerProtecoes
                        ),
                },
            ]
        );
    };

    // Enquanto o app for Device Owner o Android RECUSA a desinstalação.
    const handleUninstallApp = () => {
        Alert.alert(
            'Desinstalar App',
            'Remove o Device Owner e abre o desinstalador do Android.\n\n' +
                '• o kiosk deixa de existir (não volta no boot)\n' +
                '• quem confirma a desinstalação é o próprio Android\n\n' +
                'É de MÃO ÚNICA por aqui: reprovisionar exige adb, com o ' +
                'aparelho SEM conta Google. Use só em manutenção ou antes ' +
                'de devolver o aparelho.',
            [
                { text: 'Cancelar', style: 'cancel' },
                {
                    text: 'Desinstalar',
                    style: 'destructive',
                    onPress: () =>
                        void run('Desinstalar App', runUninstallApp)(),
                },
            ]
        );
    };

    if (!visible) {
        return null;
    }

    const modoKiosk = !protecoes.kiosk
        ? 'desativado'
        : protecoes.isDeviceOwner
          ? 'real (Device Owner)'
          : protecoes.watchdog
            ? 'simulado (watchdog + Sobrepor)'
            : 'desativado (watchdog desligado e sem Device Owner)';

    const renderOperacao = () => (
        <View>
            <Text style={styles.section}>URL do front</Text>
            <OptionRow<UrlPreset>
                options={['prod', 'local', 'custom'] as const}
                value={draft.urlPreset}
                onChange={(v) => set('urlPreset', v)}
            />
            {draft.urlPreset === 'custom' && (
                <Field label="URL custom">
                    <TextInput
                        testID="config-custom-url"
                        style={styles.input}
                        autoCapitalize="none"
                        value={draft.customUrl}
                        onChangeText={(v) => set('customUrl', v)}
                        placeholder="https://..."
                    />
                </Field>
            )}
            <Field
                label="Backend do update"
                hint="Vazio = produção. Preenchido = bancada."
                help={{
                    titulo: 'Backend do update',
                    texto:
                        'Para onde o app pergunta se há versão nova e manda ' +
                        'o log remoto. Vazio significa o backend de ' +
                        'PRODUÇÃO — é o normal em loja.\n\n' +
                        'Tem que ser o MESMO backend que o front usa: a ' +
                        'credencial vem do login do tablet.',
                }}
            >
                <TextInput
                    testID="config-backend-url"
                    style={styles.input}
                    autoCapitalize="none"
                    value={draft.backendUrl}
                    onChangeText={(v) => set('backendUrl', v)}
                    placeholder="Backend do update (vazio = produção)"
                />
            </Field>

            <Text style={styles.section}>Info</Text>
            <Text style={styles.info} testID="config-info">
                appVersion: {APP_VERSION}
                {'\n'}aparelho: {readDeviceInfo().model || '?'}
                {'\n'}URL ativa: {activeUrl}
                {'\n'}tela: {describeScreen()}
            </Text>
        </View>
    );

    const renderAcoes = () => (
        <View>
            <Text style={styles.section}>Kiosk</Text>
            <Text style={styles.info} testID="config-kiosk-mode">
                Modo quiosque: {modoKiosk}
            </Text>
            {/* ⚠️ Estes DOIS valem na hora, diferente da aba Operação, que é
                rascunho até o "Salvar e aplicar". */}
            <Field label="Kiosk">
                <OptionRow<'ativo' | 'desativado'>
                    options={['ativo', 'desativado'] as const}
                    value={protecoes.kiosk ? 'ativo' : 'desativado'}
                    onChange={(v) =>
                        v === 'ativo'
                            ? void run('Re-armar kiosk', runResumeKiosk)().then(
                                  lerProtecoes
                              )
                            : handleSuspendKiosk()
                    }
                />
            </Field>
            <Field label="Watchdog">
                <OptionRow<'ativo' | 'desativado'>
                    options={['ativo', 'desativado'] as const}
                    value={protecoes.watchdog ? 'ativo' : 'desativado'}
                    onChange={(v) =>
                        v === 'ativo'
                            ? void run(
                                  'Re-armar watchdog',
                                  runResumeWatchdog
                              )().then(lerProtecoes)
                            : handleSuspendWatchdog()
                    }
                />
            </Field>
            {relaunch !== null && (
                <Field label="Reabrir sozinho">
                    <Text
                        testID="config-relaunch-status"
                        style={relaunch.allowed ? styles.info : styles.warn}
                    >
                        {describeRelaunch(relaunch)}
                    </Text>
                </Field>
            )}
            {relaunch !== null && !relaunch.allowed && (
                <>
                    <Text style={styles.warn}>
                        Neste Android, sem Device Owner, o watchdog e o boot não
                        conseguem trazer a tela do app de volta. Libere o
                        &quot;Sobrepor a outros apps&quot; para o Takeat Tablet.
                    </Text>
                    <View style={styles.buttonGrid}>
                        <ActionButton
                            testID="config-relaunch-permission"
                            label="Permitir reabrir sozinho"
                            onPress={() =>
                                void run(
                                    'Abrir permissão',
                                    runOpenRelaunchSettings
                                )()
                            }
                        />
                    </View>
                </>
            )}
            {legacyInstalled === true && (
                <>
                    <Text style={styles.warn} testID="config-legacy-app">
                        ⚠️ O app antigo do tablet ainda está instalado. Ele não
                        tem kiosk nem atualização: desinstale para o cliente não
                        achar outro app Takeat no aparelho.
                    </Text>
                    <View style={styles.buttonGrid}>
                        <ActionButton
                            testID="config-uninstall-legacy"
                            label="Desinstalar o app antigo"
                            onPress={() =>
                                void run(
                                    'Desinstalar o app antigo',
                                    runUninstallLegacyApp
                                )().then(lerProtecoes)
                            }
                        />
                    </View>
                </>
            )}
            <View style={styles.buttonGrid}>
                <ActionButton
                    testID="config-uninstall-app"
                    label="Desinstalar App"
                    variant="danger"
                    onPress={handleUninstallApp}
                />
            </View>
            <Text style={styles.hint}>
                Nenhum dos dois volta sozinho: desligado fica desligado até
                alguém ligar aqui, inclusive depois de reiniciar o aparelho.
                Desligue o kiosk para usar as Configurações do Android (Wi-Fi,
                por exemplo) e o watchdog para o app parar de puxar a tela de
                volta. &quot;Desinstalar App&quot; remove o Device Owner e abre
                o desinstalador do sistema: é de mão única, e voltar exige adb
                num aparelho sem conta Google.
            </Text>

            <AppUpdateSection />

            <Text style={styles.section}>Provisionamento</Text>
            <View style={styles.buttonGrid}>
                <ActionButton
                    testID="config-restaurar-padroes"
                    label="Restaurar padrões"
                    variant="danger"
                    onPress={handleRestaurarPadroes}
                />
            </View>
            <Text style={styles.info}>
                Volta a URL do front e o backend do update ao padrão. Pede
                confirmação e só vale depois de &quot;Salvar e aplicar&quot;.
            </Text>
        </View>
    );

    const renderTestes = () => (
        <View>
            <Text style={styles.section}>Testes</Text>
            <View style={styles.buttonGrid}>
                <ActionButton
                    label="Reload WebView"
                    onPress={() => {
                        onReloadWebView();
                        setTestResult('Reload disparado.');
                    }}
                />
                <ActionButton
                    label="Ver logs"
                    onPress={() => void handleShowLogs()}
                />
                <ActionButton
                    testID="config-full-logs"
                    label="Logs completos"
                    onPress={() => setFullLogsOpen(true)}
                />
            </View>
            {logText !== null && (
                // ScrollView próprio (nestedScrollEnabled: está dentro do
                // ScrollView da tela).
                <ScrollView style={styles.logBox} nestedScrollEnabled>
                    <Text style={styles.logText}>{logText}</Text>
                </ScrollView>
            )}
        </View>
    );

    return (
        <Modal
            visible
            transparent
            animationType="fade"
            onRequestClose={onClose}
        >
            {!unlocked ? (
                <PasswordGate
                    onUnlocked={() => setUnlocked(true)}
                    onClose={onClose}
                />
            ) : (
                <View style={styles.screen}>
                    <Text style={styles.title}>Configuração do tablet</Text>
                    <View style={styles.tabBar}>
                        {TABS.map((t) => (
                            <TouchableOpacity
                                key={t.key}
                                testID={`tab-${t.key}`}
                                style={[
                                    styles.tab,
                                    tab === t.key && styles.tabActive,
                                ]}
                                onPress={() => setTab(t.key)}
                            >
                                <Text
                                    style={[
                                        styles.tabText,
                                        tab === t.key && styles.tabTextActive,
                                    ]}
                                >
                                    {t.label}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </View>

                    <ScrollView contentContainerStyle={styles.scroll}>
                        {tab === 'operacao' && renderOperacao()}
                        {tab === 'acoes' && renderAcoes()}
                        {tab === 'testes' && renderTestes()}
                    </ScrollView>

                    {testResult !== '' && (
                        <Text
                            testID="config-test-result"
                            style={[
                                styles.testResult,
                                /[⚠⏳]/u.test(testResult) &&
                                    styles.testResultWarn,
                            ]}
                        >
                            {testResult}
                        </Text>
                    )}
                    <View style={styles.buttonRow}>
                        <ActionButton
                            label="Fechar sem salvar"
                            variant="secondary"
                            onPress={onClose}
                        />
                        <ActionButton
                            testID="config-save-stay"
                            label="Salvar sem sair"
                            variant="secondary"
                            onPress={() => handleSave(false)}
                        />
                        <ActionButton
                            testID="config-save"
                            label="Salvar e aplicar"
                            onPress={() => handleSave(true)}
                        />
                    </View>
                    <LogViewerModal
                        visible={fullLogsOpen}
                        onClose={() => setFullLogsOpen(false)}
                    />
                </View>
            )}
        </Modal>
    );
};

const styles = StyleSheet.create({
    buttonGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
    },
    buttonRow: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        paddingHorizontal: 24,
        paddingVertical: 12,
    },
    field: {
        marginTop: 4,
    },
    info: {
        color: '#333',
        fontFamily: 'monospace',
        fontSize: 13,
        marginTop: 2,
    },
    input: {
        backgroundColor: '#fff',
        borderColor: '#bbb',
        borderRadius: 8,
        borderWidth: 1,
        color: '#111',
        marginVertical: 4,
        paddingHorizontal: 12,
        paddingVertical: 10,
    },
    labelRow: {
        alignItems: 'center',
        flexDirection: 'row',
    },
    helpBadge: {
        backgroundColor: '#e8eef6',
        borderRadius: 10,
        color: '#2b5fa8',
        fontSize: 12,
        fontWeight: '700',
        marginLeft: 6,
        overflow: 'hidden',
    },
    hint: {
        color: '#666',
        fontSize: 11,
        marginBottom: 4,
        marginTop: 1,
    },
    label: {
        color: '#555',
        fontSize: 12,
        fontWeight: '600',
        marginTop: 6,
    },
    logBox: {
        backgroundColor: '#111',
        borderRadius: 8,
        marginTop: 8,
        maxHeight: 320,
        padding: 10,
    },
    logText: {
        color: '#9f9',
        fontFamily: 'monospace',
        fontSize: 11,
    },
    option: {
        borderColor: '#bbb',
        borderRadius: 8,
        borderWidth: 1,
        marginBottom: 6,
        marginRight: 6,
        paddingHorizontal: 14,
        paddingVertical: 10,
    },
    optionRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginVertical: 4,
    },
    optionSelected: {
        backgroundColor: '#c8131b',
        borderColor: '#c8131b',
    },
    optionText: {
        color: '#333',
    },
    optionTextSelected: {
        color: '#fff',
        fontWeight: 'bold',
    },
    screen: {
        backgroundColor: '#f6f6f6',
        flex: 1,
    },
    scroll: {
        padding: 24,
        paddingBottom: 24,
    },
    section: {
        color: '#555',
        fontSize: 13,
        fontWeight: 'bold',
        letterSpacing: 1,
        marginBottom: 4,
        marginTop: 20,
        textTransform: 'uppercase',
    },
    tab: {
        borderBottomColor: 'transparent',
        borderBottomWidth: 3,
        marginRight: 8,
        paddingHorizontal: 16,
        paddingVertical: 10,
    },
    tabActive: {
        borderBottomColor: '#c8131b',
    },
    tabBar: {
        borderBottomColor: '#ddd',
        borderBottomWidth: 1,
        flexDirection: 'row',
        paddingHorizontal: 24,
    },
    tabText: {
        color: '#888',
        fontSize: 15,
        fontWeight: '600',
    },
    tabTextActive: {
        color: '#c8131b',
        fontWeight: 'bold',
    },
    testResult: {
        color: '#0a6b2d',
        paddingHorizontal: 24,
        paddingTop: 8,
    },
    testResultWarn: {
        color: '#b45309',
        fontWeight: '600',
    },
    title: {
        color: '#111',
        fontSize: 22,
        fontWeight: 'bold',
        paddingHorizontal: 24,
        paddingTop: 24,
    },
    warn: {
        color: '#b45309',
        fontSize: 13,
        fontWeight: '600',
        marginTop: 2,
    },
});
