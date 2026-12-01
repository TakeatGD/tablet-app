// ABOUTME: Ações da tela de config — orquestrações de serviço (impressão,
// TEF, NFC-e, reimpressão, kiosk) fora do componente React: cada ação
// devolve a mensagem de resultado pronta (ou lança já formatada).
import { clearDeviceOwner, exitKiosk } from '../device/kiosk';
import { openRelaunchSettings } from '../device/relaunchPermission';
import { resumeWatchdog, suspendWatchdog } from '../device/watchdogSuspension';
import {
    resumeKiosk,
    suspendKiosk,
    uninstallApp,
} from '../device/kioskSuspension';
import { ArchiveEntry } from '../printing/archive';
import { buildNfceJob } from '../printing/nfce/buildNfce';
import { SAMPLE_DANFE_HTML } from '../printing/nfce/sampleDanfe';
import {
    countDeadLetterJobs,
    getPrinterWidth,
    printArchive,
    printQueue,
    printRawWidthProbe,
    reprint,
    seqCounter,
} from '../printing/printerService';
import { buildReceiptHtmlJob } from '../printing/receipt/buildReceiptHtmlJob';
import { SAMPLE_RECEIPT_HTML } from '../printing/receipt/sampleReceiptHtml';
import { ReprintTarget } from '../printing/reprint';
import { fieldsToPayResult } from '../tef/fiservsitef/resultMap';
import {
    TefAdminModalidade,
    tefAdmin,
    tefAdminAbort,
    tefAdminLabel,
    tefAdminReply,
} from '../tef/tefService';
import { exportTefTrace } from '../tef/traceExport';
import { PayEvent } from '../tef/types';
import { printVias } from '../tef/viasPrinting';
import { errMessage, errProp } from '../utils/errors';
import { logInfo, logWarn } from '../utils/fileLogger';
import { AppConfig } from './AppConfig';

export const ARCHIVE_LIST_LIMIT = 5;

/** Cupom de teste pela fila persistente com o driver ATIVO (o salvo,
 *  não o draft), usando a via de exemplo HTML (mesmo caminho da via do
 *  cliente, montada no webapp — PRINT_RECEIPT_HTML). */
export const runPrintTest = async (config: AppConfig): Promise<string> => {
    try {
        const job = await buildReceiptHtmlJob(
            SAMPLE_RECEIPT_HTML,
            config.printerWidth
        );
        await printQueue.enqueue(job);
        return (
            `Job ${job.id} na fila (driver ${config.printerDriver}) — ` +
            'acompanhe em Ver logs'
        );
    } catch (e: unknown) {
        throw new Error(`Impressão falhou: ${errMessage(e)}`);
    }
};

/** Sonda de largura (K2 Mini): ESC/POS cru direto no driver, fora da fila.
 *  O resultado se lê no papel — a mensagem diz como. */
export const runRawWidthProbe = async (): Promise<string> => {
    try {
        await printRawWidthProbe();
        logInfo('print', 'sonda de largura (ESC/POS cru) despachada');
        return (
            'Sonda despachada. Conte os degraus de A (padrão do serviço) e ' +
            'de B (FORCE 576): 12 = 80 mm, 8 = 58 mm. Se só o B tiver 12, ' +
            'o ESC/POS cru passa por cima do limite de 58 mm.'
        );
    } catch (e: unknown) {
        throw new Error(`Sonda falhou: ${errMessage(e)}`);
    }
};

/**
 * Funções administrativas do TEF pela tela oculta: menu gerencial (110),
 * trace (121) e estorno (200). A escolha de driver e a formatação do
 * desfecho vivem no tefService (`tefAdmin`); aqui ficam o erro e a
 * IMPRESSÃO do comprovante que a função devolver.
 *
 * `onEvent` liga os prompts na UI (TefPromptModal) — sem ele o driver
 * aborta no primeiro prompt. As três modalidades são interativas: a 121
 * também pede confirmação no servidor (observado no SiTef_S, 30/07), então
 * a tela oculta chama todas com a UI ligada.
 *
 * Impressão: 110 (reimpressão de comprovante) e 200 (estorno) devolvem as
 * vias nos campos 121/122 e a automação TEM que imprimi-las (V05 Seq.9/10:
 * "há impressão de cupom"). Reusa o mesmo `printVias`/numeração da venda —
 * o comprovante entra no archive e pode ser reimpresso (4B.1).
 */
