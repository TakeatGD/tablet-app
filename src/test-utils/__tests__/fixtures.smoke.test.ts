// ABOUTME: Smoke da Fase 0 — importa TODAS as fixtures compartilhadas,
// instancia cada fake e faz 1 assert trivial por fixture. Prova que a base
// do paralelismo compila e roda ANTES de os batches downstream a consumirem.

// A cadeia do driver fiserv puxa fileLogger → react-native-fs (não
// transpilado; toda suíte que toca essa cadeia o mocka — padrão do repo).
jest.mock('react-native-fs', () => ({
    DocumentDirectoryPath: '/docs',
    mkdir: jest.fn(() => Promise.resolve()),
    writeFile: jest.fn(() => Promise.resolve()),
    appendFile: jest.fn(() => Promise.resolve()),
    readFile: jest.fn(() => Promise.resolve('')),
    exists: jest.fn(() => Promise.resolve(false)),
    unlink: jest.fn(() => Promise.resolve()),
    moveFile: jest.fn(() => Promise.resolve()),
    readDir: jest.fn(() => Promise.resolve([])),
}));

import { advanceAsync, flushMicrotasks, tick } from '../async';
import {
    crashReportArb,
    fiscalDateArb,
    payRequestArb,
    printJobArb,
} from '../arbitraries';
import {
    CANONICAL_BITMAP_BASE64,
    makeFakeCaptureHost,
} from '../fakeCaptureHost';
import { installNativeModules } from '../fakeNativeModules';
import { makeNetInfo } from '../fakeNetInfo';
import { makeFakeRnfs } from '../fakeRnfs';
import { makeAppConfig } from '../makeAppConfig';
import {
    aFiservConfig,
    anAppConfig,
    aPayRequest,
    aPayResult,
    aPrintJob,
    approvedFiservFields,
    SAMPLE_DANFE_HTML,
    SAMPLE_RECEIPT,
} from '../domainFixtures';
import {
    fakeExitKiosk,
    fakePrintQueue,
    fakePrintVias,
    fakeReprint,
    fakeTefRegistry,
    makeFakeTefDriver,
    makeTefError,
} from '../serviceMocks';
import {
    makeSunmiNative,
    statusScenario,
    sunmiNativeError,
} from '../../printing/sunmik2/__testkit__/fakeSunmiNative';
import { makeFakeTcpSocket } from '../../printing/tcp9100/__testkit__/fakeTcpSocket';
import {
    configError,
    makeDriverHarness,
    makeFiservHarness,
    scenarios,
} from '../../tef/fiservsitef/__testkit__/fakeFiservNative';
import {
    makePayHandlerDeps,
    makeRecoveryDeps,
} from '../../tef/__tests__/fixtures/makeTefDeps';
import { renderHook } from '../renderHarness';

