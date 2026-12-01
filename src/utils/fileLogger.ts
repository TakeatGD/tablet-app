// ABOUTME: Log local rotativo do totem — logs/app-YYYYMMDD.txt no
// DocumentDirectory, mantém no máximo MAX_FILES arquivos (1 por dia), com
// teto diário de tamanho. Leitura paginada de trás pra frente para a tela
// de "Logs completos". Escrita nunca lança: falha de log não pode derrubar
// o totem.
import RNFS from 'react-native-fs';
import { base64ToBytes } from '../printing/render/base64';
import { decodeUtf8, utf8ByteLength } from './utf8';

const LOG_DIR = `${RNFS.DocumentDirectoryPath}/logs`;
const MAX_FILES = 5;
const LOG_FILE_RE = /^app-(\d{4})(\d{2})(\d{2})\.txt$/;

/** Acima disto o arquivo do dia só aceita WARN/ERROR. */
export const DAILY_INFO_LIMIT_BYTES = 2 * 1024 * 1024;
/** Acima disto o arquivo do dia não aceita mais nada. */
export const DAILY_HARD_LIMIT_BYTES = 3 * 1024 * 1024;
export const DEFAULT_PAGE_BYTES = 64 * 1024;

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

/** Logger injetado nos módulos de TEF/impressão: sem nível = INFO. */
export type LeveledLogger = (message: string, level?: LogLevel) => void;

let currentDate = '';
let cleanupDone = false;
/** Bytes do arquivo do dia: stat uma vez por dia, depois acumulado. */
let dailyBytes = 0;
let limitNoted = false;
// Serializa as escritas para não intercalar linhas.
let writeChain: Promise<void> = Promise.resolve();

