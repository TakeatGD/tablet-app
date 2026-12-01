// ABOUTME: Lógica pura da subtela "Logs completos": filtro por nível/área/
// texto, áreas presentes, tamanho legível e a busca paginada para trás que
// insiste até juntar linhas suficientes quando há filtro ativo.
import type { LogPage, ParsedLine } from '../utils/fileLogger';

export type LevelFilter = 'all' | 'warn' | 'error';

export interface LogFilter {
    level: LevelFilter;
    /** null = todas as áreas. */
    tag: string | null;
    text: string;
}

export const EMPTY_LOG_FILTER: LogFilter = {
    level: 'all',
    tag: null,
    text: '',
};

/** Com filtro ativo, "Carregar mais antigas" junta pelo menos isto. */
export const FILTERED_TARGET = 200;

export const isFilterActive = (filter: LogFilter): boolean =>
    filter.level !== 'all' || filter.tag !== null || filter.text.trim() !== '';

export const matchesLogFilter = (
    line: ParsedLine,
    filter: LogFilter
): boolean => {
    if (filter.level === 'error' && line.level !== 'ERROR') {
        return false;
    }
    if (
        filter.level === 'warn' &&
        line.level !== 'WARN' &&
        line.level !== 'ERROR'
    ) {
        return false;
    }
    if (filter.tag !== null && line.tag !== filter.tag) {
        return false;
    }
    const query = filter.text.trim().toLowerCase();
    return query === '' || line.raw.toLowerCase().includes(query);
};

export const collectTags = (lines: readonly ParsedLine[]): string[] => {
    const tags = new Set<string>();
    for (const line of lines) {
        if (line.tag) {
            tags.add(line.tag);
        }
    }
    return [...tags].sort();
};

export const formatLogSize = (bytes: number): string => {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${Math.round(bytes / 1024)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
};

/**
 * Lê páginas para trás a partir de `end` (undefined = fim do arquivo). Sem
 * filtro basta uma página; com filtro continua até `target` linhas casarem
 * ou o arquivo começar — senão um ERROR raro deixaria a tela vazia e o
 * operador apertando "Carregar mais antigas" às cegas.
 */
export const fetchOlderLines = async (
    readPage: (end: number | undefined) => Promise<LogPage>,
    end: number | undefined,
    filter: LogFilter,
    target = FILTERED_TARGET
): Promise<LogPage> => {
    const lines: ParsedLine[] = [];
    let matches = 0;
    let cursor = end;
    for (;;) {
        const page = await readPage(cursor);
        lines.push(...page.lines);
        for (const line of page.lines) {
            if (matchesLogFilter(line, filter)) {
                matches++;
            }
        }
        const stalled = cursor !== undefined && page.start >= cursor;
        if (
            !isFilterActive(filter) ||
            matches >= target ||
            page.start <= 0 ||
            stalled
        ) {
            return { lines, start: page.start };
        }
        cursor = page.start;
    }
};
