// ABOUTME: Config persistente do totem — chaves tipadas com defaults
// por perfil de device (factory em src/device/profiles.ts), gravadas em
// AsyncStorage. Precedência: config salva > perfil do device > neutro.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DeviceProfile, getDeviceProfile } from '../device/profiles';
import { MockPrinterHealth } from '../printing/mock/MockPrinterDriver';
import {
    PRINTER_DRIVER_NAMES,
    type PrinterDriverName,
} from '../printing/types';
import { TEF_DRIVER_NAMES, type TefDriverName } from '../tef/types';
import { sendRemoteAlert } from '../utils/remoteLog';

const STORAGE_KEY = '@totem:config';

// ⚠️ TODO(time): domínio de staging AINDA NÃO EXISTE (NXDOMAIN em 22/07,
// confirmado no 8.8.8.8) — o time precisa provisionar. Enquanto isso o preset
// `staging` não carrega; use `local` ou `custom`. Ver docs/dev-setup.md.
export const STAGING_URL = 'https://totemstaging.takeat.app';

// Webapp local = **dist buildado** (`npm run build` + `npm run preview`, Vite
// na 4173) — NÃO o servidor de dev.
// ⚠️ Verificado no K2 real (22/07): o WebView 62 não roda o `npm run dev` —
// `/@vite/client` é ESM ("Unexpected token import") e os fontes vêm sem
// transpilar ("Unexpected token ." do optional chaining). O
// @vitejs/plugin-legacy só age no `vite build`. Com o dist na 4173 o webapp
// carrega e renderiza (é o mesmo bundle legacy do gate G1).
// `localhost` pressupõe `adb reverse tcp:4173 tcp:4173`, que só funciona com
// AVD ou device por USB — sobre adb de REDE o reverse não existe; nesse caso
// use `custom` com o IP do desktop. Ver docs/dev-setup.md §"As 3 vias".
export const LOCAL_URL = 'http://localhost:4173';

// Deploy da branch `feat/webview-legacy` do self-service no AWS Amplify — o
// alvo que a operação mais usa hoje (22/09/26) enquanto `auto.takeat.app` não
// recebe a branch. Host fora de `takeat.app`: a allowlist de navegação o
// aceita por ser o host ATIVO do webapp (isAllowedUrl/totemHost), não por
// sufixo.
export const AMPLIFY_URL =
    'https://feat-webview-legacy.dpcevb4bralhw.amplifyapp.com';

/** `prod` = o que o build definiu (default do flavor, sobrescrevível com
 *  `-PtotemUrl`/env `TOTEM_URL`) — é o preset de fábrica. Os outros
 *  ignoram o build e apontam pro alvo fixo. */
export type UrlPreset = 'prod' | 'staging' | 'amplify' | 'local' | 'custom';
// Unions de nome de driver: fonte única nas camadas donas (printing/tef);
// re-exportados aqui pra tela oculta. `TefDriver` mantém o nome antigo
// (o novo canônico é TefDriverName — a interface do driver é outra coisa).
export type { PrinterDriverName };
export type TefDriver = TefDriverName;
export type SitefComExterna = '0' | '4';
export type ScreenScale = 'auto' | 'nativa';
export type TefMockScenario =
    'aprovado' | 'negado' | 'timeout' | 'queda' | 'cancelado';

