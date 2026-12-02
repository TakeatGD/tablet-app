// ABOUTME: Config persistente do tablet — chaves tipadas com defaults,
// gravadas em AsyncStorage. Precedência: config salva > default.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { sendRemoteAlert } from '../utils/remoteLog';

const STORAGE_KEY = '@tablet:config';

// Front local = Vite do repo `tablet` (`npm run dev`, porta 5173).
// `localhost` pressupõe `adb reverse tcp:5173 tcp:5173`, que só funciona com
// AVD ou aparelho por USB; sobre adb de rede use `custom` com o IP do desktop.
export const LOCAL_URL = 'http://localhost:5173';

/** `prod` = o que o build definiu (default do flavor, sobrescrevível com
 *  `-PtotemUrl`/env `TOTEM_URL`) — é o preset de fábrica. Os outros
 *  ignoram o build e apontam pro alvo fixo. */
export type UrlPreset = 'prod' | 'local' | 'custom';

export interface AppConfig {
    urlPreset: UrlPreset;
    customUrl: string;
    /** Backend da consulta do update e do log remoto — vazio = produção
     *  (BASE_URL). Tem que ser o MESMO backend que o front usa: o token do
     *  restaurante vem do front. */
    backendUrl: string;
}

export const DEFAULT_CONFIG: AppConfig = {
    urlPreset: 'prod',
    customUrl: '',
    backendUrl: '',
};

export const getDefaultConfig = (): AppConfig => ({ ...DEFAULT_CONFIG });

/** Campos que "restaurar padrões" apaga, com o rótulo do aviso. */
export const CAMPOS_DO_CLIENTE: { campo: keyof AppConfig; rotulo: string }[] = [
    { campo: 'customUrl', rotulo: 'URL custom do front' },
    { campo: 'backendUrl', rotulo: 'Backend do update' },
];

/** Quais campos estão preenchidos agora — alimenta o aviso do restaurar
 *  com o que REALMENTE vai ser perdido neste aparelho. */
export const camposDoClientePreenchidos = (config: AppConfig): string[] =>
    CAMPOS_DO_CLIENTE.filter(
        ({ campo }) => String(config[campo] ?? '').trim() !== ''
    ).map(({ rotulo }) => rotulo);

export const loadConfig = async (): Promise<AppConfig> => {
    const defaults = getDefaultConfig();
    let raw: string | null = null;
    try {
        raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (!raw) {
            return defaults;
        }
        const saved = JSON.parse(raw) as Partial<AppConfig>;
        return { ...defaults, ...saved };
    } catch (err) {
        sendRemoteAlert(
            'config_load_failed',
            'config do tablet nao pode ser lida — caiu nos defaults',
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
    if (config.urlPreset === 'local') {
        return LOCAL_URL;
    }
    if (config.urlPreset === 'custom' && config.customUrl.trim() !== '') {
        return config.customUrl.trim();
    }
    return buildConfigUrl;
};

// Senha da tela oculta: hash djb2 hardcoded (evita plaintext no bundle).
// Própria do tablet, diferente da do totem: quem souber uma não abre a
// outra. A tela que ela protege desliga o kiosk e o watchdog.
//
// ⚠️ djb2 é hash de TABELA, não de senha: é 32 bits e sem sal, então
// quem tiver o APK acha uma colisão em segundos. Isto NÃO protege contra
// alguém que abre o binário — protege contra a senha circular por aí em
// texto puro. Nunca escrever a senha em texto puro no repo (testes usam
// senha-dummy com hash injetado).
//
// ⚠️ Rotação: gerar novo hash aqui + distribuir APK novo na frota.
export const PASSWORD_HASH = 3988450139;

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
