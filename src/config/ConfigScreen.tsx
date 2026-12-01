// ABOUTME: Tela de configuração oculta do totem — acesso por gesto +
// senha; troca URL/drivers sem rebuild, ações TEF e diagnóstico. Organizada
// em abas (Operação · Ações · Rig); as orquestrações vivem em configActions.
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
import { PROTOCOL_VERSION } from '../bridge/BridgeRouter';
import { getCapabilities } from '../bridge/capabilities';
import { APP_VERSION, TEF_LIB_VARIANT } from '../config';
import { readDeviceInfo } from '../device/deviceInfo';
import { getDeviceProfile } from '../device/profiles';
import { PRINTER_DRIVER_NAMES, PrinterPaperReport } from '../printing/types';
import type { TefAdminModalidade } from '../tef/tefService';
import type { LibVariantCheck } from '../tef/fiservsitef/libVariant';
import { getKioskState } from '../device/kioskSuspension';
import {
    describeRelaunch,
    getRelaunchStatus,
    RelaunchStatus,
} from '../device/relaunchPermission';
import { getWatchdogSuspension } from '../device/watchdogSuspension';
import { TEF_DRIVER_NAMES } from '../tef/types';
import { AppUpdateSection } from '../update/AppUpdateSection';
import { ArchiveEntry } from '../printing/archive';
import { ReprintTarget } from '../printing/reprint';
import { errMessage } from '../utils/errors';
import { logInfo, readLatestLog } from '../utils/fileLogger';
import { ActionButton } from './ActionButton';
import { LogViewerModal } from './LogViewerModal';
import {
    AppConfig,
    camposDoClientePreenchidos,
    getDefaultConfig,
    PrinterDriverName,
    ScreenScale,
    SitefComExterna,
    TefDriver,
    TefMockScenario,
    UrlPreset,
    normalizeCnpj,
    validateSitefCnpjs,
    validateSitefTerminal,
    validateSitefTls,
} from './AppConfig';
import {
    listDeadLetterCount,
    listRecentArchive,
    runExportTefTrace,
    runOpenRelaunchSettings,
    runResumeKiosk,
    runResumeWatchdog,
    runSuspendKiosk,
    runSuspendWatchdog,
    runUninstallApp,
    runNfceTest,
    runPrintTest,
    runRawWidthProbe,
    runReprint,
    runTefAdminAbort,
    readPrinterPaper,
    readTefLibVariant,
} from './configActions';
import { PasswordGate } from './PasswordGate';
import {
    buildProvisioningSummary,
    pendingSitefFields,
} from './provisioningSummary';
import { TefPromptModal } from './TefPromptModal';
import { EMPTY_TEF_SESSION } from './tefPromptSession';
import { useTefAdminSession } from './useTefAdminSession';

interface Props {
    visible: boolean;
    config: AppConfig;
    activeUrl: string;
    lastHello: string | null;
    /** Devolve os warnings de recusa das camadas (N2) — vazio = aplicou
     *  tudo. Com recusa a tela fica aberta exibindo o aviso. */
    onSave: (config: AppConfig) => string[];
    onClose: () => void;
    onReloadWebView: () => void;
}

type Tab = 'operacao' | 'acoes' | 'rig';

const TABS: { key: Tab; label: string }[] = [
    { key: 'operacao', label: 'Operação' },
    { key: 'acoes', label: 'Ações' },
    { key: 'rig', label: 'Rig' },
];

// Impressora de rede (tcp9100) segue registrada na camada (portabilidade),
// mas fora do seletor do operador: no totem a impressora é a embutida do K2.
const PRINTER_DRIVER_OPTIONS = PRINTER_DRIVER_NAMES.filter(
    (name): name is PrinterDriverName => name !== 'tcp9100'
);

const OPTION_LABELS: Record<string, string> = {
    prod: 'Produção',
    staging: 'Staging',
    amplify: 'Amplify',
    local: 'Local',
    custom: 'Custom',
    mock: 'mock',
    'sunmi-k2': 'sunmi-k2',
    'elgin-e1': 'elgin-e1',
    'gertec-topwise': 'gertec-topwise',
    'fiserv-sitef': 'fiserv-sitef',
    '0': '0 · SitDemo/rig',
    '4': '4 · TLS Fiserv',
    nao: 'Não',
    sim: 'Sim',
    aprovado: 'Aprovado',
    negado: 'Negado',
    timeout: 'Timeout',
    queda: 'Queda no meio',
    cancelado: 'Cancelado',
    auto: 'Automática (1080)',
    nativa: 'Nativa',
};

const SCALE_BASE = 1080;

