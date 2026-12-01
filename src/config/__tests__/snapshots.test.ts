// ABOUTME: Testes de snapshots.ts — AppConfig → recorte que cada camada
// (impressão/TEF) consome. Foco na porta TCP (`Number(port) || 9100`, onde
// '0' cai em 9100 por ser falsy) e nos trims de todos os campos de texto.
import { makeAppConfig } from '../../test-utils/makeAppConfig';
import { toPrinterSnapshot, toTefSnapshot } from '../snapshots';

describe('toPrinterSnapshot', () => {
    it('mapeia os campos de impressão do config', () => {
        const snap = toPrinterSnapshot(
            makeAppConfig({
                printerDriver: 'tcp9100',
                printerMockHealth: 'ok',
                printerWidth: 384,
                printerTcpHost: '10.0.0.9',
                printerTcpPort: '9100',
            })
        );
        expect(snap).toEqual({
            driver: 'tcp9100',
            mockHealth: 'ok',
            widthDots: 384,
            forceRaw: false,
            tcpHost: '10.0.0.9',
            tcpPort: 9100,
        });
    });

    it.each([
        ['9100', 9100],
        ['9200', 9200],
        ['', 9100],
        ['abc', 9100],
        ['0', 9100], // 0 é falsy → cai no default 9100
    ])('tcpPort %p → %p', (port, expected) => {
        const snap = toPrinterSnapshot(makeAppConfig({ printerTcpPort: port }));
        expect(snap.tcpPort).toBe(expected);
    });

    it.each([
        [576, true, true],
        [576, false, false],
        [384, true, false], // forçar só vale em 576
    ] as const)(
        'width %p + force %p → forceRaw %p',
        (width, force, expected) => {
            const snap = toPrinterSnapshot(
                makeAppConfig({ printerWidth: width, printerForceRaw: force })
            );
            expect(snap.forceRaw).toBe(expected);
        }
    );

    it('faz trim do tcpHost', () => {
        const snap = toPrinterSnapshot(
            makeAppConfig({ printerTcpHost: '  192.168.0.5  ' })
        );
        expect(snap.tcpHost).toBe('192.168.0.5');
    });
});

describe('toTefSnapshot', () => {
    it('mapeia todos os campos, com trim nos textos e booleanos diretos', () => {
        const snap = toTefSnapshot(
            makeAppConfig({
                tefDriver: 'fiserv-sitef',
                tefMockScenario: 'negado',
                tefBackendUrl: '  http://10.0.2.2:3333  ',
                sitefEmpresa: '  00000000  ',
                sitefHost: '  10.0.2.2:4096  ',
                sitefCnpjLoja: '  12345678000195  ',
                sitefCnpjSoftware: '  98765432000198  ',
                sitefOperador: '  0001  ',
                sitefComExterna: '4',
                sitefCaCertPath: '  /data/ca_cert.pem  ',
                sitefTlsToken: '  1234-5678-9012-3456  ',
                sitefTerminal: '  TK000001  ',
                sitefHomologacao: true,
                sitefSemPinpad: true,
                tefPrintSaleVias: true,
            })
        );
        expect(snap).toEqual({
            driver: 'fiserv-sitef',
            mockScenario: 'negado',
            backendUrl: 'http://10.0.2.2:3333',
            sitefEmpresa: '00000000',
            sitefHost: '10.0.2.2:4096',
            sitefCnpjLoja: '12345678000195',
            sitefCnpjSoftware: '98765432000198',
            sitefOperador: '0001',
            sitefComExterna: '4',
            sitefCaCertPath: '/data/ca_cert.pem',
            sitefTlsToken: '1234-5678-9012-3456',
            sitefTerminal: 'TK000001',
            sitefHomologacao: true,
            sitefSemPinpad: true,
            printSaleVias: true,
        });
    });

    it('preserva booleanos false (não vira sempre true)', () => {
        const snap = toTefSnapshot(
            makeAppConfig({
                sitefComExterna: '0',
                sitefHomologacao: false,
                sitefSemPinpad: false,
                tefPrintSaleVias: false,
            })
        );
        expect(snap.sitefComExterna).toBe('0');
        expect(snap.sitefHomologacao).toBe(false);
        expect(snap.sitefSemPinpad).toBe(false);
        expect(snap.printSaleVias).toBe(false);
    });
});
