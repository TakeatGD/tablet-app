// ABOUTME: Testes do log local rotativo (utils/fileLogger) — escreve em
// /docs/logs/app-YYYYMMDD.txt, faz rotação (máx 5 arquivos), nunca lança
// (catch loga no console), readLatestLog devolve as últimas linhas, teto
// diário por nível e a leitura paginada de trás pra frente (Logs completos).
import { makeFakeRnfs } from '../../test-utils/fakeRnfs';

// Holder reatribuído a cada teste; o factory delega pro harness corrente.
let mockRnfs = makeFakeRnfs();

jest.mock('react-native-fs', () => ({
    DocumentDirectoryPath: '/docs',
    mkdir: (...a: unknown[]) => mockRnfs.rnfs.mkdir(...a),
    appendFile: (...a: unknown[]) => mockRnfs.rnfs.appendFile(...a),
    readDir: (...a: unknown[]) => mockRnfs.rnfs.readDir(...a),
    readFile: (...a: unknown[]) => mockRnfs.rnfs.readFile(...a),
    unlink: (...a: unknown[]) => mockRnfs.rnfs.unlink(...a),
    stat: (...a: unknown[]) => mockRnfs.rnfs.stat(...a),
    read: (...a: unknown[]) => mockRnfs.rnfs.read(...a),
}));

const LOG_DIR = '/docs/logs';

type FileLogger = typeof import('../fileLogger');
let fileLogger: FileLogger;
let consoleLogSpy: jest.SpyInstance;

// Drena o writeChain interno (mkdir→stat→rotate→append).
const flush = async (): Promise<void> => {
    for (let i = 0; i < 40; i++) {
        await Promise.resolve();
    }
};

