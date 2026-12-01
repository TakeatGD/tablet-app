// ABOUTME: UTF-8 puro TS — o Hermes do RN 0.71 não garante TextEncoder/
// TextDecoder. Usado pelo fileLogger (tamanho em bytes da linha e leitura
// paginada do log a partir de bytes crus do RNFS.read).

/** Limite seguro de argumentos p/ String.fromCharCode.apply. */
const FROM_CHAR_CODE_CHUNK = 8192;
const REPLACEMENT = 0xfffd;

export const utf8ByteLength = (text: string): number => {
    let bytes = 0;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c < 0x80) {
            bytes += 1;
        } else if (c < 0x800) {
            bytes += 2;
        } else if (
            c >= 0xd800 &&
            c <= 0xdbff &&
            i + 1 < text.length &&
            (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00
        ) {
            bytes += 4;
            i++;
        } else {
            bytes += 3;
        }
    }
    return bytes;
};

/** Sequência inválida ou truncada vira U+FFFD (nunca lança). */
export const decodeUtf8 = (bytes: Uint8Array): string => {
    const units: number[] = [];
    const n = bytes.length;
    let i = 0;
    while (i < n) {
        const b0 = bytes[i];
        if (b0 < 0x80) {
            units.push(b0);
            i += 1;
            continue;
        }
        let need: number;
        let cp: number;
        let min: number;
        if (b0 >= 0xc2 && b0 <= 0xdf) {
            need = 1;
            cp = b0 & 0x1f;
            min = 0x80;
        } else if (b0 >= 0xe0 && b0 <= 0xef) {
            need = 2;
            cp = b0 & 0x0f;
            min = 0x800;
        } else if (b0 >= 0xf0 && b0 <= 0xf4) {
            need = 3;
            cp = b0 & 0x07;
            min = 0x10000;
        } else {
            units.push(REPLACEMENT);
            i += 1;
            continue;
        }
        let j = 1;
        for (; j <= need; j++) {
            const b = i + j < n ? bytes[i + j] : -1;
            if (b < 0 || (b & 0xc0) !== 0x80) {
                break;
            }
            cp = (cp << 6) | (b & 0x3f);
        }
        if (
            j <= need ||
            cp < min ||
            cp > 0x10ffff ||
            (cp >= 0xd800 && cp <= 0xdfff)
        ) {
            units.push(REPLACEMENT);
            i += j;
            continue;
        }
        if (cp >= 0x10000) {
            const v = cp - 0x10000;
            units.push(0xd800 | (v >> 10), 0xdc00 | (v & 0x3ff));
        } else {
            units.push(cp);
        }
        i += need + 1;
    }
    let out = '';
    for (let p = 0; p < units.length; p += FROM_CHAR_CODE_CHUNK) {
        out += String.fromCharCode.apply(
            null,
            units.slice(p, p + FROM_CHAR_CODE_CHUNK)
        );
    }
    return out;
};