export interface AppConfig {
    urlPreset: UrlPreset;
    customUrl: string;
    printerDriver: PrinterDriverName;
    /** Saúde simulada do driver mock — testa erros da fila/webapp. */
    printerMockHealth: MockPrinterHealth;
    printerTcpHost: string;
    printerTcpPort: string;
    printerWidth: 576 | 384;
    /** "576 (F)" na tela oculta: cupom sai como raster ESC/POS cru com
     *  GS W 576 (sunmi-k2), por cima da janela de 58 mm do K2 Mini. Só
     *  vale com printerWidth 576. */
    printerForceRaw: boolean;
    tefDriver: TefDriver;
    tefMockScenario: TefMockScenario;
    /** Backend do report de pagamento — vazio = produção (BASE_URL).
     *  Tem que apontar pro MESMO backend que o webapp usa. */
    tefBackendUrl: string;
    sitefHost: string;
    sitefCnpjLoja: string;
    sitefCnpjSoftware: string;
    sitefTerminal: string;
    /** Empresa SiTef (8 dígitos alfanuméricos) — IdLoja da CliSiTef. */
    sitefEmpresa: string;
    /** Operador informado à CliSiTef (fixo no AA). */
    sitefOperador: string;
    /** comExterna: '0' SitDemo/dedicado (rig) · '4' TLS Fiserv (produção).
     *  O valor salvo segue numérico por compat (devices antigos com '4'
     *  continuam significando "TLS ligado"); a EMISSÃO pro configure usa a
     *  forma nominal documentada (`TipoComunicacaoExterna=SSL`) — ver
     *  buildConfigureParams. */
    sitefComExterna: SitefComExterna;
    /** Caminho do certificado CA do TLS (`CaminhoCertificadoCA` — doc
     *  oficial "configurando_certificado_ca"). Só é emitido com comExterna
     *  '4'. O `.pem` em si vem da Fiserv no credenciamento; até lá o campo
     *  fica vazio (provisionamento grava o arquivo e aponta o caminho
     *  aqui). */
    sitefCaCertPath: string;
    /** Token de registro de terminal do TLS Fiserv (Projeto TLS 1.07).
     *  Preenchido, o comExterna '4' emite a forma de PRODUÇÃO
     *  (`TipoComunicacaoExterna=TLSGWP` + `TokenRegistro`) — é o que a
     *  S21 do roteiro valida; vazio, cai na forma SSL/CA da doc pública.
     *  O token vem do gerenciamento TLS da Fiserv (credenciamento). */
    sitefTlsToken: string;
    /** `EmAmbienteDeHomologacao=1` da CliSiTef (VRS-258 §9.15) — o
     *  parâmetro que o laboratório da Software Express usa pra confirmar
     *  que a venda só é concretizada após a impressão/finalização (3.5).
     *  ⚠️ JAMAIS em produção: introduz uma mensagem extra no fluxo. */
    sitefHomologacao: boolean;
    /** Rig SEM pinpad (emulador/bancada): manda `PinPad.MAC=NENHUM` no
     *  configure, o único jeito de a CliSiTef não varrer APOS→USB→BT e
     *  morrer em "31 - Erro Pinpad"/−43. Cai em transação DIGITADA
     *  (VRS-258 §6.14.2). ⚠️ JAMAIS em produção: o totem tem pinpad. */
    sitefSemPinpad: boolean;
    /** Vias 121/122 na VENDA — **default `false` desde 21/09**. Não afeta as
     *  administrativas (110/200), e o texto das vias segue no journal.
     *  Existe como interruptor porque a homologação AA rodou COM elas. */
    tefPrintSaleVias: boolean;
    /** `auto`: o webapp trava a largura lógica em 1080 e escala para a tela
     *  (mesma proporção do Full HD @160). `nativa` desliga a escala — rollback
     *  por aparelho, sinalizado ao webapp por `TakeatEscala/nativa` no UA. */
    screenScale: ScreenScale;
}

export const DEFAULT_CONFIG: AppConfig = {
    urlPreset: 'prod',
    customUrl: '',
    printerDriver: 'mock',
    printerMockHealth: 'ok',
    printerTcpHost: '',
    printerTcpPort: '9100',
    printerWidth: 576,
    printerForceRaw: false,
    tefDriver: 'mock',
    tefMockScenario: 'aprovado',
    tefBackendUrl: '',
    sitefHost: '',
    sitefCnpjLoja: '',
    // ⚠️ O ÚNICO campo de SiTef com default preenchido, e de propósito:
    // `ParmsClient=2` é o CNPJ da EMPRESA DE AUTOMAÇÃO (nós), não da loja.
    // Ele é o mesmo em toda a frota e é o valor que foi à homologação da
    // Fiserv (TAKEAT TECNOLOGIA LTDA, 37.511.891/0001-50 — ver
    // docs/dev/homologacao/documento-de-resposta.md §Identificação).
    //
    // Os outros campos de SiTef seguem vazios porque são POR LOJA / POR
    // DEVICE e quem preenche é o provisionamento; um default ali faria um
    // totem sair da caixa apontando para a loja de outro cliente. Aqui é o
    // contrário: deixar vazio só cria um passo manual que sempre tem a
    // mesma resposta — e um jeito de errar digitando.
    //
    // Vale para instalação NOVA. Device com config já salva mantém o que
    // está no AsyncStorage (`{...defaults, ...saved}` em loadConfig).
    sitefCnpjSoftware: '37511891000150',
    sitefTerminal: '',
    sitefEmpresa: '',
    sitefOperador: '0001',
    sitefComExterna: '0',
    sitefCaCertPath: '',
    sitefTlsToken: '',
    sitefHomologacao: false,
    sitefSemPinpad: false,
    tefPrintSaleVias: false,
    screenScale: 'auto',
};

