// ABOUTME: Testes das orquestrações da tela oculta (configActions.ts) —
// teste de impressão/NFC-e, reimpressão, funções administrativas do TEF
// (110/121/200) e saída do kiosk. Deps (printerService/tefService/
// viasPrinting/buildJobs/kiosk) são mockadas; errMessage/errProp são reais.
import { makeAppConfig } from '../../test-utils/makeAppConfig';
import { makeTefError } from '../../test-utils/serviceMocks';

// --- mocks de módulo (factories: nunca carregam o real, que puxa nativo) ---
jest.mock('../../device/kiosk', () => ({
    exitKiosk: jest.fn(() => Promise.resolve()),
    clearDeviceOwner: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../printing/printerService', () => ({
    getPrinterWidth: jest.fn(() => 576),
    printArchive: { listRecent: jest.fn(() => Promise.resolve([])) },
    printQueue: {
        enqueue: jest.fn(() => Promise.resolve()),
        enqueueAndWait: jest.fn(() => Promise.resolve()),
    },
    reprint: jest.fn(() => Promise.resolve(0)),
    seqCounter: { next: jest.fn(() => Promise.resolve(1)) },
}));
jest.mock('../../printing/receipt/buildReceiptHtmlJob', () => ({
    buildReceiptHtmlJob: jest.fn(),
}));
jest.mock('../../printing/nfce/buildNfce', () => ({
    buildNfceJob: jest.fn(),
}));
jest.mock('../../tef/tefService', () => ({
    tefAdmin: jest.fn(),
    tefAdminAbort: jest.fn(() => Promise.resolve()),
    tefAdminReply: jest.fn(() => Promise.resolve()),
    tefAdminLabel: jest.fn(
        (m: string) =>
            ({
                '110': 'Menu admin (110)',
                '121': 'Trace (121)',
                '200': 'Estorno (200)',
            })[m]
    ),
}));
jest.mock('../../tef/viasPrinting', () => ({
    printVias: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../../tef/fiservsitef/resultMap', () => ({
    fieldsToPayResult: jest.fn(() => ({})),
}));
jest.mock('../../device/watchdogSuspension', () => ({
    suspendWatchdog: jest.fn(() => Promise.resolve({ suspended: true })),
    resumeWatchdog: jest.fn(() => Promise.resolve({ suspended: false })),
}));
jest.mock('../../device/kioskSuspension', () => ({
    suspendKiosk: jest.fn(() => Promise.resolve()),
    resumeKiosk: jest.fn(() => Promise.resolve()),
    uninstallApp: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../tef/traceExport', () => ({
    exportTefTrace: jest.fn(),
}));
jest.mock('../../utils/fileLogger');
// Corta react-native-fs (flow, não transpila no jest) de qualquer cadeia
// transitiva das deps de configActions.
jest.mock('react-native-fs', () => ({ DocumentDirectoryPath: '/docs' }));

import { clearDeviceOwner, exitKiosk } from '../../device/kiosk';
import { suspendKiosk } from '../../device/kioskSuspension';
import { suspendWatchdog } from '../../device/watchdogSuspension';
import { buildNfceJob } from '../../printing/nfce/buildNfce';
import {
    printArchive,
    printQueue,
    reprint,
} from '../../printing/printerService';
import { buildReceiptHtmlJob } from '../../printing/receipt/buildReceiptHtmlJob';
import { fieldsToPayResult } from '../../tef/fiservsitef/resultMap';
import { tefAdmin, tefAdminAbort, tefAdminReply } from '../../tef/tefService';
import { exportTefTrace } from '../../tef/traceExport';
import { printVias } from '../../tef/viasPrinting';
import { logInfo } from '../../utils/fileLogger';
import {
    ADMIN_VIA_FAILURE_NOTE,
    ADMIN_VIA_TIMEOUT_MS,
    runClearDeviceOwner,
    runExitKiosk,
    runExportTefTrace,
    runSuspendKiosk,
    runSuspendWatchdog,
    runNfceTest,
    runPrintTest,
    runReprint,
    runTefAdmin,
    runTefAdminAbort,
    runTefAdminReply,
    listRecentArchive,
    ARCHIVE_LIST_LIMIT,
} from '../configActions';

