// ABOUTME: Config do totem no App — boot (AsyncStorage + init de
// impressão/TEF) e aplicação de trocas da tela oculta. Morava espalhado
// no App.tsx; o App só compõe.
import { useCallback, useEffect, useState } from 'react';
import { NativeModules } from 'react-native';
import { DEFAULT_TOTEM_URL } from '../config';
import {
    AppConfig,
    loadConfig,
    resolveWebappUrl,
    saveConfig,
} from '../config/AppConfig';
import { toPrinterSnapshot, toTefSnapshot } from '../config/snapshots';
import { readDeviceInfo } from '../device/deviceInfo';
import { getDeviceProfile } from '../device/profiles';
import { sendRemoteAlert } from '../utils/remoteLog';
import {
    applyPrinterConfig,
    initPrinting,
    printQueue,
} from '../printing/printerService';
import {
    applyTefConfig,
    initTef,
    isTefBusy,
    tefJournal,
    whenTefRecoveryDone,
} from '../tef/tefService';
import { releaseHeldTefVias } from '../tef/viasGate';
import { sendPendingCrashReport } from '../utils/crashReportHandler';
import { errMessage } from '../utils/errors';
import { logError, logInfo } from '../utils/fileLogger';

// URL vem do BuildConfig (gradle -PtotemUrl=... ou env TOTEM_URL no build);
// fallback para o default de produção em src/config.ts.
export const TOTEM_URL: string =
    NativeModules.TotemConfigModule?.TOTEM_URL ?? DEFAULT_TOTEM_URL;

export interface UseAppConfigResult {
    /** null enquanto carrega do AsyncStorage (gate da splash). */
    config: AppConfig | null;
    activeUrl: string;
    /** Aplica e persiste a config EFETIVA (campos recusados pelas camadas
     *  revertidos ao vigente — N2); devolve os warnings de recusa (vazio =
     *  aplicou tudo) pra UI exibir sem fechar a tela. */
    handleConfigSave: (next: AppConfig) => string[];
}

/** Boot da config + serviços. `onUrlChanged` dispara quando a URL efetiva
 *  muda num save da tela oculta (o App recria o WebView e limpa o estado
 *  de falha pendente). */
export const useAppConfig = (onUrlChanged: () => void): UseAppConfigResult => {
    const [config, setConfig] = useState<AppConfig | null>(null);

    useEffect(() => {
        const info = readDeviceInfo();
        const profile = getDeviceProfile();
        logInfo(
            'device',
            `perfil ${profile.name} (${info.model || '?'} · ` +
                `${info.brand || '?'} · API ${info.apiLevel || '?'}) → ` +
                `printer=${profile.defaults.printerDriver}, ` +
                `tef=${profile.defaults.tefDriver}`
        );
        void loadConfig().then(async (cfg) => {
            // Identidade do aparelho no log remoto. Os emissores Java (crash
            // report, watchdog) leem o valor persistido no boot; este setter
            // cobre o primeiro boot e a troca pela tela oculta.
            NativeModules.LoggingModule?.setTerminalId?.(cfg.sitefTerminal);
            try {
                // driver da config + reprocesso de jobs órfãos de crash +
                // polling de PRINTER_STATUS.
                initPrinting(toPrinterSnapshot(cfg));
                // driver TEF da config (confirmPending pluga aqui). O await
                // segura o WebView (gate config=null) até os probes de
                // disponibilidade resolverem — senão o primeiro HELLO
                // responde capabilities.tef=false por corrida.
                await initTef(toTefSnapshot(cfg));
            } catch (e) {
                // Falha de init não pode deixar o quiosque preso na splash:
                // sobe degradado (capabilities.tef=false = TEF fora do ar).
                logError('config', `boot falhou: ${errMessage(e)}`);
            }
            // Vias TEF órfãs seguradas pelo restore da fila: só agora — com
            // o journal resolvido — dá pra saber se a venda que as gerou
            // sobreviveu ou foi estornada. Fire-and-forget: o recovery pode
            // gastar os retries do report e o quiosque não pode ficar na
            // splash esperando papel. Fora do try: init degradado não pode
            // deixar comprovante preso na retenção.
            void releaseHeldTefVias({
                awaitRecovery: whenTefRecoveryDone,
                loadEntry: (sessionId) => tefJournal.load(sessionId),
                openGate: (isVoided) => printQueue.openTefViasGate(isVoided),
                logInfo: (message) => logInfo('tef', message),
                logError: (message) => logError('tef', message),
            });
            setConfig(cfg);
            // Crash report pendente: 1ª janela de envio do boot (skip
            // silencioso sem token; o PAY provisiona e re-tenta).
            void sendPendingCrashReport();
        });
    }, []);

    const handleConfigSave = useCallback(
        (next: AppConfig): string[] => {
            const urlChanged =
                config &&
                resolveWebappUrl(next, TOTEM_URL) !==
                    resolveWebappUrl(config, TOTEM_URL);
            // 1. Aplicar PRIMEIRO — as camadas decidem o que aceitam (N2).
            // tefBusy via call-site: a janela aprovado→enqueue das vias (~44s)
            // tem fila vazia — só o TEF sabe que há venda em curso (N3).
            const printer = applyPrinterConfig(toPrinterSnapshot(next), {
                tefBusy: isTefBusy(),
            });
            const tef = applyTefConfig(toTefSnapshot(next));
            // 2. Config efetiva = draft com o(s) driver(s) recusado(s)
            // revertido(s) ao que ficou valendo. O AsyncStorage só pode
            // conter o que foi de fato aplicado — persistir o draft recusado
            // faria o próximo boot subir com o driver recusado (mock aprova
            // sem cobrar / "imprime" PNG — fail-open, achado N2).
            const applied: AppConfig = {
                ...next,
                printerDriver: printer.effectiveDriver,
                tefDriver: tef.effectiveDriver,
            };
            const warnings = [printer.warning, tef.warning].filter(
                (w): w is string => w !== null
            );
            if (warnings.length > 0) {
                logError(
                    'config',
                    'save com recusa — persistindo config efetiva: ' +
                        `printer=${applied.printerDriver}, ` +
                        `tef=${applied.tefDriver}`
                );
            }
            // 3. Estado + persistência SÓ da config efetiva.
            setConfig(applied);
            NativeModules.LoggingModule?.setTerminalId?.(applied.sitefTerminal);
            saveConfig(applied).catch((e) => {
                logError('config', `falha salvando config: ${e?.message}`);
                // A config EM EXECUÇÃO já é a aplicada (setConfig acima), mas
                // a persistida continua a antiga: o próximo boot volta calado
                // ao driver anterior. Mesmo sintoma do config_load_failed,
                // visto pela outra ponta.
                sendRemoteAlert(
                    'config_save_failed',
                    `config aplicada mas nao persistida: ${e?.message}`,
                    {
                        printerDriver: applied.printerDriver,
                        tefDriver: applied.tefDriver,
                        error: e?.message ?? String(e),
                    }
                );
            });
            if (urlChanged) {
                onUrlChanged();
            }
            return warnings;
        },
        [config, onUrlChanged]
    );

    const activeUrl = config ? resolveWebappUrl(config, TOTEM_URL) : TOTEM_URL;
    return { config, activeUrl, handleConfigSave };
};