/** Defaults efetivos = neutro + hardware do perfil do device (factory).
 *  O DEFAULT_CONFIG cru fica como base neutra (drivers mock) p/ testes. */
export const getDefaultConfig = (
    profile: DeviceProfile = getDeviceProfile()
): AppConfig => ({
    ...DEFAULT_CONFIG,
    ...profile.defaults,
});

/**
 * Config salva pode carregar driver de uma versão ANTERIOR do app (ex.:
 * um driver aposentado, como o m-SiTef). Sem normalizar, o nome órfão
 * vence o default do perfil, o registry não resolve, `getActive()` devolve
 * null e o device perde a camada SILENCIOSAMENTE (capabilities=false → o
 * webapp cai no HTTP). Driver desconhecido → default do perfil.
 */
const normalizeDrivers = (
    config: AppConfig,
    defaults: AppConfig
): AppConfig => {
    const known = (list: readonly string[], value: string): boolean =>
        list.includes(value);
    return {
        ...config,
        printerDriver: known(PRINTER_DRIVER_NAMES, config.printerDriver)
            ? config.printerDriver
            : defaults.printerDriver,
        tefDriver: known(TEF_DRIVER_NAMES, config.tefDriver)
            ? config.tefDriver
            : defaults.tefDriver,
    };
};

/** Campos de INSUMO DO CLIENTE — o que "restaurar padrões" apaga.
 *
 *  Regra (decisão do time, 02/09): restaurar apaga **tudo que veio da loja
 *  ou da bancada** e preserva só o que é fixo e sabidamente certo — hoje o
 *  `sitefCnpjSoftware` (CNPJ da automação, o mesmo em toda a frota) e o
 *  `sitefOperador`, que é constante do AA.
 *
 *  A lista existe para o AVISO: o operador vê, nome por nome, o que vai
 *  perder antes de confirmar. Os VALORES vêm do `getDefaultConfig(profile)`,
 *  não daqui — duas fontes divergiriam, e a divergência apareceria como
 *  "restaurei e sobrou lixo". */
export const CAMPOS_DO_CLIENTE: { campo: keyof AppConfig; rotulo: string }[] = [
    { campo: 'sitefCnpjLoja', rotulo: 'CNPJ da loja' },
    { campo: 'sitefEmpresa', rotulo: 'Empresa / IdLoja' },
    { campo: 'sitefTerminal', rotulo: 'Terminal' },
    { campo: 'sitefTlsToken', rotulo: 'TokenRegistro (credencial TLS)' },
    { campo: 'sitefCaCertPath', rotulo: 'Certificado CA' },
    { campo: 'sitefHost', rotulo: 'Endereço do SiTef' },
    { campo: 'tefBackendUrl', rotulo: 'Backend do report' },
    { campo: 'customUrl', rotulo: 'URL custom do webapp' },
    { campo: 'printerTcpHost', rotulo: 'Host da impressora de rede' },
];

/** Quais campos de cliente estão preenchidos agora — alimenta o aviso do
 *  restaurar com o que REALMENTE vai ser perdido neste device. */
export const camposDoClientePreenchidos = (config: AppConfig): string[] =>
    CAMPOS_DO_CLIENTE.filter(
        ({ campo }) => String(config[campo] ?? '').trim() !== ''
    ).map(({ rotulo }) => rotulo);

export const loadConfig = async (
    profile: DeviceProfile = getDeviceProfile()
): Promise<AppConfig> => {
    const defaults = getDefaultConfig(profile);
    // Fora do try para o relato distinguir "nunca foi configurado" de "a
    // config existia e não foi lida" — é a diferença inteira entre um totem
    // novo e um que voltou sozinho para o driver errado.
    let raw: string | null = null;
    try {
        raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (!raw) {
            return defaults;
        }
        // Config salva na tela oculta vence os defaults do perfil — exceto
        // driver que não existe mais (normalizeDrivers).
        const saved = JSON.parse(raw) as Partial<AppConfig>;
        return normalizeDrivers({ ...defaults, ...saved }, defaults);
    } catch (err) {
        // Antes: `catch { return defaults }`, mudo. Falha de leitura ou JSON
        // corrompido devolvia o totem calado aos defaults do perfil —
        // INCLUSIVE tefDriver e printerDriver — sem registro em lugar nenhum.
        // O chamador (useAppConfig) nunca chega a ver este erro, então o
        // relato tem que sair daqui.
        sendRemoteAlert(
            'config_load_failed',
            `config do totem nao pode ser lida — caiu nos defaults do perfil ${profile.name}`,
            {
                key: STORAGE_KEY,
                hadRaw: raw != null,
                parseError: err instanceof Error ? err.message : String(err),
            }
        );
        return defaults;
    }
};