const describeScreen = (): string => {
    const { width, height } = Dimensions.get('window');
    const ratio = PixelRatio.get();
    const shortSide = Math.min(width, height);
    return (
        `${Math.round(width * ratio)}×${Math.round(height * ratio)} px · ` +
        `densidade ${Math.round(ratio * 160)} dpi · ` +
        `${Math.round(width)}×${Math.round(height)} dp · ` +
        `escala ${(shortSide / SCALE_BASE).toFixed(3)}`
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
 *  um "?" que abre a explicação longa.
 *
 *  Por que existe: quem provisiona um totem em loja não é quem escreveu o
 *  código. Rótulos como "Empresa / loja SiTef" e "Comunicação externa" são
 *  precisos e não dizem nada a quem está com o aparelho na mão — e o campo
 *  mais perigoso da tela (comExterna) não avisa nada ao salvar errado. O
 *  `hint` responde "quem me dá esse valor?" sem abrir nada; o `help` guarda
 *  o detalhe para quem precisar. */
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

const PAPER_MM = { 576: '80 mm', 384: '58 mm' } as const;

type WidthOption = '576' | '384' | '576 (F)';

/** "576 (F)" só existe no sunmi-k2 e com 576: fora disso a flag salva não
 *  vale (toPrinterSnapshot) e a tela mostra a largura simples. */
const widthOptionOf = (
    c: Pick<AppConfig, 'printerDriver' | 'printerWidth' | 'printerForceRaw'>
): WidthOption => {
    if (c.printerWidth === 384) {
        return '384';
    }
    return c.printerDriver === 'sunmi-k2' && c.printerForceRaw
        ? '576 (F)'
        : '576';
};

const PaperHint = ({
    paper,
    chosen,
    forced,
}: {
    paper: PrinterPaperReport;
    chosen: 576 | 384;
    forced: boolean;
}) => {
    if (forced) {
        return (
            <Text style={styles.info} testID="config-printer-paper">
                Forçado em 80 mm (576) por ESC/POS cru
                {paper.widthDots === null
                    ? '.'
                    : ` — a impressora informa ${PAPER_MM[paper.widthDots]}.`}
            </Text>
        );
    }
    if (paper.widthDots === null) {
        return (
            <Text style={styles.info} testID="config-printer-paper">
                Impressora não informou a largura ({paper.detail}).
            </Text>
        );
    }
    const informed = `${PAPER_MM[paper.widthDots]} (${paper.widthDots})`;
    if (paper.widthDots === chosen) {
        return (
            <Text style={styles.info} testID="config-printer-paper">
                Impressora informa: {informed}.
            </Text>
        );
    }
    return (
        <Text style={styles.warn} testID="config-printer-paper">
            ⚠️ Impressora informa {informed}, mas está escolhido {chosen}: o
            cupom sai {chosen > paper.widthDots ? 'cortado' : 'estreito'}.
            Escolha {paper.widthDots}.
        </Text>
    );
};

export const ConfigScreen = ({
    visible,
    config,
    activeUrl,
    lastHello,
    onSave,
    onClose,
    onReloadWebView,
}: Props) => {
    const [unlocked, setUnlocked] = useState(false);
    const [tab, setTab] = useState<Tab>('operacao');
    const [draft, setDraft] = useState<AppConfig>(config);
    // O CNPJ da automação é o MESMO em toda a frota e já vem de fábrica. Ele
    // fica travado: nada de input solto num campo que ninguém deve tocar e
    // cujo erro só aparece na primeira venda. Destravar é um ato explícito.
    const [cnpjAutomacaoLivre, setCnpjAutomacaoLivre] = useState(false);
    const [logText, setLogText] = useState<string | null>(null);
    const [fullLogsOpen, setFullLogsOpen] = useState(false);
    const [testResult, setTestResult] = useState('');
    const [archive, setArchive] = useState<ArchiveEntry[] | null>(null);
    // Sessão interativa das funções admin da CliSiTef (110/121/200) —
    // máquina de prompts no hook próprio; aqui só o wiring com o modal.
    const tefSession = useTefAdminSession();
    // Dead-letter da fila de impressão (comprovantes que NÃO saíram e
    // esgotaram as tentativas) — sem este contador o único rastro era o
    // logcat. null = ainda carregando/indisponível.
    const [deadLetter, setDeadLetter] = useState<number | null>(null);
    // G2.1 — identidade que a LIB declara de si (não a constante do
    // código). null = ainda carregando, driver não-CliSiTef, ou a lib não
    // respondeu.
    const [libCheck, setLibCheck] = useState<LibVariantCheck | null>(null);
    // Largura que a impressora ATIVA informa — é o que o K2 Mini (58 mm)
    // precisava pra não ficar em 576. null = carregando ou driver que não
    // sabe perguntar.
    const [paper, setPaper] = useState<PrinterPaperReport | null>(null);

    // `config` em ref: o efeito de ABERTURA roda só na transição de
    // `visible` — se dependesse da prop `config`, um save com recusa (que
    // re-renderiza com a config efetiva, N2) re-trancaria o operador no
    // PasswordGate no meio do aviso.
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
            setArchive(null);
            tefSession.close();
            setDeadLetter(null);
            listDeadLetterCount()
                .then(setDeadLetter)
                .catch(() => setDeadLetter(null));
            setLibCheck(null);
            readTefLibVariant()
                .then(setLibCheck)
                .catch(() => setLibCheck(null));
        }
    }, [visible]);

    useEffect(() => {
        if (!visible) {
            return;
        }
        setPaper(null);
        readPrinterPaper()
            .then(setPaper)
            .catch(() => setPaper(null));
    }, [visible, config.printerDriver]);

    // Kiosk e watchdog: estado REAL, lido do nativo. Não dá pra derivar do
    // draft porque não são config — são proteções persistidas, que podem ter
    // sido desligadas numa sessão anterior desta tela.
    const [protecoes, setProtecoes] = useState({
        kiosk: true,
        watchdog: true,
    });

    const [relaunch, setRelaunch] = useState<RelaunchStatus | null>(null);

    const lerProtecoes = React.useCallback(async () => {
        const [k, w, r] = await Promise.all([
            getKioskState(),
            getWatchdogSuspension(),
            getRelaunchStatus(),
        ]);
        setProtecoes({ kiosk: !k.suspended, watchdog: !w.suspended });
        setRelaunch(r);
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

    const protecoesResumo = [
        protecoes.kiosk ? 'Kiosk ativo.' : 'Kiosk DESLIGADO.',
        protecoes.watchdog ? 'Watchdog ativo.' : 'Watchdog DESLIGADO.',
    ].join(' ');

    // Config efetiva mudou com a tela ABERTA (ex.: save com recusa
    // revertendo o driver): re-sincroniza SÓ o draft, sem re-trancar.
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
        // terminal na faixa reservada da homologação → bloqueia o save.
        const terminalError = validateSitefTerminal(draft.sitefTerminal);
        if (terminalError) {
            setTestResult(terminalError);
            return;
        }
        // TLS (comExterna 4) sem token e sem CA emitiria SSL puro
        // silenciosamente (F7) → bloqueia o save com a causa.
        const tlsError = validateSitefTls(draft);
        if (tlsError) {
            setTestResult(tlsError);
            return;
        }
        // CNPJ do ParmsClient: a 117.123 confere o dígito verificador e
        // descarta a configuração inteira quando não bate. Barrar aqui é a
        // diferença entre "o número está errado, confira" na hora de
        // provisionar e um CONFIG_ERROR_11 na primeira venda.
        const cnpjError = validateSitefCnpjs(draft);
        if (cnpjError) {
            setTestResult(cnpjError);
            return;
        }
        // Máscara e caixa saem ANTES de persistir: o que fica no
        // AsyncStorage é o que vai pro `ParmsClient`, e a lib não aceita
        // pontuação nem minúscula. Normalizar no save (e não só na emissão)
        // deixa a tela mostrando exatamente o que será enviado.
        const limpo: AppConfig = {
            ...draft,
            sitefCnpjLoja: normalizeCnpj(draft.sitefCnpjLoja),
            sitefCnpjSoftware: normalizeCnpj(draft.sitefCnpjSoftware),
        };
        // O log daqui é a INTENÇÃO (draft); a config efetiva — com campos
        // recusados revertidos — é logada e persistida pelo hook (N2).
        //
        // ⚠️ O token NÃO vai inteiro: este log é lido na própria tela oculta
        // ("Ver logs") e vai para o log remoto. Até 01/09 o
        // `JSON.stringify` despejava a AppConfig completa, com o
        // `sitefTlsToken` legível — contradizendo as outras duas defesas do
        // MESMO dado: o `redact()` do Java já mascara `TokenRegistro=` e o
        // painel Info mostra só "presente". Mantemos o comprimento porque é
        // o que ajuda a diagnosticar (token vazio × colado errado).
        const paraLog = {
            ...limpo,
            sitefTlsToken: limpo.sitefTlsToken.trim()
                ? `(${limpo.sitefTlsToken.trim().length} caracteres)`
                : '',
        };
        logInfo('config', `config submetida: ${JSON.stringify(paraLog)}`);
        const warnings = onSave(limpo);
        if (warnings.length > 0) {
            // Recusa de camada (N2): a tela FICA aberta — o operador
            // precisa ver que a troca não valeu. O draft re-sincroniza
            // com a config efetiva pelo useEffect de `config`.
            setTestResult(`⚠️ ${warnings.join('\n⚠️ ')}`);
            return;
        }
        // T-17: a config foi aceita, mas pode estar pela metade. A lista é
        // a MESMA da transação (missingSitefFields) — sem isto o operador
        // só descobria que faltava campo na primeira venda, com o device já
        // instalado. NÃO bloqueia: provisionamento é feito aos poucos, e
        // travar o save prenderia quem está no meio. A tela fica aberta
        // dizendo o que falta, que é o momento em que dá pra resolver.
        const pendentes = pendingSitefFields(limpo);
        if (pendentes.length > 0) {
            setTestResult(
                `⚠️ Salvo, mas ainda falta preencher: ${pendentes.join(', ')}. ` +
                    'O totem não vende sem esses campos.'
            );
            return;
        }
        if (fechar) {
            onClose();
        } else {
            setTestResult('Salvo e aplicado.');
        }
    };

    const handlePrintTest = run('Impressão', () => runPrintTest(config));
    const handleRawWidthProbe = run('Sonda de largura', runRawWidthProbe);
    const handleNfceTest = run('NFC-e teste', () => runNfceTest(config));

    /** 110/121/200 pelo hook; o desfecho também vai pro testResult. */
    const startInteractiveAdmin = async (
        modalidade: TefAdminModalidade,
        title: string
    ): Promise<void> => {
        setTestResult(await tefSession.start(modalidade, title));
    };

    /** Estorno (200) é DESTRUTIVO — confirmação explícita antes de tocar
     *  no SiTef (V05 §3: cancelamento pela própria aplicação). */
    const handleReversal = () => {
        Alert.alert(
            'Estorno TEF (200)',
            'Inicia um CANCELAMENTO de venda no SiTef. A CliSiTef vai ' +
                'pedir os dados da transação original (valor, data, NSU) e ' +
                'o dinheiro volta ao cliente. Confirma?',
            [
                { text: 'Cancelar', style: 'cancel' },
                {
                    text: 'Estornar',
                    style: 'destructive',
                    onPress: () =>
                        void startInteractiveAdmin('200', 'Estorno TEF (200)'),
                },
            ]
        );
    };

    const handleShowArchive = async () => {
        try {
            setArchive(await listRecentArchive());
        } catch (e: unknown) {
            setTestResult(`Listagem falhou: ${errMessage(e)}`);
        }
    };

    const handleReprint = async (which: ReprintTarget) => {
        try {
            setTestResult(await runReprint(which));
            setArchive(await listRecentArchive());
        } catch (e: unknown) {
            setTestResult(`Reimpressão falhou: ${errMessage(e)}`);
        }
    };

    // Mais recente PRIMEIRO: em campo (18/09, MK15 via TeamViewer) a caixa
    // cortava as últimas linhas e só o começo do log aparecia — justamente o
    // que menos interessa na hora do problema. A leitura continua sendo as
    // últimas 100 linhas do arquivo; só a ordem de exibição inverte.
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

    // Restaurar padrões: volta o RASCUNHO ao `getDefaultConfig(perfil)` —
    // a mesma função do primeiro boot, então não há segunda lista de valores
    // para divergir. Apaga todos os insumos do cliente e preserva o que é
    // fixo (CNPJ da automação, operador) e os drivers do perfil do device.
    //
    // ⚠️ NÃO salva sozinho, de propósito. Um totem em loja perde credenciais
    // que só a loja pode repor; deixar isso a um toque seria um jeito de
    // matar um device por engano. O operador confirma, revisa a tela e ainda
    // precisa tocar "Salvar e aplicar" — e "Fechar sem salvar" desfaz tudo.
    const handleRestaurarPadroes = () => {
        const perdidos = camposDoClientePreenchidos(draft);
        const corpo =
            perdidos.length > 0
                ? 'Vai APAGAR deste device:\n\n• ' +
                  perdidos.join('\n• ') +
                  '\n\nO CNPJ da automação e o operador são mantidos (são ' +
                  'fixos). Nada é salvo agora: revise e toque em "Salvar e ' +
                  'aplicar".'
                : 'Não há nenhum insumo de cliente preenchido — a config já ' +
                  'está nos padrões.';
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

    // O watchdog relança a MainActivity 10s depois de ela perder o foco —
    // é o que mantém o totem de pé sozinho, e é o que impede QUALQUER
    // manutenção: abriu as Configurações do Android, dez segundos depois o
    // totem puxa a tela de volta. Aqui ele sai de cena por um prazo.
    //
    // O Alert diz o preço inteiro de propósito: quem toca nisto está
    // desligando as três redes de uma vez, num aparelho que fica sozinho.
    const handleSuspendWatchdog = () => {
        Alert.alert(
            'Desligar o watchdog',
            'Enquanto estiver desligado o totem NÃO se recupera sozinho:\n\n' +
                '• não relança a tela se ela sair de foco\n' +
                '• não reinicia se a interface travar\n\n' +
                'É o que permite usar as Configurações do Android sem o ' +
                'totem puxar a tela de volta.\n\n' +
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

    // O kiosk é o que impede o operador de abrir QUALQUER coisa do Android.
    // Desligar é o caminho para trocar o Wi-Fi sem expor as Configurações a
    // quem passa na frente do totem — por isso mora aqui, atrás da senha, e
    // não numa allowlist de lock task que qualquer um alcançaria.
    const handleSuspendKiosk = () => {
        Alert.alert(
            'Desligar o kiosk',
            'O aparelho sai do modo quiosque:\n\n' +
                '• as Configurações do Android ficam acessíveis\n' +
                '• o cliente também consegue sair do totem\n\n' +
                'O totem continua na frente — para sair dele, aperte HOME.' +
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

    // Substituiu o "Remover Device Owner": remover o DO nunca foi o
    // objetivo, era só o pré-requisito. Enquanto o app for Device Owner o
    // Android RECUSA a desinstalação.
    const handleUninstallApp = () => {
        Alert.alert(
            'Desinstalar App',
            'Remove o Device Owner e abre o desinstalador do Android.\n\n' +
                '• o kiosk deixa de existir (não volta no boot)\n' +
                '• quem confirma a desinstalação é o próprio Android\n\n' +
                'É de MÃO ÚNICA por aqui: reprovisionar exige adb, com o ' +
                'aparelho SEM conta Google. Use só em manutenção ou antes ' +
                'de devolver o device.',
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

    const isMockTef = draft.tefDriver === 'mock';
    // G2 — a variante da lib manda na flag de homologação, não a config.
    const isProductionTefLib = TEF_LIB_VARIANT === 'producao';

    const renderOperacao = () => (
        <View>
            <Text style={styles.section}>URL do webapp</Text>
            <OptionRow<UrlPreset>
                options={
                    ['prod', 'staging', 'amplify', 'local', 'custom'] as const
                }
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

            <Text style={styles.section}>Tela</Text>
            <Field
                label="Escala"
                hint="layout em 1080 de largura, escalado para esta tela"
            >
                <OptionRow<ScreenScale>
                    options={['auto', 'nativa'] as const}
                    value={draft.screenScale}
                    onChange={(v) => set('screenScale', v)}
                />
            </Field>
            <Text style={styles.info} testID="config-screen-metrics">
                {describeScreen()}
                {draft.screenScale === 'nativa'
                    ? '\nNativa: o webapp usa a largura real em dp — telas ' +
                      'menores que 1080 dp cortam ou apertam o layout.'
                    : ''}
            </Text>

            <Text style={styles.section}>Impressora</Text>
            <Field label="Driver">
                <OptionRow<PrinterDriverName>
                    options={PRINTER_DRIVER_OPTIONS}
                    value={draft.printerDriver}
                    onChange={(v) => set('printerDriver', v)}
                />
            </Field>
            {draft.printerDriver === 'sunmi-k2' && (
                <Text style={styles.info}>
                    Impressora embutida da série K (AIDL). Sem o serviço, fica
                    offline.
                </Text>
            )}
            {draft.printerDriver === 'elgin-e1' && (
                <Text style={styles.info}>
                    Impressora embutida do Elgin MK15 (SDK E1). Só funciona
                    neste device; em outro, fica offline.
                </Text>
            )}
            {draft.printerDriver === 'gertec-topwise' && (
                <Text style={styles.info}>
                    Impressora dos quiosques Gertec (serviço Topwise). Sem o
                    serviço, fica offline.
                </Text>
            )}
            <Field
                label="Largura (dots)"
                hint={
                    draft.printerDriver === 'sunmi-k2'
                        ? '576 (F) = força 80 mm por ESC/POS cru (K2 Mini)'
                        : undefined
                }
            >
                <OptionRow<WidthOption>
                    options={
                        draft.printerDriver === 'sunmi-k2'
                            ? (['576', '384', '576 (F)'] as const)
                            : (['576', '384'] as const)
                    }
                    value={widthOptionOf(draft)}
                    onChange={(v) => {
                        set('printerWidth', v === '384' ? 384 : 576);
                        set('printerForceRaw', v === '576 (F)');
                    }}
                />
            </Field>
            {paper && draft.printerDriver === config.printerDriver && (
                <PaperHint
                    paper={paper}
                    chosen={draft.printerWidth}
                    forced={widthOptionOf(draft) === '576 (F)'}
                />
            )}
            <Field
                label="Imprimir via do cartão na venda"
                hint="vias 121/122 do TEF — desligado de fábrica (21/09)"
            >
                <OptionRow<'nao' | 'sim'>
                    options={['nao', 'sim'] as const}
                    value={draft.tefPrintSaleVias ? 'sim' : 'nao'}
                    onChange={(v) => set('tefPrintSaleVias', v === 'sim')}
                />
            </Field>
            <Text style={styles.info}>
                {draft.tefPrintSaleVias
                    ? 'A venda sai com 2 vias do cartão além do cupom de ' +
                      'fechamento e da NFC-e.'
                    : 'A venda sai só com o cupom de fechamento e a NFC-e. ' +
                      'O comprovante do cartão continua reimprimível pelo ' +
                      'menu 110 do TEF; cancelamento e reimpressão não ' +
                      'mudam.'}
            </Text>

            <Text style={styles.section}>TEF</Text>
            {draft.tefDriver === 'fiserv-sitef' &&
                TEF_LIB_VARIANT === 'simulado' && (
                    <Text style={styles.warn}>
                        ⚠️ Lib CliSiTef de HOMOLOGAÇÃO (simulado): NÃO cobra de
                        verdade — só fala com o SiTef_S/SitDemo.
                    </Text>
                )}
            <Field label="Driver">
                <OptionRow<TefDriver>
                    options={TEF_DRIVER_NAMES}
                    value={draft.tefDriver}
                    onChange={(v) => set('tefDriver', v)}
                />
            </Field>
            {!isMockTef && (
                <View>
                    <Field
                        label="Empresa (IdLoja)"
                        hint="8 caracteres — vem da loja"
                        help={{
                            titulo: 'Empresa / IdLoja',
                            texto:
                                'É o código da loja no cadastro SiTef dela, ' +
                                'com 8 caracteres. Quem fornece é a loja: ela ' +
                                'já é cliente Fiserv e o totem entra como mais ' +
                                'um terminal no cadastro que ela já tem.',
                        }}
                    >
                        <TextInput
                            style={styles.input}
                            autoCapitalize="characters"
                            value={draft.sitefEmpresa}
                            onChangeText={(v) => set('sitefEmpresa', v)}
                            placeholder="Empresa/loja SiTef (8 dígitos)"
                        />
                    </Field>
                    <Field
                        label="Endereço do SiTef (IPSiTef)"
                        hint="Em loja: tls-prod.fiservapp.com — SEM porta"
                        help={{
                            titulo: 'Endereço do SiTef',
                            texto:
                                'Em produção é um valor FIXO, igual em toda ' +
                                'loja: tls-prod.fiservapp.com, sem porta (usa ' +
                                '443 sozinho). NÃO peça à loja e NÃO troque ' +
                                'por um número de IP — o endereço aponta para ' +
                                'máquinas diferentes ao longo do dia, e fixar ' +
                                'o IP derruba o pagamento de forma ' +
                                'intermitente depois.\n\n' +
                                'Na bancada, aqui vai o IP do computador que ' +
                                'roda o SitDemo.',
                        }}
                    >
                        <TextInput
                            style={styles.input}
                            autoCapitalize="none"
                            value={draft.sitefHost}
                            onChangeText={(v) => set('sitefHost', v)}
                            placeholder="Endereço SiTef (IP[:porta])"
                        />
                    </Field>
                    <Field
                        label="CNPJ da loja"
                        hint="Vem da loja (ParmsClient=1)"
                        help={{
                            titulo: 'CNPJ da loja',
                            texto:
                                'É o CNPJ do estabelecimento onde o totem vai ' +
                                'ficar, e quem fornece é a própria loja.\n\n' +
                                'Pode ser digitado com ou sem máscara — o app ' +
                                'normaliza ao salvar e confere os dígitos ' +
                                'verificadores. CNPJ inválido é recusado no ' +
                                'save, não na venda.',
                        }}
                    >
                        <TextInput
                            testID="config-cnpj-loja"
                            style={styles.input}
                            keyboardType="numeric"
                            value={draft.sitefCnpjLoja}
                            onChangeText={(v) => set('sitefCnpjLoja', v)}
                            placeholder="00.000.000/0000-00"
                        />
                    </Field>
                    <Field
                        label="CNPJ da automação"
                        hint="Fixo — o mesmo em todo totem da frota"
                        help={{
                            titulo: 'CNPJ da automação',
                            texto:
                                'É o CNPJ da Takeat (ParmsClient=2), não o da ' +
                                'loja. Ele é o mesmo em toda a frota, já vem ' +
                                'preenchido de fábrica e foi o valor levado à ' +
                                'homologação da Fiserv.\n\n' +
                                'Por isso fica travado: não há motivo para ' +
                                'editá-lo num provisionamento, e um erro aqui ' +
                                'só apareceria na primeira venda.',
                        }}
                    >
                        {cnpjAutomacaoLivre ? (
                            <TextInput
                                testID="config-cnpj-automacao"
                                style={styles.input}
                                keyboardType="numeric"
                                value={draft.sitefCnpjSoftware}
                                onChangeText={(v) =>
                                    set('sitefCnpjSoftware', v)
                                }
                                placeholder="CNPJ da automação"
                            />
                        ) : (
                            <View style={styles.lockedRow}>
                                <Text
                                    testID="config-cnpj-automacao-travado"
                                    style={styles.lockedValue}
                                >
                                    {draft.sitefCnpjSoftware || '(vazio)'}
                                </Text>
                                <Text
                                    testID="config-cnpj-automacao-editar"
                                    style={styles.lockedEdit}
                                    accessibilityRole="button"
                                    onPress={() =>
                                        Alert.alert(
                                            'Editar o CNPJ da automação?',
                                            'Este valor é o mesmo em toda a ' +
                                                'frota e quase nunca muda. ' +
                                                'Só edite se a Takeat trocou ' +
                                                'de CNPJ — não é um dado da ' +
                                                'loja.',
                                            [
                                                {
                                                    text: 'Cancelar',
                                                    style: 'cancel',
                                                },
                                                {
                                                    text: 'Editar',
                                                    style: 'destructive',
                                                    onPress: () =>
                                                        setCnpjAutomacaoLivre(
                                                            true
                                                        ),
                                                },
                                            ]
                                        )
                                    }
                                >
                                    Editar
                                </Text>
                            </View>
                        )}
                    </Field>
                    <Field
                        label="Terminal (IdTerminal) · Operador"
                        hint="Terminal vem da loja · fora da faixa SE000900–SE000999"
                        help={{
                            titulo: 'Terminal e operador',
                            texto:
                                'O TERMINAL identifica ESTE aparelho no ' +
                                'cadastro da loja — é único por device e quem ' +
                                'fornece é a loja.\n\n' +
                                '⚠️ Não pode estar na faixa SE000900 a ' +
                                'SE000999, que é reservada pela homologação. ' +
                                'O app recusa salvar um valor dessa faixa.\n\n' +
                                'O OPERADOR é constante do fluxo de ' +
                                'autoatendimento e normalmente não se mexe.',
                        }}
                    >
                        <View style={styles.inlineRow}>
                            <TextInput
                                style={[styles.input, styles.inputGrow]}
                                value={draft.sitefTerminal}
                                onChangeText={(v) => set('sitefTerminal', v)}
                                placeholder={
                                    draft.tefDriver === 'fiserv-sitef'
                                        ? 'Terminal (obrigatório)'
                                        : 'Terminal (vazio = serial)'
                                }
                            />
                            <TextInput
                                style={[styles.input, styles.inputGrow]}
                                value={draft.sitefOperador}
                                onChangeText={(v) => set('sitefOperador', v)}
                                placeholder="Operador"
                            />
                        </View>
                    </Field>
                    <Field
                        label="Comunicação externa"
                        hint="⚠️ Em loja é 4 (TLS Fiserv). 0 é só bancada."
                        help={{
                            titulo: 'Comunicação externa — o erro mais caro',
                            texto:
                                '0 = SiTef local (bancada). 4 = TLS Fiserv ' +
                                '(loja).\n\n' +
                                '⚠️ Deixar em 0 numa loja é o erro que mais ' +
                                'custa viagem: o app NÃO reclama, porque 0 é ' +
                                'uma configuração válida — só que de bancada. ' +
                                'O totem simplesmente nunca fala com a ' +
                                'Fiserv, e o sintoma na venda é "Sem conexao ' +
                                'Servidor".\n\n' +
                                'Confira duas vezes, e confira de novo no ' +
                                'resumo de provisionamento (aba Rig) antes de ' +
                                'vender.',
                        }}
                    >
                        <OptionRow<SitefComExterna>
                            options={['0', '4'] as const}
                            value={draft.sitefComExterna}
                            onChange={(v) => set('sitefComExterna', v)}
                        />
                    </Field>
                    {/* T-13: com a lib de PRODUÇÃO embarcada, o '0' aponta
                        pra um SiTef dedicado que não existe em campo. É o
                        estado mais provável de um device que volta da
                        bancada: a config salva vence o default e nada mais
                        no sistema reclama — o HELLO diz `tef: true` (só
                        checa se a lib carregou) e o cliente vê "TEF
                        indisponível". AVISO, não trava: é justamente com
                        '0' que se faz o smoke da lib de produção contra o
                        SitDemo, e travar aqui impediria o próprio teste
                        que decide o resto da migração. */}
                    {isProductionTefLib && draft.sitefComExterna === '0' && (
                        <Text style={styles.warn}>
                            ⚠️ Lib de PRODUÇÃO com comunicação externa 0: o
                            totem vai procurar um SiTef dedicado. Em loja o
                            valor é 4 (TLS Fiserv) — o 0 só serve para bancada
                            contra o SitDemo.
                        </Text>
                    )}
                    {draft.sitefComExterna === '4' && (
                        <View>
                            <Field
                                label="TokenRegistro (credencial TLS)"
                                hint="Token PURO, vem da loja — um por aparelho"
                                help={{
                                    titulo: 'TokenRegistro',
                                    texto:
                                        'É a credencial TLS do terminal, gerada ' +
                                        'no gerenciamento da Fiserv. Quem fornece ' +
                                        'é a loja, e é UM POR APARELHO — dois ' +
                                        'totens na mesma loja são dois terminais ' +
                                        'e dois tokens.\n\n' +
                                        '⚠️ Tem que ser o token PURO, no formato ' +
                                        '1234-5678-9012-3456. Se vier no registro ' +
                                        'completo (1.00; token; data;), o ";" ' +
                                        'quebra o separador de parâmetros e a ' +
                                        'configuração chega truncada na ' +
                                        'biblioteca. O app recusa salvar nesse ' +
                                        'formato.',
                                }}
                            >
                                <TextInput
                                    style={styles.input}
                                    testID="config-sitef-tls-token"
                                    value={draft.sitefTlsToken}
                                    onChangeText={(v) =>
                                        set('sitefTlsToken', v)
                                    }
                                    autoCapitalize="none"
                                    placeholder="TokenRegistro do TLS Fiserv"
                                />
                            </Field>
                            <Field label="Certificado CA (.pem)">
                                <TextInput
                                    style={styles.input}
                                    testID="config-sitef-ca-cert"
                                    value={draft.sitefCaCertPath}
                                    onChangeText={(v) =>
                                        set('sitefCaCertPath', v)
                                    }
                                    autoCapitalize="none"
                                    placeholder="Caminho do CA (ca_cert.pem)"
                                />
                            </Field>
                        </View>
                    )}
                </View>
            )}
            <Field
                label="Backend do report"
                hint="Vazio = produção. Preenchido = bancada."
                help={{
                    titulo: 'Backend do report',
                    texto:
                        'Para onde o totem avisa que a venda saiu. Vazio ' +
                        'significa o backend de PRODUÇÃO — é o normal em ' +
                        'loja.\n\n' +
                        'Se ficar apontando para um endereço de bancada, o ' +
                        'pagamento aprova e ESTORNA sozinho em seguida: o ' +
                        'totem não consegue avisar, e por segurança devolve o ' +
                        'dinheiro. O sintoma parece defeito e é proteção.',
                }}
            >
                <TextInput
                    style={styles.input}
                    autoCapitalize="none"
                    value={draft.tefBackendUrl}
                    onChangeText={(v) => set('tefBackendUrl', v)}
                    placeholder="Backend do report (vazio = produção)"
                />
            </Field>
            <Text style={styles.info}>
                Tem que ser o MESMO backend que o webapp usa.
            </Text>
        </View>
    );

    const renderAcoes = () => (
        <View>
            <Text style={styles.section}>Reimpressão</Text>
            <View style={styles.buttonGrid}>
                <ActionButton
                    label="Reimprimir último"
                    onPress={() => void handleReprint('last')}
                />
                <ActionButton
                    label="Reimprimir última via TEF"
                    onPress={() => void handleReprint('last-tef')}
                />
                <ActionButton
                    label="Reimprimir última NFC-e"
                    onPress={() => void handleReprint('last-nfce')}
                />
                <ActionButton
                    label="Ver últimos comprovantes"
                    onPress={() => void handleShowArchive()}
                />
            </View>
            {archive !== null && (
                <View style={styles.logBox}>
                    {archive.length === 0 && (
                        <Text style={styles.info}>
                            (nenhum comprovante arquivado ainda)
                        </Text>
                    )}
                    {archive.map((entry) => (
                        <TouchableOpacity
                            key={entry.seq}
                            onPress={() => void handleReprint(entry.seq)}
                        >
                            <Text style={styles.logText}>
                                Nº {entry.seq} · {entry.type}
                                {entry.sessionId
                                    ? ` · sessão ${entry.sessionId}`
                                    : ''}{' '}
                                · toque p/ reimprimir
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>
            )}

            <Text style={styles.section}>Admin TEF</Text>
            <View style={styles.buttonGrid}>
                {!isMockTef && (
                    <ActionButton
                        testID="config-tef-admin-110"
                        label="Menu admin TEF (110)"
                        onPress={() =>
                            void startInteractiveAdmin(
                                '110',
                                'Menu admin TEF (110)'
                            )
                        }
                    />
                )}
                {!isMockTef && (
                    <ActionButton
                        testID="config-tef-trace-121"
                        label="Enviar trace TEF (121)"
                        onPress={() =>
                            void startInteractiveAdmin(
                                '121',
                                'Enviar trace TEF (121)'
                            )
                        }
                    />
                )}
                <ActionButton
                    testID="config-tef-trace-export"
                    label="Exportar trace TEF (.dmp)"
                    onPress={() =>
                        void run('Exportar trace TEF', runExportTefTrace)()
                    }
                />
                {!isMockTef && (
                    <ActionButton
                        testID="config-tef-estorno"
                        label="Estorno TEF (200)"
                        variant="danger"
                        onPress={handleReversal}
                    />
                )}
            </View>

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
                Apaga os insumos da loja (CNPJ, terminal, token, endereços) e
                volta drivers e URL ao padrão do aparelho. Mantém o CNPJ da
                automação, que é fixo. Pede confirmação e só vale depois de
                "Salvar e aplicar".
            </Text>

            <Text style={styles.section}>Kiosk</Text>
            {/* ⚠️ Estes DOIS valem na hora, diferente das Flags de bancada
                logo acima, que são rascunho até o "Salvar e aplicar". O aviso
                embaixo diz isso — um controle que parece rascunho e age na
                hora engana quem opera. */}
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
                        Neste Android, sem Device Owner, o watchdog, o
                        auto-restart do TEF e o boot não conseguem trazer a tela
                        do totem de volta. Libere o &quot;Sobrepor a outros
                        apps&quot; para o Totem Takeat.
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
            <Text style={styles.info}>{protecoesResumo}</Text>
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
                Enquanto o watchdog estiver fora, uma faixa no topo da tela
                avisa. Desligue o kiosk para usar as Configurações do Android
                (Wi-Fi, por exemplo) e o watchdog para o totem parar de puxar a
                tela de volta. &quot;Desinstalar App&quot; remove o Device Owner
                e abre o desinstalador do sistema: é de mão única, e voltar
                exige adb num aparelho sem conta Google.
            </Text>

            <AppUpdateSection />
        </View>
    );

    const renderRig = () => (
        <View>
            {isMockTef && (
                <>
                    <Text style={styles.section}>Cenário mock</Text>
                    <Field label="Desfecho da transação mock">
                        <OptionRow<TefMockScenario>
                            options={
                                [
                                    'aprovado',
                                    'negado',
                                    'timeout',
                                    'queda',
                                    'cancelado',
                                ] as const
                            }
                            value={draft.tefMockScenario}
                            onChange={(v) => set('tefMockScenario', v)}
                        />
                    </Field>
                </>
            )}

            {!isMockTef && (
                <>
                    <Text style={styles.section}>Flags de bancada</Text>
                    <Field label="Homologação (EmAmbienteDeHomologacao=1)">
                        {isProductionTefLib ? (
                            // G2: com a lib de produção embarcada o toggle
                            // some — o parâmetro já é suprimido no
                            // buildConfigureParams, e um controle que não
                            // controla nada engana quem opera.
                            <Text style={styles.warn}>
                                Bloqueado: lib de PRODUÇÃO embarcada. O
                                parâmetro não é emitido — use um build de
                                homologação para bancada.
                            </Text>
                        ) : (
                            <OptionRow<'nao' | 'sim'>
                                options={['nao', 'sim'] as const}
                                value={draft.sitefHomologacao ? 'sim' : 'nao'}
                                onChange={(v) =>
                                    set('sitefHomologacao', v === 'sim')
                                }
                            />
                        )}
                    </Field>
                    <Field label="Sem pinpad (PinPad.MAC=NENHUM)">
                        <OptionRow<'nao' | 'sim'>
                            options={['nao', 'sim'] as const}
                            value={draft.sitefSemPinpad ? 'sim' : 'nao'}
                            onChange={(v) => set('sitefSemPinpad', v === 'sim')}
                        />
                    </Field>
                    <Text style={styles.info}>
                        {isProductionTefLib
                            ? 'Sem pinpad segue disponível só para o smoke ' +
                              'isolado do configure — JAMAIS com cliente na ' +
                              'frente.'
                            : 'Ambas JAMAIS em produção — só emulador/bancada.'}
                    </Text>
                </>
            )}

            <Text style={styles.section}>Testes</Text>
            <View style={styles.buttonGrid}>
                <ActionButton
                    label="Imprimir cupom teste"
                    onPress={() => void handlePrintTest()}
                />
                {config.printerDriver === 'sunmi-k2' && (
                    <ActionButton
                        testID="config-raw-width-probe"
                        label="Sonda FORCE 576 (80 mm)"
                        onPress={() => void handleRawWidthProbe()}
                    />
                )}
                <ActionButton
                    label="NFC-e teste"
                    onPress={() => void handleNfceTest()}
                />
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
                // ScrollView da tela) — a View de antes cortava em 320 px
                // sem rolar e escondia o fim do log.
                <ScrollView style={styles.logBox} nestedScrollEnabled>
                    <Text style={styles.logText}>{logText}</Text>
                </ScrollView>
            )}

            <Text style={styles.section}>Info</Text>
            <Text style={styles.info}>
                appVersion: {APP_VERSION}
                {'\n'}perfil device: {getDeviceProfile().name} (
                {readDeviceInfo().model || '?'}){'\n'}
                protocolVersion: {PROTOCOL_VERSION}
                {'\n'}URL ativa: {activeUrl}
                {'\n'}capabilities:{' '}
                {Object.entries(getCapabilities())
                    .map(([key, value]) => `${key}=${value}`)
                    .join(', ')}
                {'\n'}lib TEF: declarada={TEF_LIB_VARIANT} · lib diz=
                {libCheck ? libCheck.detected : '(indisponível)'}
                {libCheck?.mismatch ? ' ⚠️ DIVERGEM — NÃO OPERAR' : ''}
                {'\n'}último HELLO: {lastHello ?? '(nenhum)'}
                {'\n'}dead-letter (impressão):{' '}
                {deadLetter === null ? '?' : `${deadLetter} job(s)`}{' '}
                {deadLetter ? '⚠️ comprovante(s) perdido(s)' : ''}
            </Text>

            {/* T-16: os valores já estavam todos na tela, espalhados entre
                Operação e Rig, sem nada dizendo quais combinações são
                perigosas. Aqui ficam juntos e sinalizados — é a conferência
                de antes do smoke, e de antes de o device sair para a loja. */}
            <Text style={styles.section}>Provisionamento</Text>
            {buildProvisioningSummary(draft, isProductionTefLib, {
                model: readDeviceInfo().model,
                profileName: getDeviceProfile().name,
                profilePrinterDriver: getDeviceProfile().defaults.printerDriver,
            }).map((row) => (
                <Text
                    key={row.label}
                    testID={`provisioning-${row.label}`}
                    style={row.warn ? styles.warn : styles.info}
                >
                    {row.warn ? '⚠️ ' : ''}
                    {row.label}: {row.value}
                </Text>
            ))}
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
                    <Text style={styles.title}>Configuração do totem</Text>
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
                        {tab === 'rig' && renderRig()}
                    </ScrollView>

                    {testResult !== '' && (
                        <Text
                            testID="config-test-result"
                            style={[
                                styles.testResult,
                                // Bancada 02/09: os desfechos das funções
                                // ADMIN vêm PREFIXADOS pelo rc ('… rc 0 (ok) —
                                // ⚠️ comprovante NÃO saiu'), então o startsWith
                                // nunca casava e uma via que NÃO saiu era
                                // pintada de VERDE DE SUCESSO. Casa em
                                // qualquer posição, e ⏳ (job vivo, ainda na
                                // fila) também não é sucesso.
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
                    <TefPromptModal
                        visible={tefSession.session !== null}
                        title={tefSession.title}
                        session={tefSession.session ?? EMPTY_TEF_SESSION}
                        running={tefSession.running}
                        result={tefSession.result}
                        onReply={tefSession.reply}
                        onAbort={() => void runTefAdminAbort()}
                        onClose={tefSession.close}
                    />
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
    inlineRow: {
        flexDirection: 'row',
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
    inputGrow: {
        flex: 1,
        marginRight: 8,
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
    lockedRow: {
        alignItems: 'center',
        backgroundColor: '#f2f2f2',
        borderColor: '#ddd',
        borderRadius: 4,
        borderWidth: 1,
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingHorizontal: 10,
        paddingVertical: 9,
    },
    lockedValue: {
        color: '#444',
        fontSize: 13,
    },
    lockedEdit: {
        color: '#2b5fa8',
        fontSize: 13,
        fontWeight: '700',
        paddingHorizontal: 6,
        paddingVertical: 2,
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
    // Também usado no aviso da lib simulada (seção TEF) — a chave faltava
    // no StyleSheet (bug latente: o texto renderizava sem estilo).
    warn: {
        color: '#b45309',
        fontSize: 13,
        fontWeight: '600',
        marginTop: 2,
    },
});