export const runTefAdmin = async (
    modalidade: TefAdminModalidade,
    onEvent?: (e: PayEvent) => void
): Promise<string> => {
    try {
        const outcome = await tefAdmin(modalidade, onEvent);
        if (outcome.resultCode !== 0 || !outcome.fields) {
            return outcome.message;
        }
        return outcome.message + (await printAdminVias(outcome.fields));
    } catch (e: unknown) {
        throw new Error(
            `TEF ${tefAdminLabel(modalidade)} falhou: ` +
                `[${errProp(e, 'code') ?? '?'}] ${errMessage(e)}`
        );
    }
};

/** Teto de espera das vias de função ADMIN. Fora da venda não existe o
 *  orçamento do PAY (os 15s de VIA_PRINT_TIMEOUT_MS existem porque a via
 *  da venda corre contra report+confirm): aqui dá pra ACOMPANHAR mais
 *  tempo antes de desistir de esperar — e desistir de esperar NÃO é
 *  "não saiu" (ver printAdminVias). */
export const ADMIN_VIA_TIMEOUT_MS = 60000;

/** Fecho do log de via FALHOU no caminho ADMIN (110/200) — substitui a nota
 *  da VENDA (`SALE_VIA_FAILURE_NOTE`, o default do `printVias`).
 *
 *  A8b (bancada 02/09): a via de uma REIMPRESSÃO falhando com a tampa aberta
 *  logava "o desfecho do PAGAMENTO é do chamador (fiserv-sitef:
 *  Não-Confirmação, nada cobrado)" — quem lesse o log concluiria que uma
 *  venda deixou de ser cobrada. Aqui não há pagamento a não-confirmar: a
 *  função JÁ foi executada no SiTef antes da via ir para a fila. */
export const ADMIN_VIA_FAILURE_NOTE =
    'a função ADMINISTRATIVA já foi executada no SiTef; ' +
    'só o comprovante não saiu (nada a estornar/não-confirmar)';

/** Sufixo da mensagem: o que aconteceu com o comprovante da função.
 *
 *  A8a (falso "comprovante NÃO saiu"): este caminho herdava a política da
 *  VENDA — `cancelOnTimeout` ligado, teto de 15s — em que o chamador vai
 *  estornar no timeout. Função admin não estorna nada (a reimpressão/
 *  estorno JÁ aconteceu no SiTef): quando a via demorava (retry/backoff da
 *  fila + raster no K2), o `enqueueAndWait` rejeitava PRINT_TIMEOUT com o
 *  job EM EXECUÇÃO ("ainda pode imprimir") e a tela cravava "NÃO saiu"
 *  enquanto o papel saía. Agora: modo "nunca perder job" (cancelOnTimeout
 *  FORÇADO false — como cupom/NFC-e) e três desfechos honestos:
 *  impresso · ainda na fila (timeout de ESPERA) · NÃO saiu (falha real).
 *
 *  A8b (falsa "venda não cobrada" no log): o `printVias` fechava o log de
 *  via FALHOU com a nota da VENDA e ela saía também aqui — ver
 *  `ADMIN_VIA_FAILURE_NOTE`. */
const printAdminVias = async (
    fields: Record<string, string>
): Promise<string> => {
    const result = fieldsToPayResult(fields);
    if (!result.receiptText && !result.merchantReceiptText) {
        return '';
    }
    let waitTimedOut = false;
    const printed = await printVias(result, {
        // Ignora o `opts` do printVias (cancelOnTimeout da venda): o job
        // admin NUNCA é cancelado — sem estorno por vir, cancelar a via
        // destruiria o único comprovante de uma função que deu certo.
        enqueueAndWait: async (job, timeoutMs) => {
            try {
                await printQueue.enqueueAndWait(job, timeoutMs, {
                    cancelOnTimeout: false,
                });
            } catch (e: unknown) {
                if (errProp(e, 'code') === 'PRINT_TIMEOUT') {
                    waitTimedOut = true;
                }
                throw e;
            }
        },
        failureNote: ADMIN_VIA_FAILURE_NOTE,
        getWidthDots: getPrinterWidth,
        logger: (message) => logInfo('tef', message),
        nextSeq: () => seqCounter.next(),
        timeoutMs: ADMIN_VIA_TIMEOUT_MS,
    });
    if (printed) {
        return ' — comprovante impresso';
    }
    return waitTimedOut
        ? ' — ⏳ comprovante ainda na fila de impressão (não cancelado; ' +
              'acompanhe em Ver logs)'
        : ' — ⚠️ comprovante NÃO saiu (ver fila/logs)';
};

