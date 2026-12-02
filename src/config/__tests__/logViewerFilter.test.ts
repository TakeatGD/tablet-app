// ABOUTME: Lógica pura dos "Logs completos" — filtro nível/área/texto, áreas
// presentes, tamanho legível e a busca paginada que insiste com filtro ativo.
import type { LogPage, ParsedLine } from '../../utils/fileLogger';
import {
    collectTags,
    EMPTY_LOG_FILTER,
    fetchOlderLines,
    formatLogSize,
    isFilterActive,
    matchesLogFilter,
} from '../logViewerFilter';

const line = (
    level: ParsedLine['level'],
    tag: string | null,
    message: string
): ParsedLine => ({
    ts: level ? '2026-10-07T12:00:00.000Z' : null,
    level,
    tag,
    message,
    raw: level
        ? `2026-10-07T12:00:00.000Z [${level}] ${tag}: ${message}`
        : message,
});

describe('matchesLogFilter', () => {
    const info = line('INFO', 'tef', 'fiserv: start funcao=3');
    const warn = line('WARN', 'tef', 'fiserv: desfecho rc=-5');
    const error = line('ERROR', 'print', 'dead-letter job-1');
    const solta = line(null, null, 'continuação');

    it('sem filtro casa tudo', () => {
        for (const l of [info, warn, error, solta]) {
            expect(matchesLogFilter(l, EMPTY_LOG_FILTER)).toBe(true);
        }
    });

    it('nível: WARN+ERROR e ERROR', () => {
        const warnUp = { ...EMPTY_LOG_FILTER, level: 'warn' as const };
        const errOnly = { ...EMPTY_LOG_FILTER, level: 'error' as const };
        expect(
            [info, warn, error, solta].map((l) => matchesLogFilter(l, warnUp))
        ).toEqual([false, true, true, false]);
        expect(
            [info, warn, error].map((l) => matchesLogFilter(l, errOnly))
        ).toEqual([false, false, true]);
    });

    it('área e texto (case-insensitive, combina com nível)', () => {
        const f = { level: 'all' as const, tag: 'tef', text: '  RC=-5 ' };
        expect(matchesLogFilter(warn, f)).toBe(true);
        expect(matchesLogFilter(info, f)).toBe(false);
        expect(matchesLogFilter(error, { ...f, text: '' })).toBe(false);
    });

    it('isFilterActive ignora texto só com espaços', () => {
        expect(isFilterActive(EMPTY_LOG_FILTER)).toBe(false);
        expect(isFilterActive({ ...EMPTY_LOG_FILTER, text: '   ' })).toBe(
            false
        );
        expect(isFilterActive({ ...EMPTY_LOG_FILTER, tag: 'tef' })).toBe(true);
    });
});

it('collectTags: únicas, ordenadas, sem as linhas fora do formato', () => {
    expect(
        collectTags([
            line('INFO', 'tef', 'a'),
            line('INFO', 'print', 'b'),
            line(null, null, 'c'),
            line('WARN', 'tef', 'd'),
        ])
    ).toEqual(['print', 'tef']);
});

it('formatLogSize', () => {
    expect(formatLogSize(512)).toBe('512 B');
    expect(formatLogSize(200 * 1024)).toBe('200 KB');
    expect(formatLogSize(Math.round(2.5 * 1024 * 1024))).toBe('2,5 MB');
});

describe('fetchOlderLines', () => {
    /** 5 páginas de 100 linhas; 1 ERROR a cada 50 linhas. */
    const pages = (): ((end: number | undefined) => Promise<LogPage>) => {
        const total = 500;
        return jest.fn((end: number | undefined) => {
            const to = end ?? total;
            const from = Math.max(0, to - 100);
            const lines: ParsedLine[] = [];
            for (let i = to - 1; i >= from; i--) {
                lines.push(
                    line(i % 50 === 0 ? 'ERROR' : 'INFO', 'tef', `n${i}`)
                );
            }
            return Promise.resolve({ lines, start: from });
        });
    };

    it('sem filtro lê uma página só', async () => {
        const read = pages();
        const page = await fetchOlderLines(read, undefined, EMPTY_LOG_FILTER);
        expect(read).toHaveBeenCalledTimes(1);
        expect(page.lines).toHaveLength(100);
        expect(page.start).toBe(400);
    });

    it('com filtro continua até o alvo de linhas que casam', async () => {
        const read = pages();
        const filter = { ...EMPTY_LOG_FILTER, level: 'error' as const };
        const page = await fetchOlderLines(read, undefined, filter, 4);
        // 2 ERROR por página → 2 páginas.
        expect(read).toHaveBeenCalledTimes(2);
        expect(read).toHaveBeenNthCalledWith(2, 400);
        expect(page.start).toBe(300);
        expect(page.lines.filter((l) => l.level === 'ERROR')).toHaveLength(4);
    });

    it('com filtro para no início do arquivo mesmo sem atingir o alvo', async () => {
        const read = pages();
        const filter = { ...EMPTY_LOG_FILTER, text: 'nada-casa' };
        const page = await fetchOlderLines(read, 200, filter);
        expect(read).toHaveBeenCalledTimes(2);
        expect(page.start).toBe(0);
        expect(page.lines).toHaveLength(200);
    });

    it('página que não avança encerra a busca', async () => {
        const read = jest.fn(() => Promise.resolve({ lines: [], start: 50 }));
        const filter = { ...EMPTY_LOG_FILTER, tag: 'x' };
        await expect(fetchOlderLines(read, 50, filter)).resolves.toEqual({
            lines: [],
            start: 50,
        });
        expect(read).toHaveBeenCalledTimes(1);
    });
});
