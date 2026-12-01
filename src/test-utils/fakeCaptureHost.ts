// ABOUTME: Fake da captura offscreen (Fase 0, F9) — fakeia
// react-native-view-shot (`captureRef`) e o contrato dos hosts de captura
// (`captureReceipt`/`captureHtmlTiles`) resolvendo um bitmap base64 canônico
// ou rejeitando CAPTURE_UNAVAILABLE. Usado pelos testes de
// buildReceiptHtmlJob/buildNfceJob e do HtmlCaptureHost.
import { PrinterError } from '../printing/types';

/** Bitmap base64 canônico devolvido pela captura fake. */
export const CANONICAL_BITMAP_BASE64 = 'UE5HYml0bWFwZmFrZQ==';

export interface FakeCaptureHost {
    /** Passe no jest.mock('react-native-view-shot', () => host.viewShotMock). */
    viewShotMock: { captureRef: jest.Mock };
    /** LEGADO: captura de bitmap ÚNICO (resolve bitmap ou rejeita). Nenhum
     *  host tem mais esse contrato — o antigo ReceiptCaptureHost saiu com o
     *  render local em 23/07; sobra coberto pelo smoke test das fixtures. */
    captureReceipt: jest.Mock;
    /** Contrato do HtmlCaptureHost: resolve N tiles ou rejeita. */
    captureHtmlTiles: jest.Mock;
    /** Próximas capturas rejeitam com PrinterError(code). */
    failWith(code?: string): void;
    reset(): void;
}

export const makeFakeCaptureHost = (): FakeCaptureHost => {
    let failCode: string | null = null;

    const guard = <T>(produce: () => T): Promise<T> =>
        failCode
            ? Promise.reject(
                  new PrinterError(failCode, 'captura offscreen indisponível')
              )
            : Promise.resolve(produce());

    const captureRef = jest.fn(() =>
        guard(() => `data:image/png;base64,${CANONICAL_BITMAP_BASE64}`)
    );

    return {
        viewShotMock: { captureRef },
        captureReceipt: jest.fn(() => guard(() => CANONICAL_BITMAP_BASE64)),
        captureHtmlTiles: jest.fn((tileCount = 1) =>
            guard(() =>
                Array.from({ length: tileCount }, () => CANONICAL_BITMAP_BASE64)
            )
        ),
        failWith(code = 'CAPTURE_UNAVAILABLE') {
            failCode = code;
        },
        reset() {
            failCode = null;
        },
    };
};
