// ABOUTME: Render da subtela "Logs completos" — abre no dia mais recente,
// linhas mais novas primeiro, destaca WARN/ERROR, filtra por nível/área/texto
// e "Carregar mais antigas" pede a página anterior (end = start da atual).
jest.mock('../../utils/fileLogger');

import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '../../test-utils/renderHarness';
import {
    listLogFiles,
    readLogPage,
    type ParsedLine,
} from '../../utils/fileLogger';
import { LogViewerModal } from '../LogViewerModal';

const mockList = listLogFiles as jest.Mock;
const mockPage = readLogPage as jest.Mock;

const parsed = (
    level: 'INFO' | 'WARN' | 'ERROR',
    tag: string,
    msg: string
): ParsedLine => {
    const raw = `2026-10-07T12:00:00.000Z [${level}] ${tag}: ${msg}`;
    return { ts: '2026-10-07T12:00:00.000Z', level, tag, message: msg, raw };
};

const PAGE_RECENT = {
    lines: [
        parsed('INFO', 'print', 'job a impresso'),
        parsed('WARN', 'tef', 'fiserv: desfecho rc=-5'),
        parsed('INFO', 'tef', 'fiserv: start funcao=3'),
    ],
    start: 900,
};
const PAGE_OLDER = {
    lines: [parsed('ERROR', 'bridge', 'antiga e grave')],
    start: 0,
};

const flush = () =>
    act(async () => {
        for (let i = 0; i < 5; i++) {
            await Promise.resolve();
        }
    });

const rawsOnScreen = () =>
    screen
        .queryAllByText(/^2026-10-07T/)
        .map((node) => String(node.props.children));

beforeEach(() => {
    jest.clearAllMocks();
    mockList.mockResolvedValue([
        { name: 'app-20261007.txt', date: '2026-10-07', size: 1536 },
        { name: 'app-20261006.txt', date: '2026-10-06', size: 3 * 1024 * 1024 },
    ]);
    mockPage.mockImplementation((_name: string, opts: { end?: number }) =>
        Promise.resolve(opts.end === 900 ? PAGE_OLDER : PAGE_RECENT)
    );
});

it('invisível não renderiza nem lê disco', () => {
    render(<LogViewerModal visible={false} onClose={jest.fn()} />);
    expect(screen.queryByText('Logs completos')).toBeNull();
    expect(mockList).not.toHaveBeenCalled();
});

it('abre no dia mais recente, mais novas primeiro, com os dias e tamanhos', async () => {
    render(<LogViewerModal visible onClose={jest.fn()} />);
    await flush();

    expect(mockPage).toHaveBeenCalledWith('app-20261007.txt', {
        end: undefined,
    });
    expect(screen.getByText('2026-10-07 · 2 KB')).toBeTruthy();
    expect(screen.getByText('2026-10-06 · 3,0 MB')).toBeTruthy();
    expect(rawsOnScreen()).toEqual(PAGE_RECENT.lines.map((l) => l.raw));
});

it('WARN/ERROR destacados', async () => {
    render(<LogViewerModal visible onClose={jest.fn()} />);
    await flush();
    const warn = StyleSheet.flatten(
        screen.getByText(/desfecho rc=-5/).props.style
    );
    const info = StyleSheet.flatten(
        screen.getByText(/start funcao=3/).props.style
    );
    expect(warn.backgroundColor).toBeDefined();
    expect(info.backgroundColor).toBeUndefined();
});

it('filtros de nível, área e texto', async () => {
    render(<LogViewerModal visible onClose={jest.fn()} />);
    await flush();

    fireEvent.press(screen.getByTestId('logs-level-warn'));
    expect(rawsOnScreen()).toEqual([PAGE_RECENT.lines[1].raw]);

    fireEvent.press(screen.getByTestId('logs-level-all'));
    fireEvent.press(screen.getByTestId('logs-tag-print'));
    expect(rawsOnScreen()).toEqual([PAGE_RECENT.lines[0].raw]);

    fireEvent.press(screen.getByTestId('logs-tag-all'));
    fireEvent.changeText(screen.getByTestId('logs-search'), 'FUNCAO=3');
    expect(rawsOnScreen()).toEqual([PAGE_RECENT.lines[2].raw]);
});

it('Carregar mais antigas pede a página anterior e anexa no fim', async () => {
    render(<LogViewerModal visible onClose={jest.fn()} />);
    await flush();

    fireEvent.press(screen.getByTestId('logs-load-older'));
    await flush();

    expect(mockPage).toHaveBeenLastCalledWith('app-20261007.txt', { end: 900 });
    expect(rawsOnScreen()).toEqual([
        ...PAGE_RECENT.lines.map((l) => l.raw),
        PAGE_OLDER.lines[0].raw,
    ]);
    // Chegou no início do arquivo: não há mais o que carregar.
    expect(screen.queryByTestId('logs-load-older')).toBeNull();
    expect(screen.getByText(/início do arquivo/)).toBeTruthy();
});

it('trocar de dia lê o outro arquivo do fim', async () => {
    render(<LogViewerModal visible onClose={jest.fn()} />);
    await flush();
    fireEvent.press(screen.getByTestId('logs-day-app-20261006.txt'));
    await flush();
    expect(mockPage).toHaveBeenLastCalledWith('app-20261006.txt', {
        end: undefined,
    });
});

it('erro de IO aparece na tela (não derruba)', async () => {
    mockList.mockRejectedValueOnce(new Error('sem dir'));
    render(<LogViewerModal visible onClose={jest.fn()} />);
    await flush();
    expect(screen.getByText('Erro listando logs: sem dir')).toBeTruthy();
});

it('Fechar chama onClose', async () => {
    const onClose = jest.fn();
    render(<LogViewerModal visible onClose={onClose} />);
    await flush();
    fireEvent.press(screen.getByTestId('logs-close'));
    expect(onClose).toHaveBeenCalled();
});