const mock = (fn: unknown): jest.Mock => fn as jest.Mock;

beforeEach(() => {
    jest.clearAllMocks();
    mock(buildReceiptHtmlJob).mockResolvedValue({ id: 'job-1' });
    mock(buildNfceJob).mockResolvedValue({ id: 'nfce-1' });
    mock(printQueue.enqueue).mockResolvedValue(undefined);
    mock(printQueue.enqueueAndWait).mockResolvedValue(undefined);
    mock(reprint).mockResolvedValue(0);
    mock(exitKiosk).mockResolvedValue(undefined);
    mock(clearDeviceOwner).mockResolvedValue(undefined);
    mock(printVias).mockResolvedValue(true);
    mock(fieldsToPayResult).mockReturnValue({});
    mock(tefAdminReply).mockResolvedValue(undefined);
    mock(tefAdminAbort).mockResolvedValue(undefined);
    mock(printArchive.listRecent).mockResolvedValue([]);
    // clearAllMocks limpa as CHAMADAS, não a implementação — sem isto o
    // mockResolvedValue de um teste vaza para os seguintes.
    mock(suspendWatchdog).mockResolvedValue({ suspended: true });
    mock(suspendKiosk).mockResolvedValue(undefined);
});

describe('runTefAdmin', () => {
    it('rc 0 com vias imprime e acrescenta "comprovante impresso"', async () => {
        mock(tefAdmin).mockResolvedValue({
            message: 'CliSiTef Estorno (200): rc 0 (ok)',
            resultCode: 0,
            fields: { '121': 'VIA', '122': 'VIA EST' },
        });
        mock(fieldsToPayResult).mockReturnValue({
            receiptText: 'VIA',
            merchantReceiptText: 'VIA EST',
        });
        mock(printVias).mockResolvedValue(true);

        const msg = await runTefAdmin('200');

        expect(printVias).toHaveBeenCalledTimes(1);
        expect(msg).toBe(
            'CliSiTef Estorno (200): rc 0 (ok) — comprovante impresso'
        );
    });

    it('vias que não saem viram o aviso "NÃO saiu"', async () => {
        mock(tefAdmin).mockResolvedValue({
            message: 'CliSiTef Estorno (200): rc 0 (ok)',
            resultCode: 0,
            fields: { '121': 'VIA' },
        });
        mock(fieldsToPayResult).mockReturnValue({ receiptText: 'VIA' });
        mock(printVias).mockResolvedValue(false);

        const msg = await runTefAdmin('200');

        expect(msg).toContain('⚠️ comprovante NÃO saiu');
    });

    // --- A8a: falso "comprovante NÃO saiu" no desfecho admin ---

    const rc0ComVia = () => {
        mock(tefAdmin).mockResolvedValue({
            message: 'CliSiTef Menu admin (110): rc 0 (ok)',
            resultCode: 0,
            fields: { '121': 'VIA' },
        });
        mock(fieldsToPayResult).mockReturnValue({ receiptText: 'VIA' });
    };

    /** printVias "de verdade o suficiente": exercita o enqueueAndWait
     *  injetado (com o cancelOnTimeout da VENDA, como o real faz) e
     *  devolve false na falha — é o contrato que gerava o falso negativo. */
    const printViasPeloEnqueue = () => {
        mock(printVias).mockImplementation(
            async (_result: unknown, deps: any) => {
                try {
                    await deps.enqueueAndWait({ id: 'via-1' }, deps.timeoutMs, {
                        cancelOnTimeout: true,
                    });
                    return true;
                } catch {
                    return false;
                }
            }
        );
    };

    it('vias admin: cancelOnTimeout FORÇADO false + teto do admin (A8a)', async () => {
        rc0ComVia();
        printViasPeloEnqueue();

        const msg = await runTefAdmin('110');

        // O job admin NUNCA é cancelado (não há estorno por vir) e a
        // espera usa o teto do admin, não os 15s da venda.
        expect(printQueue.enqueueAndWait).toHaveBeenCalledWith(
            { id: 'via-1' },
            ADMIN_VIA_TIMEOUT_MS,
            { cancelOnTimeout: false }
        );
        expect(msg).toContain('comprovante impresso');
    });

    it('timeout de ESPERA (job vivo na fila) NÃO vira "NÃO saiu" (A8a)', async () => {
        rc0ComVia();
        printViasPeloEnqueue();
        mock(printQueue.enqueueAndWait).mockRejectedValue(
            Object.assign(
                new Error('job via-1 não terminou em 60000ms (segue na fila)'),
                { code: 'PRINT_TIMEOUT' }
            )
        );

        const msg = await runTefAdmin('110');

        expect(msg).toContain('ainda na fila');
        expect(msg).not.toContain('NÃO saiu');
    });

    it('falha REAL da impressão (dead-letter) continua "NÃO saiu"', async () => {
        rc0ComVia();
        printViasPeloEnqueue();
        mock(printQueue.enqueueAndWait).mockRejectedValue(
            Object.assign(new Error('esgotou tentativas'), {
                code: 'DRIVER_ERROR',
            })
        );

        const msg = await runTefAdmin('110');

        expect(msg).toContain('⚠️ comprovante NÃO saiu');
    });

    // --- A8b: a nota de falha do log não pode ser a da VENDA ---

    it('vias admin passam a nota ADMIN pro printVias (A8b)', async () => {
        // Na bancada de 02/09 a via de uma REIMPRESSÃO falhou com a tampa
        // aberta e o log fechou com "Não-Confirmação, nada cobrado" — como
        // se uma venda tivesse deixado de ser cobrada. Aqui não há
        // pagamento pendente: a função já rodou no SiTef.
        rc0ComVia();
        printViasPeloEnqueue();

        await runTefAdmin('110');

        const deps = mock(printVias).mock.calls[0][1];
        expect(deps.failureNote).toBe(ADMIN_VIA_FAILURE_NOTE);
        expect(ADMIN_VIA_FAILURE_NOTE).toBe(
            'a função ADMINISTRATIVA já foi executada no SiTef; ' +
                'só o comprovante não saiu (nada a estornar/não-confirmar)'
        );
        expect(ADMIN_VIA_FAILURE_NOTE).not.toContain('PAGAMENTO');
        expect(ADMIN_VIA_FAILURE_NOTE).not.toContain('nada cobrado');
    });

    it('sem via nos campos não acrescenta sufixo', async () => {
        mock(tefAdmin).mockResolvedValue({
            message: 'CliSiTef Menu admin (110): rc 0 (ok)',
            resultCode: 0,
            fields: { '100': '0000' },
        });
        mock(fieldsToPayResult).mockReturnValue({});

        const msg = await runTefAdmin('110');

        expect(printVias).not.toHaveBeenCalled();
        expect(msg).toBe('CliSiTef Menu admin (110): rc 0 (ok)');
    });

    it('rc != 0 retorna a mensagem crua sem tentar imprimir', async () => {
        mock(tefAdmin).mockResolvedValue({
            message: 'CliSiTef Estorno (200): rc 1 — negada',
            resultCode: 1,
            fields: { '121': 'VIA' },
        });

        const msg = await runTefAdmin('200');

        expect(printVias).not.toHaveBeenCalled();
        expect(msg).toBe('CliSiTef Estorno (200): rc 1 — negada');
    });

    it('rc 0 sem fields (mock indisponível) retorna a mensagem crua', async () => {
        mock(tefAdmin).mockResolvedValue({
            message: 'TEF Menu admin (110): indisponível no driver "mock"',
        });

        const msg = await runTefAdmin('110');

        expect(printVias).not.toHaveBeenCalled();
        expect(msg).toContain('indisponível');
    });

    it('erro do driver sobe formatado "TEF <label> falhou: [code] msg"', async () => {
        mock(tefAdmin).mockRejectedValue(
            Object.assign(new Error('lib não carregou'), { code: 'ERRLIB' })
        );

        await expect(runTefAdmin('200')).rejects.toThrow(
            'TEF Estorno (200) falhou: [ERRLIB] lib não carregou'
        );
    });
});

