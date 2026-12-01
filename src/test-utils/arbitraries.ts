// ABOUTME: Arbitraries fast-check compartilhados (Fase 0, F12) — property
// tests de fiscal (datas de borda), isPayRequest e isPrintJob. Sem dep nova
// (fast-check já está nas devDeps, D3). Inclui um crashReportArb (o do
// crashReportHandler.property.test é `const` local, não exportável).
import fc from 'fast-check';
import { createPrintJob, PrintJob } from '../printing/types';
import { CrashReport } from '../utils/crashReportHandler';
import { PayRequest, TefPaymentMethod } from '../tef/types';

const methodArb: fc.Arbitrary<TefPaymentMethod> = fc.constantFrom(
    'credit',
    'debit',
    'voucher',
    'pix'
);

export const payRequestArb: fc.Arbitrary<PayRequest> = fc.record({
    amount: fc
        .double({ min: 0.01, max: 9999, noNaN: true, noDefaultInfinity: true })
        .map((n) => Math.round(n * 100) / 100)
        .filter((n) => n > 0),
    paymentMethod: methodArb,
    tableSessionId: fc.integer({ min: 1, max: 1_000_000 }),
    waiterId: fc.integer({ min: 1, max: 100_000 }),
    token: fc.string({ minLength: 1, maxLength: 40 }),
    channel: fc.constant('self-service' as const),
});

export const printJobArb: fc.Arbitrary<PrintJob> = fc
    .record({
        content: fc.oneof(
            fc.record({
                kind: fc.constant('bitmapBase64' as const),
                data: fc.base64String(),
            }),
            fc.record({
                kind: fc.constant('rawEscpos' as const),
                data: fc.base64String(),
            })
        ),
        widthDots: fc.constantFrom(576 as const, 384 as const),
        cut: fc.boolean(),
    })
    .map((partial) => createPrintJob({ type: 'receipt', ...partial }));

/** Datas de borda p/ o carimbo fiscal (dia/hora/min de 1 dígito, meia-noite,
 *  dezembro, virada) — força os padStart de fiscal.ts. */
export const fiscalDateArb: fc.Arbitrary<Date> = fc.oneof(
    fc.constant(new Date(2026, 0, 1, 0, 0, 0)),
    fc.constant(new Date(2026, 11, 31, 23, 59, 59)),
    fc.constant(new Date(2026, 8, 5, 9, 7, 3)),
    fc.constant(new Date(2026, 2, 1, 0, 5, 9)),
    fc.date({
        min: new Date(2020, 0, 1),
        max: new Date(2030, 11, 31),
        noInvalidDate: true,
    })
);

export const crashReportArb: fc.Arbitrary<CrashReport> = fc.record({
    errorMessage: fc.string(),
    stackTrace: fc.string(),
    timestamp: fc
        .date({
            min: new Date(2020, 0, 1),
            max: new Date(2030, 11, 31),
            noInvalidDate: true,
        })
        .map((d) => d.toISOString()),
    isFatal: fc.boolean(),
});
