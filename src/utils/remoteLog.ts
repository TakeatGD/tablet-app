// ABOUTME: Alerta remoto best-effort (LoggingModule.sendLog) — o canal que
// leva um evento grave do totem pro backend quando o app-*.txt local não vai
// ser lido (ou nem existe mais: o uninstall de 11/09 levou junto a evidência
// das instabilidades do MK15). Extraído do tefService, que tinha a única
// cópia disto e uma pegadinha que custou caro.
import { NativeModules } from 'react-native';

interface LoggingModuleShape {
    sendLog?: (
        logType: string,
        bundleData: string,
        errorMessage: string,
        options: object
    ) => void;
}

export const REMOTE_TEXT_MAX = 200;

/**
 * Texto livre (mensagem do SiTef, erro) pronto pro log remoto: sequência de
 * 5+ dígitos vira `#` (CPF, telefone, PAN e NSU não saem do aparelho; código
 * curto como "219 - Nao existe conf." passa) e o resultado é cortado em
 * {@link REMOTE_TEXT_MAX}. Mascara ANTES de cortar — cortar primeiro podia
 * deixar o rabo de um número com menos de 5 dígitos e escapar da máscara.
 */
export const maskRemoteText = (text: string | null | undefined): string =>
    (text ?? '')
        .replace(/\d{5,}/g, (run) => '#'.repeat(run.length))
        .slice(0, REMOTE_TEXT_MAX);

/**
 * Manda um alerta pro log remoto. Nunca lança: observabilidade não pode
 * derrubar o que está observando.
 *
 * ⚠️ `bundleData` TEM que ser um objeto JSON válido: o nativo faz
 * `new JSONObject(bundleData)` (LoggingModule.java) e string vazia estoura
 * `JSONException: End of input at character 0` — que o próprio catch de lá
 * engole. Resultado medido na bancada de 01/09: TODO alerta remoto de TEF
 * era descartado em silêncio, inclusive o da sonda F6, que é justamente o
 * caso com dinheiro em risco. O sintoma só aparecia no logcat — ou seja,
 * exigia cabo pra ver que a observabilidade não estava observando. Por isso
 * o `bundle` aqui é um objeto e a serialização é nossa, não do chamador.
 *
 * ⚠️ E o LoggingModule só despacha COM Bearer (`if (sAuthToken == null)
 * return`). O token é provisionado no HELLO e no PAY, e persiste em
 * SharedPreferences — mas um totem que nunca completou nenhum dos dois
 * continua mudo. Ausência de alerta remoto não é prova de ausência de
 * evento.
 */
export const sendRemoteAlert = (
    logType: string,
    message: string,
    bundle: Record<string, unknown> = {}
): void => {
    try {
        const logging = NativeModules.LoggingModule as
            LoggingModuleShape | undefined;
        logging?.sendLog?.(logType, JSON.stringify(bundle), message, {});
    } catch {
        // best-effort: alerta remoto nunca derruba o caller.
    }
};