const stampToday = (): string => {
    const d = new Date();
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(
        2,
        '0'
    )}${String(d.getDate()).padStart(2, '0')}`;
};

beforeEach(() => {
    mockRnfs = makeFakeRnfs();
    jest.resetModules();
    fileLogger = require('../fileLogger');
    consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();
});

afterEach(() => {
    consoleLogSpy.mockRestore();
});

describe('log()', () => {
    it('cria o dir e anexa a linha no arquivo do dia', async () => {
        fileLogger.logInfo('boot', 'subiu');
        await flush();

        const stamp = stampToday();
        const path = `${LOG_DIR}/app-${stamp}.txt`;
        expect(mockRnfs.rnfs.mkdir).toHaveBeenCalledWith(LOG_DIR);
        const content = mockRnfs.files.get(path);
        expect(content).toContain('[INFO] boot: subiu');
        expect(content?.endsWith('\n')).toBe(true);
    });

    it('formata o nível (WARN/ERROR) na linha', async () => {
        fileLogger.logWarn('rede', 'lenta');
        fileLogger.logError('tef', 'caiu');
        await flush();

        const path = `${LOG_DIR}/app-${stampToday()}.txt`;
        const content = mockRnfs.files.get(path) ?? '';
        expect(content).toContain('[WARN] rede: lenta');
        expect(content).toContain('[ERROR] tef: caiu');
    });

    it('só roda o rotate uma vez para o mesmo dia (append direto no 2º)', async () => {
        fileLogger.logInfo('a', '1');
        await flush();
        fileLogger.logInfo('a', '2');
        await flush();

        // mkdir/readDir (parte do rotate) só na primeira escrita do dia.
        expect(mockRnfs.rnfs.readDir).toHaveBeenCalledTimes(1);
        expect(mockRnfs.rnfs.appendFile).toHaveBeenCalledTimes(2);
    });

    it('nunca lança: falha no appendFile cai no catch (console.log)', async () => {
        mockRnfs.failNext('appendFile', new Error('disco cheio'));
        expect(() => fileLogger.logInfo('x', 'y')).not.toThrow();
        await flush();
        expect(consoleLogSpy).toHaveBeenCalledWith(
            'fileLogger falhou:',
            'disco cheio'
        );
    });

    it('rejeição sem .message → loga o erro cru (fallback ?? err)', async () => {
        const raw = { code: 'X' } as unknown as Error;
        mockRnfs.failNext('appendFile', raw);
        fileLogger.logInfo('x', 'y');
        await flush();
        expect(consoleLogSpy).toHaveBeenCalledWith('fileLogger falhou:', raw);
    });
});

describe('rotate() — mantém no máximo 5 arquivos', () => {
    it('apaga os mais antigos, preservando o do dia + 4 recentes', async () => {
        const stamp = stampToday();
        // 6 arquivos antigos (datas < hoje) + o do dia já existente.
        mockRnfs = makeFakeRnfs({
            [`${LOG_DIR}/app-20250101.txt`]: 'a',
            [`${LOG_DIR}/app-20250102.txt`]: 'b',
            [`${LOG_DIR}/app-20250103.txt`]: 'c',
            [`${LOG_DIR}/app-20250104.txt`]: 'd',
            [`${LOG_DIR}/app-20250105.txt`]: 'e',
            [`${LOG_DIR}/app-20250106.txt`]: 'f',
            [`${LOG_DIR}/nao-log.txt`]: 'z',
        });
        jest.resetModules();
        fileLogger = require('../fileLogger');

        fileLogger.logInfo('boot', 'rotaciona');
        await flush();

        const remaining = [...mockRnfs.files.keys()]
            .filter((p) => /app-\d{8}\.txt$/.test(p))
            .sort();
        // 4 mais recentes dos antigos + o do dia = 5.
        expect(remaining).toEqual([
            `${LOG_DIR}/app-20250103.txt`,
            `${LOG_DIR}/app-20250104.txt`,
            `${LOG_DIR}/app-20250105.txt`,
            `${LOG_DIR}/app-20250106.txt`,
            `${LOG_DIR}/app-${stamp}.txt`,
        ]);
        // Arquivo que não bate o padrão não é tocado.
        expect(mockRnfs.files.has(`${LOG_DIR}/nao-log.txt`)).toBe(true);
    });
});

describe('readLatestLog()', () => {
    it('sem nenhum log → "(sem logs)"', async () => {
        await expect(fileLogger.readLatestLog()).resolves.toBe('(sem logs)');
    });

    it('devolve o arquivo mais recente com as últimas N linhas', async () => {
        mockRnfs.files.set(`${LOG_DIR}/app-20250101.txt`, 'velho\n');
        const lines = Array.from({ length: 10 }, (_, i) => `linha${i}`).join(
            '\n'
        );
        mockRnfs.files.set(`${LOG_DIR}/app-20250601.txt`, lines);

        const out = await fileLogger.readLatestLog(3);
        expect(out).toContain('app-20250601.txt (últimas 3 linhas)');
        expect(out).toContain('linha7');
        expect(out).toContain('linha9');
        expect(out).not.toContain('linha6');
        expect(out).not.toContain('velho');
    });

    it('propaga erro de IO do readDir (o caller formata)', async () => {
        mockRnfs.failNext('readDir', new Error('sem dir'));
        await expect(fileLogger.readLatestLog()).rejects.toThrow('sem dir');
    });
});

describe('readLatestLog() — só app-*.txt', () => {
    it('ignora arquivo fora do padrão mesmo que ordene depois', async () => {
        mockRnfs.files.set(`${LOG_DIR}/app-20250601.txt`, 'do-dia\n');
        mockRnfs.files.set(`${LOG_DIR}/zz-dump.txt`, 'intruso\n');
        mockRnfs.files.set(`${LOG_DIR}/app-20250601.txt.bak`, 'bak\n');

        const out = await fileLogger.readLatestLog();
        expect(out).toContain('app-20250601.txt (últimas');
        expect(out).toContain('do-dia');
        expect(out).not.toContain('intruso');
        expect(out).not.toContain('bak');
    });
});

describe('listLogFiles()', () => {
    it('lista app-*.txt do mais novo pro mais antigo com data e tamanho em bytes', async () => {
        mockRnfs.files.set(`${LOG_DIR}/app-20250101.txt`, 'abc\n');
        mockRnfs.files.set(`${LOG_DIR}/app-20250602.txt`, 'ção\n');
        mockRnfs.files.set(`${LOG_DIR}/outro.txt`, 'x');

        await expect(fileLogger.listLogFiles()).resolves.toEqual([
            { name: 'app-20250602.txt', date: '2025-06-02', size: 6 },
            { name: 'app-20250101.txt', date: '2025-01-01', size: 4 },
        ]);
    });
});

describe('parseLogLine()', () => {
    it('separa ts, nível, tag e mensagem (mensagem pode ter ":")', () => {
        const raw =
            '2026-10-07T12:00:00.000Z [WARN] tef: fiserv: desfecho rc=-5 → x';
        expect(fileLogger.parseLogLine(raw)).toEqual({
            ts: '2026-10-07T12:00:00.000Z',
            level: 'WARN',
            tag: 'tef',
            message: 'fiserv: desfecho rc=-5 → x',
            raw,
        });
    });

    it('linha fora do formato vira level null com o raw', () => {
        expect(fileLogger.parseLogLine('  continuação solta')).toEqual({
            ts: null,
            level: null,
            tag: null,
            message: '  continuação solta',
            raw: '  continuação solta',
        });
        expect(
            fileLogger.parseLogLine('2026-10-07T12:00:00.000Z [DEBUG] x: y')
                .level
        ).toBeNull();
    });
});

describe('readLogPage() — de trás pra frente', () => {
    const NAME = 'app-20250601.txt';
    const PATH = `${LOG_DIR}/${NAME}`;

    const makeLines = (n: number, extra = (_i: number) => '') =>
        Array.from(
            { length: n },
            (_, i) =>
                `2025-06-01T10:00:${String(i % 60).padStart(2, '0')}.000Z ` +
                `[${i % 7 === 0 ? 'ERROR' : 'INFO'}] t${i % 3}: linha ${i}${extra(
                    i
                )}`
        );

    /** Percorre o arquivo inteiro página a página; devolve as linhas (mais
     *  novas primeiro) e os offsets de início de cada página. */
    const readAll = async (pageBytes: number) => {
        const raws: string[] = [];
        const starts: number[] = [];
        let end: number | undefined;
        for (let guard = 0; guard < 10000; guard++) {
            const page = await fileLogger.readLogPage(NAME, { end, pageBytes });
            raws.push(...page.lines.map((l) => l.raw));
            starts.push(page.start);
            if (page.start === 0) {
                break;
            }
            end = page.start;
        }
        return { raws, starts };
    };

    it('páginas cobrem o arquivo sem perder nem repetir linha, alinhadas em \\n', async () => {
        const lines = makeLines(40);
        const content = `${lines.join('\n')}\n`;
        mockRnfs.files.set(PATH, content);

        const { raws, starts } = await readAll(200);
        expect(raws).toEqual([...lines].reverse());
        expect(starts.length).toBeGreaterThan(3);
        const bytes = Buffer.from(content, 'utf8');
        for (const start of starts) {
            expect(start === 0 || bytes[start - 1] === 0x0a).toBe(true);
        }
    });

    it('primeira página traz as linhas mais recentes, parseadas', async () => {
        mockRnfs.files.set(PATH, `${makeLines(40).join('\n')}\n`);
        const page = await fileLogger.readLogPage(NAME, { pageBytes: 200 });
        expect(page.lines[0].message).toBe('linha 39');
        expect(page.lines[0].tag).toBe('t0');
        expect(page.lines[0].level).toBe('INFO');
        expect(page.start).toBeGreaterThan(0);
    });

    it('UTF-8 multibyte na borda da página nunca sai cortado (qualquer tamanho de página)', async () => {
        const lines = makeLines(12, (i) => ` ção€😀${'é'.repeat(i % 4)}`);
        mockRnfs.files.set(PATH, `${lines.join('\n')}\n`);
        const expected = [...lines].reverse();

        // Inclui páginas menores que uma linha (estende até o \n anterior).
        for (let pageBytes = 1; pageBytes <= 140; pageBytes++) {
            const { raws } = await readAll(pageBytes);
            expect(raws).toEqual(expected);
            expect(raws.join('')).not.toContain('\ufffd');
        }
    });

    it('leitura curta do RNFS.read: insiste até completar a página', async () => {
        const lines = makeLines(30, () => ' ação');
        mockRnfs.files.set(PATH, `${lines.join('\n')}\n`);
        mockRnfs.setMaxReadBytes(7);

        const { raws } = await readAll(256);
        expect(raws).toEqual([...lines].reverse());
        // Cada página de 256 B precisou de várias chamadas de 7 B.
        expect(mockRnfs.rnfs.read.mock.calls.length).toBeGreaterThan(30);
        for (const [, length, position] of mockRnfs.rnfs.read.mock.calls) {
            expect(length).toBeGreaterThan(0);
            expect(position).toBeGreaterThanOrEqual(0);
        }
    });

    it('última linha sem \\n final também aparece', async () => {
        mockRnfs.files.set(PATH, 'a\nb\nc');
        const page = await fileLogger.readLogPage(NAME);
        expect(page.lines.map((l) => l.raw)).toEqual(['c', 'b', 'a']);
        expect(page.start).toBe(0);
    });

    it('arquivo vazio → sem linhas, start 0', async () => {
        mockRnfs.files.set(PATH, '');
        await expect(fileLogger.readLogPage(NAME)).resolves.toEqual({
            lines: [],
            start: 0,
        });
    });

    it('nome fora do padrão app-*.txt é recusado', async () => {
        await expect(fileLogger.readLogPage('../config.json')).rejects.toThrow(
            'arquivo de log inválido'
        );
    });
});

describe('limite diário de tamanho', () => {
    const todayPath = () => `${LOG_DIR}/app-${stampToday()}.txt`;
    const seedBytes = (n: number) => `${'x'.repeat(n - 1)}\n`;

    it('acima de 2 MB descarta INFO, mantém WARN/ERROR e marca UMA vez', async () => {
        const path = todayPath();
        mockRnfs.files.set(path, seedBytes(fileLogger.DAILY_INFO_LIMIT_BYTES));

        fileLogger.logInfo('tef', 'info descartada 1');
        fileLogger.logWarn('tef', 'warn mantido');
        fileLogger.logInfo('print', 'info descartada 2');
        fileLogger.logError('print', 'error mantido');
        await flush();

        const tail = (mockRnfs.files.get(path) ?? '').slice(
            fileLogger.DAILY_INFO_LIMIT_BYTES
        );
        expect(tail).not.toContain('info descartada');
        expect(tail).toContain('[WARN] tef: warn mantido');
        expect(tail).toContain('[ERROR] print: error mantido');
        expect(tail.match(/\[WARN\] fileLogger: limite diário/g)).toHaveLength(
            1
        );
    });

    it('acima de 3 MB descarta tudo (marcador ainda uma vez só)', async () => {
        const path = todayPath();
        mockRnfs.files.set(path, seedBytes(fileLogger.DAILY_HARD_LIMIT_BYTES));

        fileLogger.logError('tef', 'error descartado');
        fileLogger.logWarn('tef', 'warn descartado');
        await flush();

        const tail = (mockRnfs.files.get(path) ?? '').slice(
            fileLogger.DAILY_HARD_LIMIT_BYTES
        );
        expect(tail).not.toContain('error descartado');
        expect(tail).not.toContain('warn descartado');
        expect(tail.match(/fileLogger: limite diário/g)).toHaveLength(1);
    });

    it('cruza o limite pelo tamanho acumulado, sem stat por linha', async () => {
        const path = todayPath();
        const line = 'y'.repeat(100);
        // 50 B abaixo do teto: a 1ª INFO (~140 B) entra e o cruza; as
        // seguintes já encontram o acumulado acima dele.
        mockRnfs.files.set(
            path,
            seedBytes(fileLogger.DAILY_INFO_LIMIT_BYTES - 50)
        );

        fileLogger.logInfo('a', `primeira ${line}`);
        fileLogger.logInfo('a', `segunda ${line}`);
        fileLogger.logInfo('a', `terceira ${line}`);
        await flush();

        const content = mockRnfs.files.get(path) ?? '';
        expect(content).toContain('primeira');
        expect(content).not.toContain('segunda');
        expect(content).not.toContain('terceira');
        expect(content.match(/fileLogger: limite diário/g)).toHaveLength(1);
        expect(mockRnfs.rnfs.stat).toHaveBeenCalledTimes(1);
    });
});
