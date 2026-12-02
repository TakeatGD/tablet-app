// ABOUTME: Config do tablet no App — boot (AsyncStorage) e aplicação de
// trocas da tela oculta. O App só compõe.
import { useCallback, useEffect, useState } from 'react';
import { NativeModules } from 'react-native';
import { DEFAULT_TOTEM_URL } from '../config';
import {
    AppConfig,
    loadConfig,
    resolveWebappUrl,
    saveConfig,
} from '../config/AppConfig';
import { readDeviceInfo } from '../device/deviceInfo';
import { sendRemoteAlert } from '../utils/remoteLog';
import { sendPendingCrashReport } from '../utils/crashReportHandler';
import { logError, logInfo } from '../utils/fileLogger';

// URL vem do BuildConfig (gradle -PtotemUrl=... ou env TOTEM_URL no build);
// fallback para o default de produção em src/config.ts.
export const TOTEM_URL: string =
    NativeModules.TotemConfigModule?.TOTEM_URL ?? DEFAULT_TOTEM_URL;

export interface UseAppConfigResult {
    /** null enquanto carrega do AsyncStorage (gate da splash). */
    config: AppConfig | null;
    activeUrl: string;
    /** Aplica e persiste; devolve os avisos (vazio = aplicou tudo) pra UI
     *  exibir sem fechar a tela. */
    handleConfigSave: (next: AppConfig) => string[];
}

/** Boot da config. `onUrlChanged` dispara quando a URL efetiva muda num
 *  save da tela oculta (o App recria o WebView e limpa o estado de falha
 *  pendente). */
export const useAppConfig = (onUrlChanged: () => void): UseAppConfigResult => {
    const [config, setConfig] = useState<AppConfig | null>(null);

    useEffect(() => {
        const info = readDeviceInfo();
        logInfo(
            'device',
            `${info.model || '?'} · ${info.brand || '?'} · API ${
                info.apiLevel || '?'
            }`
        );
        void loadConfig().then((cfg) => {
            setConfig(cfg);
            // Crash report pendente: 1ª janela de envio do boot (skip
            // silencioso sem token; a consulta do update provisiona e
            // re-tenta).
            void sendPendingCrashReport();
        });
    }, []);

    const handleConfigSave = useCallback(
        (next: AppConfig): string[] => {
            const urlChanged =
                config &&
                resolveWebappUrl(next, TOTEM_URL) !==
                    resolveWebappUrl(config, TOTEM_URL);
            setConfig(next);
            saveConfig(next).catch((e) => {
                logError('config', `falha salvando config: ${e?.message}`);
                sendRemoteAlert(
                    'config_save_failed',
                    `config aplicada mas nao persistida: ${e?.message}`,
                    { error: e?.message ?? String(e) }
                );
            });
            if (urlChanged) {
                onUrlChanged();
            }
            return [];
        },
        [config, onUrlChanged]
    );

    const activeUrl = config ? resolveWebappUrl(config, TOTEM_URL) : TOTEM_URL;
    return { config, activeUrl, handleConfigSave };
};
