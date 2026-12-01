// ABOUTME: Mocks de serviço compartilhados (Fase 0) — unifica os TRÊS
// pedidos de "driver TEF fake" (money 2-fases, resilience pay/onEvent, wiring
// fakes.ts) num só `makeFakeTefDriver(scenario)`, além de fakePrintQueue/
// fakeTefRegistry/fakeReprint/fakeExitKiosk/fakePrintVias/makeTefError.
// Consome configActions, useAppConfig, createBridgeRouter, twoPhase,
// payHandlers, recovery.
import { PrintJob } from '../printing/types';
import {
    AgentErrorBody,
    AgentErrorStatus,
    PayEvent,
    PayRequest,
    PayResult,
    TefDriver,
    TefError,
} from '../tef/types';
import { aPayResult } from './domainFixtures';

// ---------------------------------------------------------------------------
// PrintQueue fake (enqueue / enqueueAndWait)
// ---------------------------------------------------------------------------

export interface FakePrintQueue {
    enqueue: jest.Mock;
    enqueueAndWait: jest.Mock;
    /** Jobs vistos por enqueue/enqueueAndWait (inspecionável). */
    enqueued: PrintJob[];
}

export const fakePrintQueue = (): FakePrintQueue => {
    const enqueued: PrintJob[] = [];
    return {
        enqueued,
        enqueue: jest.fn((job: PrintJob) => {
            enqueued.push(job);
            return Promise.resolve();
        }),
        enqueueAndWait: jest.fn((job: PrintJob, _timeoutMs?: number) => {
            enqueued.push(job);
            return Promise.resolve();
        }),
    };
};

// ---------------------------------------------------------------------------
// TefRegistry fake (getActive / setActive / register / all)
// ---------------------------------------------------------------------------

export interface FakeTefRegistry {
    getActive: jest.Mock;
    getActiveName: jest.Mock;
    setActive: jest.Mock;
    register: jest.Mock;
    all: jest.Mock;
}

export const fakeTefRegistry = (
    active: TefDriver | null = null
): FakeTefRegistry => {
    let current = active;
    const drivers: TefDriver[] = active ? [active] : [];
    return {
        getActive: jest.fn(() => current),
        getActiveName: jest.fn(() => current?.name ?? null),
        setActive: jest.fn((name: string) => {
            current = drivers.find((d) => d.name === name) ?? current;
        }),
        register: jest.fn((driver: TefDriver) => {
            drivers.push(driver);
        }),
        all: jest.fn(() => [...drivers]),
    };
};

// ---------------------------------------------------------------------------
// makeTefError + makeFakeTefDriver(scenario)
// ---------------------------------------------------------------------------

export const makeTefError = (
    over: Partial<AgentErrorBody> = {},
    httpStatus: AgentErrorStatus = 500
): TefError =>
    new TefError(
        {
            errorType: 'sitef_error',
            message: 'falha simulada',
            details: { providerCode: '4', providerMessage: 'NEGADA' },
            shouldContactTEFSupport: false,
            responseCode: '4',
            ...over,
        },
        httpStatus
    );

export type TefFakeScenario =
    'aprovado' | 'negado' | 'timeout' | 'queda' | 'cancelado';

export interface FakeTefDriver extends TefDriver {
    pay: jest.Mock;
    cancelCurrent: jest.Mock;
    undoCancelCurrent: jest.Mock;
    confirmPending: jest.Mock;
    confirmTransaction: jest.Mock;
    preparePayment: jest.Mock;
    replyPrompt: jest.Mock;
    isAvailable: jest.Mock;
}

/** Driver TEF fake dirigível por cenário. `aprovado` resolve PayResult (SEM
 *  confirmar — 2 fases); os demais emitem o PayEvent terminal e lançam
 *  TefError; `timeout` nunca resolve (deixa o request estourar o próprio
 *  timeout). */
export const makeFakeTefDriver = (
    scenario: TefFakeScenario = 'aprovado',
    resultOver: Partial<PayResult> = {}
): FakeTefDriver => {
    const result = aPayResult(resultOver);

    const pay = jest.fn(
        (
            _req: PayRequest,
            onEvent: (e: PayEvent) => void
        ): Promise<PayResult> => {
            onEvent({ kind: 'processing' });
            switch (scenario) {
                case 'aprovado':
                    onEvent({ kind: 'approved', ...result });
                    return Promise.resolve(result);
                case 'negado':
                    onEvent({ kind: 'denied', code: 4, message: 'NEGADA' });
                    return Promise.reject(makeTefError({ message: 'NEGADA' }));
                case 'cancelado':
                    onEvent({ kind: 'aborted' });
                    return Promise.reject(
                        makeTefError({ message: 'cancelada' })
                    );
                case 'queda':
                    onEvent({
                        kind: 'error',
                        code: 'FALL',
                        message: 'queda de conexão',
                    });
                    return Promise.reject(
                        makeTefError(
                            {
                                errorType: 'service_not_running',
                                message: 'queda',
                            },
                            503
                        )
                    );
                case 'timeout':
                default:
                    return new Promise<PayResult>(() => undefined);
            }
        }
    );

    return {
        name: 'fake-tef',
        pay,
        cancelCurrent: jest.fn(() => Promise.resolve()),
        undoCancelCurrent: jest.fn(() => Promise.resolve()),
        confirmPending: jest.fn(() => Promise.resolve()),
        confirmTransaction: jest.fn(() => Promise.resolve()),
        preparePayment: jest.fn(() =>
            Promise.resolve({
                cupom: '1',
                data: '20260721',
                hora: '153000',
            })
        ),
        replyPrompt: jest.fn(() => Promise.resolve()),
        isAvailable: jest.fn(() => Promise.resolve(true)),
    };
};

// ---------------------------------------------------------------------------
// Helpers menores
// ---------------------------------------------------------------------------

/** reprint(target) → seq enfileirado. */
export const fakeReprint = (seq = 42): jest.Mock =>
    jest.fn(() => Promise.resolve(seq));

/** exitKiosk() → resolve (ou rejeita se `error`). */
export const fakeExitKiosk = (error?: Error): jest.Mock =>
    jest.fn(() => (error ? Promise.reject(error) : Promise.resolve()));

/** printVias(result, sessionId) → true (todas as vias saíram). */
export const fakePrintVias = (ok = true): jest.Mock =>
    jest.fn(() => Promise.resolve(ok));