/** Resposta do operador a um prompt da função administrativa. */
export const runTefAdminReply = async (value: string): Promise<void> => {
    try {
        await tefAdminReply(value);
    } catch (e: unknown) {
        logInfo('tef', `resposta ao prompt admin falhou: ${errMessage(e)}`);
    }
};

/** Aborta a função administrativa em andamento (Continua=-1). */
export const runTefAdminAbort = async (): Promise<void> => {
    try {
        await tefAdminAbort();
    } catch (e: unknown) {
        logInfo('tef', `abort da função admin falhou: ${errMessage(e)}`);
    }
};

/** Pipeline NFC-e com o DANFE sintético (o real virá depois). */
export const runNfceTest = async (config: AppConfig): Promise<string> => {
    try {
        const job = await buildNfceJob(SAMPLE_DANFE_HTML, config.printerWidth);
        await printQueue.enqueue(job);
        return `NFC-e ${job.id} na fila (driver ${config.printerDriver})`;
    } catch (e: unknown) {
        throw new Error(`NFC-e teste falhou: ${errMessage(e)}`);
    }
};

/** Últimos comprovantes arquivados (4B.1). */
export const listRecentArchive = (): Promise<ArchiveEntry[]> =>
    printArchive.listRecent(ARCHIVE_LIST_LIMIT);

/** Dead-letter da fila de impressão (Info da tela oculta) — comprovantes
 *  que esgotaram as tentativas e NÃO saíram. */
export const listDeadLetterCount = (): Promise<number> => countDeadLetterJobs();

/** Largura que a impressora ativa diz usar (aviso ao lado da escolhida). */
export { readPrinterPaper } from '../printing/printerService';

/** Identidade REAL da lib TEF para o Info da tela oculta (G2.1). Passa por
 *  aqui, e não direto do `tefService`, porque a ConfigScreen alcança a
 *  camada TEF só por este módulo — importar o service no TSX arrasta o
 *  grafo inteiro (journal → RNFS) para dentro do render. */
export { readTefLibVariant } from '../tef/tefService';

/** Reimprime um comprovante do archive. Erro sobe cru: o caller formata
 *  junto com o refresh da listagem (mesmo catch dos dois passos). */
export const runReprint = async (which: ReprintTarget): Promise<string> => {
    const seq = await reprint(which);
    return `Reimpressão do comprovante Nº ${seq} enfileirada`;
};

/**
 * Desliga o watchdog. É o que torna manutenção possível: sem isto o vigia
 * relança a MainActivity 10&nbsp;s depois de ela perder o foco, então abrir
 * as Configurações para trocar o Wi-Fi é uma briga perdida.
 *
 * Desliga os TRÊS vigias (foreground, ANR da main, heartbeat do JS) — ver
 * WatchdogSuspension.java. Sem prazo: fica desligado até religarem aqui.
 * Sem aviso na tela por decisão (16/09): o estado só aparece na própria
 * tela oculta, no toggle. Desde 21/09 esse TAMBÉM é o estado de fábrica —
 * quem quiser os vigias liga aqui.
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
        'Watchdog desligado. O totem NÃO se recupera sozinho — nem relança ' +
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
 * O app continua na frente; sair do totem é decisão de quem está no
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
        'Ligue "Sobrepor a outros apps" para o Totem Takeat e volte. Com o ' +
        'watchdog ativo, o totem volta sozinho em até 10 s depois de liberado.'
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

/** Zipa os CliSiTef.dmp.* e diz onde o zip ficou. */
export const runExportTefTrace = async (): Promise<string> => {
    let result;
    try {
        result = await exportTefTrace();
    } catch (e: unknown) {
        throw new Error(`Exportar trace falhou: ${errMessage(e)}`);
    }
    if (result.files.length === 0 || !result.path) {
        logWarn('config', `trace TEF: nenhum .dmp em ${result.searched}`);
        return `Nenhum arquivo .dmp encontrado em ${result.searched}.`;
    }
    logInfo(
        'config',
        `trace TEF exportado: ${result.files.length} arquivo(s) em ${result.path}`
    );
    return `${result.files.length} arquivo(s) .dmp zipados em ${result.path}`;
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