describe('runTefAdminReply / runTefAdminAbort', () => {
    it('reply ok delega ao tefAdminReply', async () => {
        await runTefAdminReply('0');
        expect(tefAdminReply).toHaveBeenCalledWith('0');
    });

    it('reply que rejeita é engolido e registrado (não lança)', async () => {
        mock(tefAdminReply).mockRejectedValue(new Error('desconectado'));
        await expect(runTefAdminReply('0')).resolves.toBeUndefined();
        expect(logInfo).toHaveBeenCalledWith(
            'tef',
            expect.stringContaining('resposta ao prompt admin falhou')
        );
    });

    it('abort que rejeita é engolido e registrado (não lança)', async () => {
        mock(tefAdminAbort).mockRejectedValue(new Error('nada em andamento'));
        await expect(runTefAdminAbort()).resolves.toBeUndefined();
        expect(logInfo).toHaveBeenCalledWith(
            'tef',
            expect.stringContaining('abort da função admin falhou')
        );
    });
});

describe('runPrintTest', () => {
    it('enfileira o cupom HTML de exemplo e devolve o id + driver ativo', async () => {
        mock(buildReceiptHtmlJob).mockResolvedValue({ id: 'job-42' });
        const msg = await runPrintTest(
            makeAppConfig({ printerDriver: 'tcp9100' })
        );
        expect(buildReceiptHtmlJob).toHaveBeenCalledWith(
            expect.any(String),
            expect.any(Number)
        );
        expect(printQueue.enqueue).toHaveBeenCalledWith({ id: 'job-42' });
        expect(msg).toContain('Job job-42 na fila (driver tcp9100)');
    });

    it('falha na captura/fila vira "Impressão falhou: …"', async () => {
        mock(buildReceiptHtmlJob).mockRejectedValue(
            new Error('captura indisponível')
        );
        await expect(runPrintTest(makeAppConfig())).rejects.toThrow(
            'Impressão falhou: captura indisponível'
        );
    });
});