const dateStamp = (d: Date) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
        d.getDate()
    ).padStart(2, '0')}`;

const rotate = async (stamp: string) => {
    await RNFS.mkdir(LOG_DIR);
    const entries = await RNFS.readDir(LOG_DIR);
    const logs = entries
        .filter((e) => e.isFile() && LOG_FILE_RE.test(e.name))
        .sort((a, b) => a.name.localeCompare(b.name));
    // Mantém os (MAX_FILES - 1) mais recentes + o arquivo do dia.
    const excess = logs.filter((e) => e.name !== `app-${stamp}.txt`);
    while (excess.length > MAX_FILES - 1) {
        const oldest = excess.shift();
        if (oldest) {
            await RNFS.unlink(oldest.path);
        }
    }
};

const fileSize = async (path: string): Promise<number> => {
    try {
        const size = Number((await RNFS.stat(path)).size);
        return Number.isFinite(size) ? size : 0;
    } catch {
        return 0;
    }
};

const formatLine = (level: LogLevel, tag: string, message: string) =>
    `${new Date().toISOString()} [${level}] ${tag}: ${message}\n`;

export const log = (level: LogLevel, tag: string, message: string): void => {
    const stamp = dateStamp(new Date());
    const line = formatLine(level, tag, message);

    writeChain = writeChain
        .then(async () => {
            const path = `${LOG_DIR}/app-${stamp}.txt`;
            // mkdir no próprio append (idempotente): falha transiente da
            // poda não pode custar a linha corrente nem as seguintes.
            await RNFS.mkdir(LOG_DIR);
            const newDay = stamp !== currentDate;
            if (newDay) {
                currentDate = stamp;
                dailyBytes = await fileSize(path);
                limitNoted = false;
            }
            if (newDay || !cleanupDone) {
                try {
                    await rotate(stamp);
                    cleanupDone = true;
                } catch (err) {
                    // Poda falhou (IO transiente): re-tenta no próximo log
                    // em vez de esperar a virada de data.
                    cleanupDone = false;
                    console.log(
                        'fileLogger poda falhou:',
                        err instanceof Error ? err.message : err
                    );
                }
            }
            const overLimit =
                dailyBytes >= DAILY_HARD_LIMIT_BYTES ||
                (level === 'INFO' && dailyBytes >= DAILY_INFO_LIMIT_BYTES);
            if (overLimit) {
                if (!limitNoted) {
                    limitNoted = true;
                    const marker = formatLine(
                        'WARN',
                        'fileLogger',
                        `limite diário do log atingido (${Math.floor(
                            dailyBytes / 1024
                        )} KB): INFO descartado acima de ` +
                            `${DAILY_INFO_LIMIT_BYTES / 1048576} MB e ` +
                            `tudo descartado acima de ` +
                            `${DAILY_HARD_LIMIT_BYTES / 1048576} MB até a ` +
                            'virada do dia'
                    );
                    await RNFS.appendFile(path, marker, 'utf8');
                    dailyBytes += utf8ByteLength(marker);
                }
                return;
            }
            await RNFS.appendFile(path, line, 'utf8');
            dailyBytes += utf8ByteLength(line);
        })
        .catch((err) => {
            console.log('fileLogger falhou:', err?.message ?? err);
        });

    if (__DEV__) {
        console.log(`[${level}] ${tag}: ${message}`);
    }
};

/** Lê o arquivo de log mais recente (convenção app-YYYYMMDD.txt deste
 *  módulo) e devolve o texto pronto pra exibição na tela de config.
 *  Lança se o diretório não existir/der erro de IO — o caller formata. */
export const readLatestLog = async (maxLines = 100): Promise<string> => {
    const entries = await RNFS.readDir(LOG_DIR);
    const latest = entries
        .filter((e) => e.isFile() && LOG_FILE_RE.test(e.name))
        .sort((a, b) => b.name.localeCompare(a.name))[0];
    if (!latest) {
        return '(sem logs)';
    }
    const content = await RNFS.readFile(latest.path, 'utf8');
    const lines = content.split('\n');
    return `${latest.name} (últimas ${maxLines} linhas)\n\n${lines
        .slice(-maxLines)
        .join('\n')}`;
};

export interface LogFileInfo {
    name: string;
    /** YYYY-MM-DD (data local do device, a mesma do nome do arquivo). */
    date: string;
    size: number;
}

/** Arquivos app-*.txt do mais novo para o mais antigo. Lança em erro de IO. */
export const listLogFiles = async (): Promise<LogFileInfo[]> => {
    const entries = await RNFS.readDir(LOG_DIR);
    return entries
        .filter((e) => e.isFile() && LOG_FILE_RE.test(e.name))
        .sort((a, b) => b.name.localeCompare(a.name))
        .map((e) => {
            const [, y, m, d] = LOG_FILE_RE.exec(e.name) as RegExpExecArray;
            const size = Number(e.size);
            return {
                name: e.name,
                date: `${y}-${m}-${d}`,
                size: Number.isFinite(size) ? size : 0,
            };
        });
};

export interface ParsedLine {
    /** ISO UTC como gravado; null quando a linha foge do formato. */
    ts: string | null;
    level: LogLevel | null;
    tag: string | null;
    message: string;
    raw: string;
}

const LINE_RE = /^(\S+) \[(INFO|WARN|ERROR)\] ([^:]*): ([\s\S]*)$/;

export const parseLogLine = (raw: string): ParsedLine => {
    const m = LINE_RE.exec(raw);
    if (!m) {
        return { ts: null, level: null, tag: null, message: raw, raw };
    }
    return {
        ts: m[1],
        level: m[2] as LogLevel,
        tag: m[3],
        message: m[4],
        raw,
    };
};

export interface LogPage {
    /** Do mais novo para o mais antigo. */
    lines: ParsedLine[];
    /** Offset (bytes) onde a página começa; 0 = início do arquivo. É o
     *  `end` da próxima chamada. */
    start: number;
}

const NEWLINE = 0x0a;

/** Lê [start, end) inteiro: no Android um read pode devolver menos bytes
 *  que o pedido, então insiste até completar (ou o arquivo acabar). */
const readRange = async (
    path: string,
    start: number,
    end: number
): Promise<Uint8Array> => {
    const out = new Uint8Array(end - start);
    let filled = 0;
    while (filled < out.length) {
        const chunk = base64ToBytes(
            await RNFS.read(path, out.length - filled, start + filled, 'base64')
        );
        if (chunk.length === 0) {
            break;
        }
        out.set(chunk.subarray(0, out.length - filled), filled);
        filled += chunk.length;
    }
    return out.subarray(0, filled);
};

/** Início da 1ª linha completa do trecho: depois do primeiro '\n' que não
 *  seja o último byte (esse é o terminador da linha mais nova da página).
 *  0 = não há linha completa — a página tem que recuar mais. */
const firstLineStart = (bytes: Uint8Array): number =>
    bytes.subarray(0, bytes.length - 1).indexOf(NEWLINE) + 1;

const concatBytes = (a: Uint8Array, b: Uint8Array): Uint8Array => {
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
};

/**
 * Página do log lida de trás pra frente: até ~pageBytes antes de `end`
 * (exclusivo; undefined = fim do arquivo), alinhada ao início de uma linha
 * — por isso nunca corta um caractere multibyte (0x0A não ocorre dentro de
 * sequência UTF-8). Uma linha maior que a página estende a leitura até o
 * '\n' anterior. Lança em erro de IO ou nome fora do padrão app-*.txt.
 */
export const readLogPage = async (
    name: string,
    options: { end?: number; pageBytes?: number } = {}
): Promise<LogPage> => {
    if (!LOG_FILE_RE.test(name)) {
        throw new Error(`arquivo de log inválido: ${name}`);
    }
    const path = `${LOG_DIR}/${name}`;
    const pageBytes = Math.max(1, options.pageBytes ?? DEFAULT_PAGE_BYTES);
    const end = options.end ?? Number((await RNFS.stat(path)).size);
    if (!(end > 0)) {
        return { lines: [], start: 0 };
    }

    let start = Math.max(0, end - pageBytes);
    let bytes = await readRange(path, start, end);
    let cut = start === 0 ? 0 : firstLineStart(bytes);
    while (start > 0 && cut === 0) {
        const prevStart = Math.max(0, start - pageBytes);
        bytes = concatBytes(await readRange(path, prevStart, start), bytes);
        start = prevStart;
        cut = start === 0 ? 0 : firstLineStart(bytes);
    }

    const lines = decodeUtf8(bytes.subarray(cut))
        .split('\n')
        .filter((l) => l !== '');
    return {
        lines: lines.reverse().map(parseLogLine),
        start: start + cut,
    };
};

export const logInfo = (tag: string, message: string) =>
    log('INFO', tag, message);
export const logWarn = (tag: string, message: string) =>
    log('WARN', tag, message);
export const logError = (tag: string, message: string) =>
    log('ERROR', tag, message);
