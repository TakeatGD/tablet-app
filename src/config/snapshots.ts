// ABOUTME: AppConfig → snapshots das camadas de impressão/TEF. O
// mapeamento é conhecimento da config (quais campos alimentam cada
// camada); morava no App.tsx. Imports type-only: este módulo não puxa os
// singletons dos services.
import type { PrinterConfigSnapshot } from '../printing/printerService';
import type { TefConfigSnapshot } from '../tef/tefService';
import { AppConfig } from './AppConfig';

export const toPrinterSnapshot = (
    config: AppConfig
): PrinterConfigSnapshot => ({
    driver: config.printerDriver,
    mockHealth: config.printerMockHealth,
    widthDots: config.printerWidth,
    forceRaw: config.printerWidth === 576 && config.printerForceRaw,
    tcpHost: config.printerTcpHost.trim(),
    tcpPort: Number(config.printerTcpPort) || 9100,
});

export const toTefSnapshot = (config: AppConfig): TefConfigSnapshot => ({
    driver: config.tefDriver,
    mockScenario: config.tefMockScenario,
    backendUrl: config.tefBackendUrl.trim(),
    sitefEmpresa: config.sitefEmpresa.trim(),
    sitefHost: config.sitefHost.trim(),
    sitefCnpjLoja: config.sitefCnpjLoja.trim(),
    sitefCnpjSoftware: config.sitefCnpjSoftware.trim(),
    sitefOperador: config.sitefOperador.trim(),
    sitefComExterna: config.sitefComExterna,
    sitefCaCertPath: config.sitefCaCertPath.trim(),
    sitefTlsToken: config.sitefTlsToken.trim(),
    sitefTerminal: config.sitefTerminal.trim(),
    sitefHomologacao: config.sitefHomologacao,
    sitefSemPinpad: config.sitefSemPinpad,
    printSaleVias: config.tefPrintSaleVias,
});