describe('Fase 0 fixtures smoke', () => {
    it('async helpers rodam', async () => {
        await expect(tick()).resolves.toBeUndefined();
        await expect(flushMicrotasks()).resolves.toBeUndefined();
        jest.useFakeTimers();
        await advanceAsync(0);
        jest.useRealTimers();
    });

    it('arbitraries geram amostras válidas', () => {
        const sampleOf = <T>(arb: { generate: unknown }): T => {
            // fast-check sampling via require p/ não acoplar a API interna.
            const fc = require('fast-check');
            return fc.sample(arb, 1)[0] as T;
        };
        expect(sampleOf(payRequestArb)).toHaveProperty(
            'channel',
            'self-service'
        );
        expect(sampleOf(printJobArb)).toHaveProperty('id');
        expect(sampleOf(fiscalDateArb)).toBeInstanceOf(Date);
        expect(sampleOf(crashReportArb)).toHaveProperty('errorMessage');
    });

    it('fakeCaptureHost captura e falha sob demanda', async () => {
        const host = makeFakeCaptureHost();
        await expect(host.captureReceipt()).resolves.toBe(
            CANONICAL_BITMAP_BASE64
        );
        host.failWith();
        await expect(host.captureHtmlTiles(2)).rejects.toMatchObject({
            code: 'CAPTURE_UNAVAILABLE',
        });
    });

    it('fakeNativeModules injeta módulos e emite evento nativo', () => {
        const nm = installNativeModules();
        expect(nm.NativeModules.TotemConfigModule.TOTEM_URL).toBeTruthy();
        const received: unknown[] = [];
        nm.DeviceEventEmitter.addListener('FiservSitefEvent', (p: unknown) =>
            received.push(p)
        );
        nm.emitNative('FiservSitefEvent', { type: 'event', code: 5000 });
        expect(received).toHaveLength(1);
    });

    it('fakeNetInfo dispara os listeners no setConnected', () => {
        const net = makeNetInfo(true);
        const states: boolean[] = [];
        net.mock.addEventListener((s: { isConnected: boolean }) =>
            states.push(s.isConnected)
        );
        net.setConnected(false);
        expect(states).toEqual([true, false]);
    });

    it('fakeRnfs faz round-trip e injeta falha', async () => {
        const fs = makeFakeRnfs();
        await fs.rnfs.writeFile('/docs/a.txt', 'oi');
        await expect(fs.rnfs.readFile('/docs/a.txt')).resolves.toBe('oi');
        fs.failNext('writeFile');
        await expect(fs.rnfs.writeFile('/docs/b.txt', 'x')).rejects.toThrow();
    });

    it('makeAppConfig e domainFixtures montam objetos canônicos', () => {
        expect(makeAppConfig({ printerWidth: 384 }).printerWidth).toBe(384);
        expect(anAppConfig().tefDriver).toBe('mock');
        expect(aPayRequest().channel).toBe('self-service');
        expect(aPayResult().nsu).toBe('000123');
        expect(approvedFiservFields()['156']).toBe('MASTERCARD');
        expect(aFiservConfig().loja).toBe('00000000');
        expect(aPrintJob()).toHaveProperty('id');
        expect(SAMPLE_RECEIPT).toBeDefined();
        expect(typeof SAMPLE_DANFE_HTML).toBe('string');
    });

    it('serviceMocks: fila, registry, driver e helpers', async () => {
        const queue = fakePrintQueue();
        await queue.enqueue(aPrintJob());
        expect(queue.enqueued).toHaveLength(1);

        const driver = makeFakeTefDriver('aprovado');
        const registry = fakeTefRegistry(driver);
        expect(registry.getActive()).toBe(driver);

        const events: string[] = [];
        const result = await driver.pay(aPayRequest(), (e: { kind: string }) =>
            events.push(e.kind)
        );
        expect(result.nsu).toBe('000123');
        expect(events).toContain('approved');

        const negado = makeFakeTefDriver('negado');
        await expect(
            negado.pay(aPayRequest(), () => undefined)
        ).rejects.toBeInstanceOf(Error);

        expect(makeTefError().code).toBe('sitef_error');
        await expect(fakeReprint(7)()).resolves.toBe(7);
        await expect(fakeExitKiosk()()).resolves.toBeUndefined();
        await expect(fakePrintVias()()).resolves.toBe(true);
    });

    it('fakeSunmiNative grava chamadas e mapeia erro', async () => {
        const native = makeSunmiNative();
        await native.printBitmapBase64('UE5H', true);
        expect(native.calls[0]).toMatchObject({ method: 'printBitmapBase64' });
        expect(statusScenario({ state: 'PAPER_OUT' }).state).toBe('PAPER_OUT');
        expect(sunmiNativeError('PAPER_OUT', 'sem papel')).toHaveProperty(
            'code',
            'PAPER_OUT'
        );
    });

    it('fakeTcpSocket conecta e registra a escrita', () => {
        const tcp = makeFakeTcpSocket();
        const socket = tcp.mock.default.createConnection(
            { host: '10.0.2.2', port: 9100 },
            () => undefined
        ) as { write: (d: Uint8Array, e?: unknown, cb?: () => void) => void };
        socket.write(Uint8Array.from([0x41]));
        expect(tcp.state.written).toHaveLength(1);
        expect(tcp.state.connections[0]).toEqual({
            host: '10.0.2.2',
            port: 9100,
        });
    });

    it('fakeFiservNative: harness, driver e presets', async () => {
        const h = makeFiservHarness();
        expect(h.native.startPayment).toBeDefined();
        expect(scenarios.approved().resultCode).toBe(0);
        expect(scenarios.declined().resultCode).toBe(4);
        expect(scenarios.pendingResolved().resultCode).toBe(-13);
        expect(configError()).toHaveProperty('code', 'CONFIG_ERROR_3');

        const dh = makeDriverHarness();
        const promise = dh.driver
            .pay(aPayRequest(), () => undefined)
            .catch(() => undefined);
        await tick();
        await dh.settle(scenarios.approved());
        await promise;
        expect(dh.native.startPayment).toHaveBeenCalled();
        expect(dh.fiscalCalls.length).toBeGreaterThan(0);
    });

    it('makeTefDeps: recovery e payHandler deps', () => {
        const rec = makeRecoveryDeps();
        expect(rec.journal).toBeDefined();
        expect(Array.isArray(rec.logs)).toBe(true);
        rec.logInfo('oi');
        expect(rec.logs).toContain('oi');

        const pay = makePayHandlerDeps();
        expect(pay.emitEvent).toBeDefined();
        pay.logger('pong');
        expect(pay.logs).toContain('pong');
    });

    it('renderHarness renderHook (D-RENDER) funciona', () => {
        const { result } = renderHook(() => 21 * 2);
        expect(result.current).toBe(42);
    });
});
