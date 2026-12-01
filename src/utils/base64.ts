// ABOUTME: Base64 puro TS — Hermes do RN 0.71 não tem atob/btoa; o
// fileLogger converte bytes<->base64 fora de qualquer módulo nativo.

const ALPHABET =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Código de char de cada sexteto (encode). */
const CHAR_CODES = new Uint8Array(64);
/** Char code → valor do sexteto; -1 = fora do alfabeto (ignorado). */
const REVERSE_CODES = new Int8Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i++) {
    CHAR_CODES[i] = ALPHABET.charCodeAt(i);
    REVERSE_CODES[ALPHABET.charCodeAt(i)] = i;
}
const PAD_CODE = '='.charCodeAt(0);

/** Limite seguro de argumentos p/ String.fromCharCode.apply. */
const FROM_CHAR_CODE_CHUNK = 8192;

export const bytesToBase64 = (bytes: Uint8Array): string => {
    const n = bytes.length;
    const outLen = Math.ceil(n / 3) * 4;
    const codes = new Uint8Array(outLen);
    let o = 0;
    let i = 0;
    const full = n - (n % 3);
    for (; i < full; i += 3) {
        const b0 = bytes[i];
        const b1 = bytes[i + 1];
        const b2 = bytes[i + 2];
        codes[o++] = CHAR_CODES[b0 >> 2];
        codes[o++] = CHAR_CODES[((b0 & 0x03) << 4) | (b1 >> 4)];
        codes[o++] = CHAR_CODES[((b1 & 0x0f) << 2) | (b2 >> 6)];
        codes[o++] = CHAR_CODES[b2 & 0x3f];
    }
    if (i < n) {
        const b0 = bytes[i];
        const b1 = i + 1 < n ? bytes[i + 1] : 0;
        codes[o++] = CHAR_CODES[b0 >> 2];
        codes[o++] = CHAR_CODES[((b0 & 0x03) << 4) | (b1 >> 4)];
        codes[o++] = i + 1 < n ? CHAR_CODES[(b1 & 0x0f) << 2] : PAD_CODE;
        codes[o++] = PAD_CODE;
    }
    let out = '';
    for (let p = 0; p < outLen; p += FROM_CHAR_CODE_CHUNK) {
        const end = Math.min(p + FROM_CHAR_CODE_CHUNK, outLen);
        out += String.fromCharCode.apply(
            null,
            codes.subarray(p, end) as unknown as number[]
        );
    }
    return out;
};

export const base64ToBytes = (base64: string): Uint8Array => {
    const len = base64.length;
    const out = new Uint8Array(((len * 3) >> 2) + 3);
    let o = 0;
    let acc = 0;
    let bits = 0;
    for (let i = 0; i < len; i++) {
        const c = base64.charCodeAt(i);
        const v = c < 128 ? REVERSE_CODES[c] : -1;
        if (v < 0) {
            continue; // '=', quebra de linha, etc. — mesmo efeito da limpeza
        }
        acc = (acc << 6) | v;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[o++] = (acc >> bits) & 0xff;
        }
    }
    return out.subarray(0, o);
};
