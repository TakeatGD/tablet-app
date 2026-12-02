// ABOUTME: Ações da tela de config — kiosk, watchdog, permissões e
// desinstalação fora do componente React: cada ação devolve a mensagem de
// resultado pronta (ou lança já formatada).
import { clearDeviceOwner, exitKiosk } from '../device/kiosk';
import { openRelaunchSettings } from '../device/relaunchPermission';
import { resumeWatchdog, suspendWatchdog } from '../device/watchdogSuspension';
import {
    resumeKiosk,
    suspendKiosk,
    uninstallApp,
    uninstallLegacyApp,
} from '../device/kioskSuspension';
import { errMessage } from '../utils/errors';
import { logInfo, logWarn } from '../utils/fileLogger';

/**
 * Desliga o watchdog. É o que torna manutenção possível: sem isto o vigia
 * relança a MainActivity 10&nbsp;s depois de ela perder o foco, então abrir
 * as Configurações para trocar o Wi-Fi é uma briga perdida.
 *
 * Desliga os TRÊS vigias (foreground, ANR da main, heartbeat do JS) — ver
 * WatchdogSuspension.java. Sem prazo: fica desligado até religarem aqui.
 * Sem aviso na tela por decisão (16/09): o estado só aparece na própria
 * tela oculta, no toggle. No tablet o watchdog nasce ligado: o kiosk
 * simulado depende dele.
 */
export const runSuspendWatchdog = async (): Promise<string> => {
    const status = await suspendWatchdog();
    if (!status.suspended) {
        throw new Error(
            'Não consegui desligar o watchdog (APK antigo ou falha ao ' +
                'gravar). Ele continua ativo.'
        );
    }
    logWarn('config', 'watchdog DESLIGADO pela tela de config');
    return (
        'Watchdog desligado. O app NÃO se recupera sozinho — nem relança ' +
        'a tela, nem reinicia se travar. Fica assim até religarem aqui, e ' +
        'o único lugar que mostra isso é este toggle.'
    );
};

/** Religa na hora. */
export const runResumeWatchdog = async (): Promise<string> => {
    await resumeWatchdog();
    logInfo('config', 'watchdog re-armado pela tela de config');
    return 'Watchdog ativo de novo.';
};

/**
 * Desliga o kiosk e sai do lock task agora.
 *
 * Diferente do {@link runExitKiosk}, que o {@code onResume} desfaz em
 * segundos, isto é ESTADO persistido: o nativo consulta a cada retomada e
 * não re-arma enquanto estiver desligado. É o que permite abrir as
 * Configurações do Android — trocar o Wi-Fi, por exemplo — sem o totem
 * puxar a tela de volta.
 *
 * O app continua na frente; sair dele é decisão de quem está no
 * aparelho, apertando HOME.
 */
export const runSuspendKiosk = async (): Promise<string> => {
    await suspendKiosk();
    logWarn('config', 'kiosk DESLIGADO pela tela de config');
    return (
        'Kiosk desligado. O aparelho sai do modo quiosque e as ' +
        'Configurações do Android ficam acessíveis. Fica assim até ' +
        'religarem aqui.'
    );
};

export const runResumeKiosk = async (): Promise<string> => {
    await resumeKiosk();
    logInfo('config', 'kiosk re-armado pela tela de config');
    return 'Kiosk ativo de novo.';
};

/** Abre a tela do Android onde se liga o "Sobrepor a outros apps". */
export const runOpenRelaunchSettings = async (): Promise<string> => {
    await openRelaunchSettings();
    logInfo('config', 'tela de "Sobrepor a outros apps" aberta');
    return (
        'Ligue "Sobrepor a outros apps" para o Takeat Tablet e volte. Com o ' +
        'watchdog ativo, o app volta sozinho em até 10 s depois de liberado.'
    );
};

/**
 * Remove o Device Owner e ABRE o desinstalador do Android.
 *
 * Os dois passos, nessa ordem: enquanto o app for Device Owner o Android
 * RECUSA a desinstalação (por adb os três caminhos falham — medidos no MK15
 * em 11/09). Quem confirma é o diálogo do sistema; não há desinstalação
 * silenciosa aqui.
 */
export const runUninstallApp = async (): Promise<string> => {
    await uninstallApp();
    logWarn('config', 'device owner removido + desinstalador aberto');
    return (
        'Device Owner removido e o desinstalador do Android foi aberto. ' +
        'Se cancelar, o app fica sem kiosk — reprovisionar exige adb num ' +
        'aparelho SEM conta Google.'
    );
};

/** Libera o dispositivo do lock task (a confirmação via Alert é da UI). */
export const runExitKiosk = async (): Promise<string> => {
    try {
        await exitKiosk();
        logInfo('config', 'kiosk encerrado pela tela de config');
        return 'Kiosk encerrado.';
    } catch (e: unknown) {
        throw new Error(`Sair do kiosk falhou: ${errMessage(e)}`);
    }
};

/** Desprovisiona: remove o Device Owner (a confirmação via Alert é da UI).
 *
 *  Diferente do `runExitKiosk`, que o `onResume` desfaz sozinho, isto é de
 *  mão única pela tela: reativar exige adb num aparelho SEM conta Google.
 *  Existe porque, sem ele, um device provisionado só sai do kiosk com
 *  factory reset — o `dpm remove-active-admin` recusa APK que não é
 *  `testOnly`. */
export const runClearDeviceOwner = async (): Promise<string> => {
    try {
        await clearDeviceOwner();
        logInfo('config', 'device owner removido pela tela de config');
        return (
            'Device Owner removido — o kiosk não volta no próximo boot e o ' +
            'app já pode ser desinstalado. Para reativar: adb ' +
            '`dpm set-device-owner`, num aparelho sem conta Google.'
        );
    } catch (e: unknown) {
        throw new Error(`Remover Device Owner falhou: ${errMessage(e)}`);
    }
};

/** Abre o desinstalador do Android para o app antigo (`com.tablettakeat`).
 *  Quem confirma é o diálogo do sistema. */
export const runUninstallLegacyApp = async (): Promise<string> => {
    try {
        await uninstallLegacyApp();
    } catch (e: unknown) {
        throw new Error(`Desinstalar o app antigo falhou: ${errMessage(e)}`);
    }
    logInfo('config', 'desinstalador do app antigo aberto');
    return (
        'Desinstalador do app antigo aberto. Confirme no Android e volte: o ' +
        'app novo volta sozinho em até 2 minutos.'
    );
};