export const saveConfig = async (config: AppConfig): Promise<void> => {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(config));
};

/** URL efetiva do WebView conforme o preset. */
export const resolveWebappUrl = (
    config: AppConfig,
    buildConfigUrl: string
): string => {
    if (config.urlPreset === 'staging') {
        return STAGING_URL;
    }
    if (config.urlPreset === 'amplify') {
        return AMPLIFY_URL;
    }
    if (config.urlPreset === 'local') {
        return LOCAL_URL;
    }
    if (config.urlPreset === 'custom' && config.customUrl.trim() !== '') {
        return config.customUrl.trim();
    }
    return buildConfigUrl;
};

// Senha da tela oculta: hash djb2 hardcoded (evita plaintext no bundle).
// Definida pelo time em 01/09/26, substituindo a provisória `totem1234`,
// que estava escrita em docs e no tracker — ou seja, era pública. A tela
// que ela protege troca driver de TEF, host do SiTef, CNPJ e SAI DO
// KIOSK; num totem de loja, isso é a diferença entre um totem e um
// terminal aberto no salão.
//
// ⚠️ djb2 é hash de TABELA, não de senha: é 32 bits e sem sal, então
// quem tiver o APK acha uma colisão em segundos. Isto NÃO protege contra
// alguém que abre o binário — protege contra a senha circular por aí em
// texto puro. Se um dia a ameaça for o binário, o caminho é tirar a
// senha do APK (provisionamento) e não trocar o algoritmo.
//
// ⚠️ Rotação: a senha vigente circulou em TEXTO PURO nos testes do repo
// até 09/09/26 (P1 da auditoria); trocá-la é decisão do time e exige
// gerar novo hash aqui + distribuir APK novo na frota.
export const PASSWORD_HASH = 3841071161;

export const djb2 = (value: string): number => {
    let hash = 5381;
    for (let i = 0; i < value.length; i++) {
        hash = (hash * 33) ^ value.charCodeAt(i);
    }
    return hash >>> 0;
};

/** Hash injetável só para TESTE (senha-dummy com djb2 calculado no
 *  teste) — produção sempre usa o default. */
export const checkPassword = (
    attempt: string,
    hash: number = PASSWORD_HASH
): boolean => djb2(attempt) === hash;

// Faixa de terminal reservada pela homologação (roteiro AA/V05 — "Não
// utilizar da faixa entre SE000900 e SE000999 na identificação de
// terminal"). O `sitefTerminal` da tela oculta é validado contra isso no
// save.
const FORBIDDEN_TERMINAL_RE = /^SE0009[0-9]{2}$/i;

/** Erro de validação da config no save (null = ok). */
export const validateSitefTerminal = (terminal: string): string | null => {
    if (FORBIDDEN_TERMINAL_RE.test(terminal.trim())) {
        return (
            `Terminal ${terminal.trim()} está na faixa reservada ` +
            'SE000900–SE000999 (proibida pela homologação). Use outro ' +
            'identificador.'
        );
    }
    return null;
};

/** Tira máscara e caixa do CNPJ: a lib recusa minúscula explicitamente
 *  (`CNPJ contem letra minuscula` no binário da 117.123) e nunca deve
 *  receber pontuação. Quem provisiona digita numa touchscreen e cola do
 *  cadastro — `45.623.763/0001-30` chegaria inteiro no `ParmsClient`.
 *
 *  Alfanumérico de propósito: o CNPJ passa a aceitar letras na base a
 *  partir de 2026, e a própria mensagem da lib ("contém letra minúscula")
 *  mostra que letra é esperada — maiúscula. */
export const normalizeCnpj = (cnpj: string): string =>
    cnpj.replace(/[^0-9A-Za-z]/g, '').toUpperCase();

/** Dígitos verificadores do CNPJ (mod 11), na regra que vale para o
 *  numérico E para o alfanumérico: o valor de cada caractere é o código
 *  ASCII menos 48 — para '0'–'9' isso dá o próprio dígito, então o
 *  numérico é um caso particular. Os dois DV são sempre dígitos.
 *
 *  Por que existe: até a 117.112 o CNPJ passava direto; a **117.123 passou
 *  a conferir o DV** e a descartar a configuração inteira quando não bate
 *  (`CNPJ digito 1 nao confere`, `Dados invalidos. Configuracao
 *  descartada`). Um dígito errado no provisionamento derruba o configure —
 *  e o sintoma chega como `CONFIG_ERROR_11`, longe da causa. */
