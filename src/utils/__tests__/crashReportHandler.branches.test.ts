// ABOUTME: Fecha os branches restantes de crashReportHandler — os corpos
// dos handlers globais (setGlobalHandler + encadeamento do anterior e
// unhandledrejection), o envio com ack via LoggingModule, o catch do
// sendLogAck, o catch externo do getItem e o provisionamento de token.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';
import {
    initCrashReportHandler,
    provisionCrashReportToken,
    sendPendingCrashReport,
    CrashReport,
} from '../crashReportHandler';

jest.mock('react-native', () => {
    const actualRN = jest.requireActual('react-native');
    actualRN.NativeModules.LoggingModule = {
        sendLog: jest.fn(),
        sendLogAck: jest.fn(),
        setAuthToken: jest.fn(),
    };
    return actualRN;
});

const CRASH_REPORT_KEY = '@Takeat:crashReport';
const mockSendLogAck = NativeModules.LoggingModule.sendLogAck as jest.Mock;
const mockSetAuthToken = NativeModules.LoggingModule.setAuthToken as jest.Mock;

const flush = (): Promise<void> => Promise.resolve().then(() => undefined);

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;
type RejectionHandler = (event: unknown) => void;

/** globalThis do RN não tipa addEventListener — cast contido no boundary,
 *  espelhando o do próprio crashReportHandler. */
const g = globalThis as {
    addEventListener?: (type: string, listener: RejectionHandler) => void;
};

/** Registra os handlers e devolve os callbacks capturados. `previous`
 *  simula o handler global que existia antes (o init encadeia nele). */
const capture = (
    previous?: jest.Mock
): {
    globalHandler: GlobalHandler;
    rejectionHandler: RejectionHandler;
} => {
    const origSet = ErrorUtils.setGlobalHandler;
    const origGet = ErrorUtils.getGlobalHandler;
    const origAdd = g.addEventListener;
    const setMock = jest.fn();
    const addMock = jest.fn();
    (ErrorUtils as { setGlobalHandler: unknown }).setGlobalHandler = setMock;
    (ErrorUtils as { getGlobalHandler: unknown }).getGlobalHandler = jest.fn(
        () => previous
    );
    g.addEventListener = addMock;
    try {
        initCrashReportHandler();
    } finally {
        (ErrorUtils as { setGlobalHandler: unknown }).setGlobalHandler =
            origSet;
        (ErrorUtils as { getGlobalHandler: unknown }).getGlobalHandler =
            origGet;
        g.addEventListener = origAdd;
    }
    const rejectionCall = addMock.mock.calls.find(
        (c) => c[0] === 'unhandledrejection'
    );
    return {
        globalHandler: setMock.mock.calls[0][0] as GlobalHandler,
        rejectionHandler: rejectionCall?.[1] as RejectionHandler,
    };
};

const readStored = async (): Promise<CrashReport | null> => {
    const raw = await AsyncStorage.getItem(CRASH_REPORT_KEY);
    return raw ? (JSON.parse(raw) as CrashReport) : null;
};

let consoleErrorSpy: jest.SpyInstance;

beforeEach(async () => {
    await AsyncStorage.clear();
    mockSendLogAck.mockReset();
    mockSendLogAck.mockResolvedValue(true);
    mockSetAuthToken.mockClear();
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
});

afterEach(() => {
    consoleErrorSpy.mockRestore();
});

describe('setGlobalHandler callback (l.51-55)', () => {
    it('Error fatal → persiste report com a mensagem e isFatal true', async () => {
        const { globalHandler } = capture();
        globalHandler(new Error('boom nativo'), true);
        await flush();

        const stored = await readStored();
        expect(stored?.errorMessage).toBe('boom nativo');
        expect(stored?.isFatal).toBe(true);
        expect(stored?.stackTrace.length).toBeGreaterThan(0);
    });

    it('não-Error e isFatal ausente → new Error(String(x)), isFatal false', async () => {
        const { globalHandler } = capture();
        globalHandler('falha crua');
        await flush();

        const stored = await readStored();
        expect(stored?.errorMessage).toBe('falha crua');
        expect(stored?.isFatal).toBe(false);
    });

    it('encadeia o handler anterior DEPOIS do save (crash nativo preservado)', async () => {
        const previous = jest.fn();
        const { globalHandler } = capture(previous);
        const err = new Error('boom encadeado');
        globalHandler(err, true);
        // O previous só dispara após o finally do save.
        expect(previous).not.toHaveBeenCalled();
        await flush();
        await flush();

        expect(previous).toHaveBeenCalledWith(err, true);
        const stored = await readStored();
        expect(stored?.errorMessage).toBe('boom encadeado');
    });
});