describe('runNfceTest', () => {
    it('enfileira a NFC-e sintética e devolve o id', async () => {
        mock(buildNfceJob).mockResolvedValue({ id: 'nfce-7' });
        const msg = await runNfceTest(makeAppConfig());
        expect(printQueue.enqueue).toHaveBeenCalledWith({ id: 'nfce-7' });
        expect(msg).toContain('NFC-e nfce-7 na fila (driver mock)');
    });

    it('falha vira "NFC-e teste falhou: …"', async () => {
        mock(buildNfceJob).mockRejectedValue(new Error('html inválido'));
        await expect(runNfceTest(makeAppConfig())).rejects.toThrow(
            'NFC-e teste falhou: html inválido'
        );
    });
});

describe('runReprint', () => {
    it('devolve o número do comprovante reimpresso', async () => {
        mock(reprint).mockResolvedValue(9);
        const msg = await runReprint('last');
        expect(reprint).toHaveBeenCalledWith('last');
        expect(msg).toBe('Reimpressão do comprovante Nº 9 enfileirada');
    });

    it('erro do reprint sobe cru (o caller formata)', async () => {
        const err = new Error('comprovante não encontrado (last-nfce)');
        mock(reprint).mockRejectedValue(err);
        await expect(runReprint('last-nfce')).rejects.toBe(err);
    });
});

describe('runExitKiosk', () => {
    it('sucesso encerra o kiosk e registra', async () => {
        const msg = await runExitKiosk();
        expect(exitKiosk).toHaveBeenCalledTimes(1);
        expect(msg).toBe('Kiosk encerrado.');
        expect(logInfo).toHaveBeenCalledWith(
            'config',
            'kiosk encerrado pela tela de config'
        );
    });

    it('falha vira "Sair do kiosk falhou: …"', async () => {
        mock(exitKiosk).mockRejectedValue(new Error('não é device owner'));
        await expect(runExitKiosk()).rejects.toThrow(
            'Sair do kiosk falhou: não é device owner'
        );
    });
});

