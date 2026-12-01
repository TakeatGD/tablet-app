// ABOUTME: Manual mock do logger (Fase 0, F2). Com o mock em __mocks__/, cada
// suíte troca o bloco factory por um `jest.mock('../../utils/fileLogger')` de
// uma linha (manual mock de módulo do usuário NÃO é automático — a suíte ainda
// precisa do jest.mock(path) explícito; por isso é opt-in). Espelha os
// exports reais de fileLogger.ts: log/logInfo/logWarn/logError/readLatestLog/
// listLogFiles/readLogPage/parseLogLine + constantes. Sem requireActual: o
// real puxa react-native-fs, que nem toda suíte mocka.
type Level = 'INFO' | 'WARN' | 'ERROR';

export const DAILY_INFO_LIMIT_BYTES = 2 * 1024 * 1024;
export const DAILY_HARD_LIMIT_BYTES = 3 * 1024 * 1024;
export const DEFAULT_PAGE_BYTES = 64 * 1024;

export const log: jest.Mock = jest.fn(
    (_level: Level, _tag: string, _message: string): void => undefined
);
export const logInfo: jest.Mock = jest.fn(
    (_tag: string, _message: string): void => undefined
);
export const logWarn: jest.Mock = jest.fn(
    (_tag: string, _message: string): void => undefined
);
export const logError: jest.Mock = jest.fn(
    (_tag: string, _message: string): void => undefined
);
/** Extra (forward-compat): algumas suítes esperam logDebug. */
export const logDebug: jest.Mock = jest.fn(
    (_tag: string, _message: string): void => undefined
);
export const readLatestLog: jest.Mock = jest.fn(
    (_maxLines?: number): Promise<string> => Promise.resolve('(sem logs)')
);
export const listLogFiles: jest.Mock = jest.fn(() => Promise.resolve([]));
export const readLogPage: jest.Mock = jest.fn(() =>
    Promise.resolve({ lines: [], start: 0 })
);
export const parseLogLine: jest.Mock = jest.fn((raw: string) => ({
    ts: null,
    level: null,
    tag: null,
    message: raw,
    raw,
}));