describe('unhandledrejection callback (l.62-66)', () => {
    it('reason Error → persiste a mensagem da rejeição (não fatal)', async () => {
        const { rejectionHandler } = capture();
        expect(rejectionHandler).toBeDefined();
        rejectionHandler({ reason: new Error('promessa quebrou') });
        await flush();

        const stored = await readStored();
        expect(stored?.errorMessage).toBe('promessa quebrou');
        expect(stored?.isFatal).toBe(false);
    });

    it('reason não-Error → new Error(String(reason))', async () => {
        const { rejectionHandler } = capture();
        rejectionHandler({ reason: 'motivo cru' });
        await flush();

        const stored = await readStored();
        expect(stored?.errorMessage).toBe('motivo cru');
    });
});

describe('sendPendingCrashReport — envio via LoggingModule', () => {
    const seed: CrashReport = {
        errorMessage: 'erro salvo',
        stackTrace: 'Error: erro salvo\n    at x',
        timestamp: '2026-01-01T00:00:00.000Z',
        isFatal: true,
    };

    it('report presente + ack true → envia com bundle e apaga do storage', async () => {
        await AsyncStorage.setItem(CRASH_REPORT_KEY, JSON.stringify(seed));

        await sendPendingCrashReport();

        expect(mockSendLogAck).toHaveBeenCalledTimes(1);
        expect(mockSendLogAck).toHaveBeenCalledWith(
            'crash_report',
            JSON.stringify({
                stackTrace: seed.stackTrace,
                timestamp: seed.timestamp,
                isFatal: seed.isFatal,
            }),
            'erro salvo'
        );
        expect(await AsyncStorage.getItem(CRASH_REPORT_KEY)).toBeNull();
    });

    it('ack false (sem token/não-2xx) → retém o report no storage', async () => {
        await AsyncStorage.setItem(CRASH_REPORT_KEY, JSON.stringify(seed));
        mockSendLogAck.mockResolvedValueOnce(false);

        await sendPendingCrashReport();

        expect(await AsyncStorage.getItem(CRASH_REPORT_KEY)).not.toBeNull();
    });

    it('sendLogAck rejeita → console.error e mantém o report no storage', async () => {
        await AsyncStorage.setItem(CRASH_REPORT_KEY, JSON.stringify(seed));
        const err = new Error('rede fora');
        mockSendLogAck.mockRejectedValueOnce(err);

        await expect(sendPendingCrashReport()).resolves.toBeUndefined();

        expect(consoleErrorSpy).toHaveBeenCalledWith(
            'Failed to send crash report:',
            err
        );
        expect(await AsyncStorage.getItem(CRASH_REPORT_KEY)).not.toBeNull();
    });

    it('getItem rejeita → catch externo loga e não lança (l.113)', async () => {
        const err = new Error('storage corrompido');
        (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(err);

        await expect(sendPendingCrashReport()).resolves.toBeUndefined();

        expect(consoleErrorSpy).toHaveBeenCalledWith(
            'Failed to read crash report from storage:',
            err
        );
        expect(mockSendLogAck).not.toHaveBeenCalled();
    });
});

describe('provisionCrashReportToken', () => {
    it('provisiona o token no LoggingModule e tenta o pendente; dedupe', async () => {
        provisionCrashReportToken('jwt-prov-1');
        provisionCrashReportToken('jwt-prov-1');
        await flush();

        expect(mockSetAuthToken).toHaveBeenCalledTimes(1);
        expect(mockSetAuthToken).toHaveBeenCalledWith('jwt-prov-1');

        provisionCrashReportToken('jwt-prov-2');
        expect(mockSetAuthToken).toHaveBeenCalledTimes(2);
    });

    it('token vazio é ignorado', () => {
        provisionCrashReportToken('');
        expect(mockSetAuthToken).not.toHaveBeenCalled();
    });
});
