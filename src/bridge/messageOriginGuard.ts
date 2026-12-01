// ABOUTME: Guarda de origem do onMessage da bridge — valida a URL do
// documento remetente (nativeEvent.url) contra a MESMA allowlist da
// navegação antes de rotear PAY/PRINT/etc. A allowlist impede documento
// estranho de CARREGAR; esta guarda impede documento estranho de FALAR
// (postMessage é global no WebView).
import { isAllowedUrl } from '../utils/navigationAllowlist';

/** Loga a 1ª ocorrência sem URL e depois a cada 100 — contagem pro
 *  diagnóstico de campo sem afogar o log rotativo. */
const MISSING_URL_LOG_EVERY = 100;

export type MessageOriginGuard = (
    senderUrl: string | null | undefined,
    totemHost: string | null
) => boolean;

export const createMessageOriginGuard = (
    log: (message: string) => void
): MessageOriginGuard => {
    let missingUrlCount = 0;
    return (senderUrl, totemHost) => {
        // Fail-open COM contagem quando a URL não vem: no
        // react-native-webview 13.6.4 (Android) o onMessage monta o evento
        // com webView.getUrl() — null antes do 1º commit de página (boot
        // frio) — e o ramo sem WebViewClient omite o campo por completo.
        // Fail-closed mataria HELLO/PAY em devices da frota que reportem
        // url vazia; página estranha não alcança este ramo sem antes ser
        // barrada pela MESMA allowlist ao carregar.
        if (typeof senderUrl !== 'string' || senderUrl.length === 0) {
            missingUrlCount += 1;
            if (
                missingUrlCount === 1 ||
                missingUrlCount % MISSING_URL_LOG_EVERY === 0
            ) {
                log(
                    'onMessage sem url do remetente — aceito (fail-open), ' +
                        `total=${missingUrlCount}`
                );
            }
            return true;
        }
        if (isAllowedUrl(senderUrl, totemHost)) {
            return true;
        }
        // Descarte silencioso pro remetente (sem eco) — só a linha local.
        log(
            'mensagem descartada — origem fora da allowlist: ' +
                senderUrl.slice(0, 120)
        );
        return false;
    };
};