const cnpjCheckDigits = (base: string): string => {
    const value = (char: string): number => char.charCodeAt(0) - 48;
    const digit = (chars: string, weights: number[]): number => {
        const sum = weights.reduce(
            (acc, weight, i) => acc + value(chars[i]) * weight,
            0
        );
        const rest = sum % 11;
        return rest < 2 ? 0 : 11 - rest;
    };
    const dv1 = digit(base, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    const dv2 = digit(`${base}${dv1}`, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    return `${dv1}${dv2}`;
};

/** `true` se o CNPJ (já normalizado) tem 14 posições e DV coerente.
 *  Rejeita a base toda repetida (`00000000000000` e afins), que passa no
 *  mod 11 mas não é CNPJ. */
export const isValidCnpj = (cnpj: string): boolean => {
    const clean = normalizeCnpj(cnpj);
    if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(clean)) {
        return false;
    }
    if (/^(.)\1{13}$/.test(clean)) {
        return false;
    }
    return cnpjCheckDigits(clean.slice(0, 12)) === clean.slice(12);
};

/** Guard dos CNPJs do `ParmsClient` no save. Vazio passa: o campo só é
 *  obrigatório na hora da transação (`validateConfig` em params.ts), e
 *  bloquear o save de um device meio provisionado atrapalharia quem está
 *  configurando aos poucos. O que não pode é salvar um CNPJ **inválido** e
 *  descobrir isso no `CONFIG_ERROR_11` da primeira venda. */
export const validateSitefCnpjs = (config: AppConfig): string | null => {
    if (config.tefDriver !== 'fiserv-sitef') {
        return null;
    }
    const campos: [string, string][] = [
        ['CNPJ da loja', config.sitefCnpjLoja],
        ['CNPJ da automação', config.sitefCnpjSoftware],
    ];
    for (const [label, valor] of campos) {
        if (valor.trim() !== '' && !isValidCnpj(valor)) {
            return (
                `${label} inválido (${valor.trim()}). A CliSiTef 7.0.117.123 ` +
                'confere o dígito verificador e descarta a configuração ' +
                'inteira quando não bate — a venda falharia com ' +
                'CONFIG_ERROR_11. Confira o número.'
            );
        }
    }
    return null;
};

/** Guard do TLS Fiserv no save (achado F7 da auditoria 19/08):
 *  comExterna '4' sem TokenRegistro E sem certificado CA faria o
 *  buildConfigureParams emitir `TipoComunicacaoExterna=SSL` puro — que
 *  quase certamente não conecta ao gateway e falha de forma obscura no
 *  provisionamento. Bloqueia o save até preencher um dos dois (ou voltar
 *  pra '0'). Só vale com o driver fiserv-sitef: com o mock os campos
 *  sitef* nem aparecem na tela, e um resíduo salvo não é emitido. */
export const validateSitefTls = (config: AppConfig): string | null => {
    if (
        config.tefDriver === 'fiserv-sitef' &&
        config.sitefComExterna === '4' &&
        config.sitefTlsToken.trim() === '' &&
        config.sitefCaCertPath.trim() === ''
    ) {
        return (
            'Comunicação externa 4 (TLS Fiserv) exige o TokenRegistro ' +
            '(forma TLSGWP) ou o caminho do certificado CA (forma SSL). ' +
            'Sem nenhum dos dois o configure emitiria SSL puro, que não ' +
            'conecta ao gateway. Preencha um deles ou volte para 0.'
        );
    }
    // FORMATO do token. O `;` é o separador de grupos do
    // ParametrosAdicionais: um token no "registro completo"
    // (`1.00; 1234-...;18/11/2022 14:47:54;`) fecha o grupo no meio e o
    // ParmsClient seguinte chega TRUNCADO à lib — configure aceito, venda
    // quebrada, e nada na tela dizendo por quê.
    //
    // Isto é o guia de campo virando código: docs/implantacao-loja.md §2.3
    // manda pedir o token PURO à loja, e até 01/09 a única guarda era
    // "não pode estar vazio". Quem colasse o formato longo salvava limpo.
    const token = config.sitefTlsToken.trim();
    if (token !== '' && token.includes(';')) {
        return (
            'O TokenRegistro contém ";", que é o separador de parâmetros da ' +
            'CliSiTef — a configuração chegaria truncada. Isso é o registro ' +
            'COMPLETO (1.00; token; data;). Peça à loja o token PURO, no ' +
            'formato 1234-5678-9012-3456.'
        );
    }
    return null;
};