// As duas proteções são INTERRUPTOR, não temporizador: nada de prazo para o
// nativo, e a mensagem não pode prometer um religar automático que não vem.
describe('desligar as proteções (sem prazo)', () => {
    it('watchdog: chama o nativo sem prazo e avisa que não volta sozinho', async () => {
        const msg = await runSuspendWatchdog();
        expect(suspendWatchdog).toHaveBeenCalledWith();
        expect(msg).toContain('até religarem aqui');
        expect(msg).not.toMatch(/\bmin\b/);
    });

    it('watchdog: se o nativo não confirmou, falha em vez de mentir', async () => {
        mock(suspendWatchdog).mockResolvedValue({ suspended: false });
        await expect(runSuspendWatchdog()).rejects.toThrow(
            'Não consegui desligar o watchdog'
        );
    });

    it('kiosk: chama o nativo sem prazo e avisa que não volta sozinho', async () => {
        const msg = await runSuspendKiosk();
        expect(suspendKiosk).toHaveBeenCalledWith();
        expect(msg).toContain('até religarem aqui');
        expect(msg).not.toMatch(/\bmin\b/);
    });
});

describe('runClearDeviceOwner', () => {
    it('sucesso desprovisiona e registra', async () => {
        const msg = await runClearDeviceOwner();
        expect(clearDeviceOwner).toHaveBeenCalledTimes(1);
        expect(msg).toContain('Device Owner removido');
        expect(logInfo).toHaveBeenCalledWith(
            'config',
            'device owner removido pela tela de config'
        );
    });

    it('a mensagem diz como reativar (só por adb, sem conta Google)', async () => {
        const msg = await runClearDeviceOwner();
        expect(msg).toContain('dpm set-device-owner');
        expect(msg).toContain('sem conta Google');
    });

    it('falha vira "Remover Device Owner falhou: …"', async () => {
        mock(clearDeviceOwner).mockRejectedValue(
            new Error('não é device owner')
        );
        await expect(runClearDeviceOwner()).rejects.toThrow(
            'Remover Device Owner falhou: não é device owner'
        );
    });

    it('não encosta no exitKiosk — quem encerra o lock task é o nativo', async () => {
        await runClearDeviceOwner();
        expect(exitKiosk).not.toHaveBeenCalled();
    });
});

describe('runExportTefTrace', () => {
    it('diz onde o zip ficou', async () => {
        mock(exportTefTrace).mockResolvedValue({
            path: 'Download/TakeatTotem/trace-tef-20261008-120000.zip',
            searched: '/data/user/0/com.takeat.totem',
            files: ['files/CliSiTef.dmp.0', 'files/CliSiTef.dmp.1'],
        });
        await expect(runExportTefTrace()).resolves.toBe(
            '2 arquivo(s) .dmp zipados em ' +
                'Download/TakeatTotem/trace-tef-20261008-120000.zip'
        );
    });

    it('avisa quando não há .dmp', async () => {
        mock(exportTefTrace).mockResolvedValue({
            searched: '/data/user/0/com.takeat.totem',
            files: [],
        });
        await expect(runExportTefTrace()).resolves.toBe(
            'Nenhum arquivo .dmp encontrado em /data/user/0/com.takeat.totem.'
        );
    });

    it('falha do nativo vira erro formatado', async () => {
        mock(exportTefTrace).mockRejectedValue(new Error('sem storage'));
        await expect(runExportTefTrace()).rejects.toThrow(
            'Exportar trace falhou: sem storage'
        );
    });
});

describe('listagens (delegação)', () => {
    it('listRecentArchive delega ao archive com o limite', async () => {
        mock(printArchive.listRecent).mockResolvedValue([{ seq: 3 }]);
        const list = await listRecentArchive();
        expect(printArchive.listRecent).toHaveBeenCalledWith(
            ARCHIVE_LIST_LIMIT
        );
        expect(list).toEqual([{ seq: 3 }]);
    });
});

// makeTefError é reusado por outros batches; garante que continua produzindo
// um TefError real (os catches de TEF dependem do instanceof).
describe('makeTefError (fixture) produz TefError instanciável', () => {
    it('carrega errorType no code', () => {
        const err = makeTefError({ errorType: 'configuration_error' });
        expect(err.body.errorType).toBe('configuration_error');
    });
});
