// ABOUTME: Builders de objetos de domínio canônicos (Fase 0, F10) —
// consolida PAYLOAD/REQ/APPROVED/APPROVED_FIELDS/CFG hoje recopiados em cada
// suíte tef. Ponto único quando o contrato mudar. Reexporta os samples.
import { AppConfig, DEFAULT_CONFIG } from '../config/AppConfig';
import { SAMPLE_DANFE_HTML } from '../printing/nfce/sampleDanfe';
import { SAMPLE_RECEIPT } from '../printing/receipt/sampleReceipt';
import { createPrintJob, PrintJob } from '../printing/types';
import { FiservSitefConfig } from '../tef/fiservsitef/params';
import { PayRequest, PayResult } from '../tef/types';

export const aPayRequest = (over: Partial<PayRequest> = {}): PayRequest => ({
    amount: 25.9,
    paymentMethod: 'credit',
    tableSessionId: 12345,
    waiterId: 678,
    token: 'jwt-teste',
    channel: 'self-service',
    ...over,
});

export const aPayResult = (over: Partial<PayResult> = {}): PayResult => ({
    nsu: '000123',
    authCode: 'AUT042',
    brand: 'MASTERCARD',
    receiptText: 'VIA CLIENTE',
    merchantReceiptText: 'VIA ESTAB',
    ...over,
});

/** Campos crus (TipoCampo) de uma aprovação CliSiTef — o que o
 *  fieldsToPayResult transforma em PayResult. */
export const approvedFiservFields = (
    over: Record<string, string> = {}
): Record<string, string> => ({
    '100': '0200',
    '121': 'VIA CLIENTE',
    '122': 'VIA ESTAB',
    '133': '000123',
    '135': 'AUT042',
    '156': 'MASTERCARD',
    ...over,
});

export const aFiservConfig = (
    over: Partial<FiservSitefConfig> = {}
): FiservSitefConfig => ({
    loja: '00000000',
    host: '10.0.2.2:4096',
    cnpjLoja: '12345678000195',
    cnpjAutomacao: '98765432000198',
    operador: '0001',
    comExterna: '0',
    terminal: 'TK000001',
    ...over,
});

export const aPrintJob = (over: Partial<PrintJob> = {}): PrintJob => ({
    ...createPrintJob({
        type: 'receipt',
        content: { kind: 'bitmapBase64', data: 'UE5H' },
        widthDots: 576,
        cut: true,
    }),
    ...over,
});

export const anAppConfig = (over: Partial<AppConfig> = {}): AppConfig => ({
    ...DEFAULT_CONFIG,
    ...over,
});

export { SAMPLE_RECEIPT, SAMPLE_DANFE_HTML };
