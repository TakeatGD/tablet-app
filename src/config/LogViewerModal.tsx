// ABOUTME: Subtela "Logs completos" da tela oculta — escolhe o dia
// (app-YYYYMMDD.txt), lista as linhas do mais recente para o mais antigo em
// páginas lidas de trás pra frente e filtra por nível, área (tag) e texto.
// O "Ver logs" da aba Rig continua sendo o resumo rápido (100 linhas).
import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import {
    FlatList,
    Modal,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { errMessage } from '../utils/errors';
import {
    listLogFiles,
    LogFileInfo,
    ParsedLine,
    readLogPage,
} from '../utils/fileLogger';
import { forceShowKeyboard, hideKeyboard } from '../utils/keyboard';
import { ActionButton } from './ActionButton';
import {
    collectTags,
    fetchOlderLines,
    formatLogSize,
    LevelFilter,
    LogFilter,
    matchesLogFilter,
} from './logViewerFilter';

interface Props {
    visible: boolean;
    onClose: () => void;
}

interface Entry {
    key: string;
    line: ParsedLine;
}

const LEVELS: { key: LevelFilter; label: string }[] = [
    { key: 'all', label: 'Todos' },
    { key: 'warn', label: 'WARN+ERROR' },
    { key: 'error', label: 'ERROR' },
];

const Chip = ({
    label,
    active,
    onPress,
    testID,
}: {
    label: string;
    active: boolean;
    onPress: () => void;
    testID?: string;
}) => (
    <TouchableOpacity
        testID={testID}
        style={[styles.chip, active && styles.chipActive]}
        onPress={onPress}
    >
        <Text style={[styles.chipText, active && styles.chipTextActive]}>
            {label}
        </Text>
    </TouchableOpacity>
);

const LogLine = React.memo(({ line }: { line: ParsedLine }) => (
    <Text
        style={[
            styles.line,
            line.level === 'WARN' && styles.lineWarn,
            line.level === 'ERROR' && styles.lineError,
        ]}
    >
        {line.raw}
    </Text>
));

export const LogViewerModal = ({ visible, onClose }: Props) => {
    const [files, setFiles] = useState<LogFileInfo[]>([]);
    const [selected, setSelected] = useState<string | null>(null);
    const [entries, setEntries] = useState<Entry[]>([]);
    /** Offset da linha mais antiga carregada; null = nada carregado. */
    const [cursor, setCursor] = useState<number | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [level, setLevel] = useState<LevelFilter>('all');
    const [tag, setTag] = useState<string | null>(null);
    const [text, setText] = useState('');

    const filter: LogFilter = useMemo(
        () => ({ level, tag, text }),
        [level, tag, text]
    );
    // A busca paginada usa o filtro do momento do toque, sem recriar o load.
    const filterRef = useRef(filter);
    filterRef.current = filter;
    // Resposta de um dia/abertura anterior não pode sobrescrever a atual.
    const requestRef = useRef(0);
    const keyRef = useRef(0);

    const load = useCallback(
        async (name: string, end: number | undefined, append: boolean) => {
            const request = ++requestRef.current;
            setLoading(true);
            setError(null);
            try {
                const page = await fetchOlderLines(
                    (pageEnd) => readLogPage(name, { end: pageEnd }),
                    end,
                    filterRef.current
                );
                if (request !== requestRef.current) {
                    return;
                }
                const fresh = page.lines.map((line) => ({
                    key: String(keyRef.current++),
                    line,
                }));
                setEntries((prev) => (append ? [...prev, ...fresh] : fresh));
                setCursor(page.start);
            } catch (e: unknown) {
                if (request === requestRef.current) {
                    setError(`Erro lendo ${name}: ${errMessage(e)}`);
                }
            } finally {
                if (request === requestRef.current) {
                    setLoading(false);
                }
            }
        },
        []
    );

    const openDay = useCallback(
        (name: string) => {
            setSelected(name);
            setEntries([]);
            setCursor(null);
            void load(name, undefined, false);
        },
        [load]
    );

    useEffect(() => {
        if (!visible) {
            requestRef.current++;
            return;
        }
        setFiles([]);
        setSelected(null);
        setEntries([]);
        setCursor(null);
        setError(null);
        setLoading(false);
        setLevel('all');
        setTag(null);
        setText('');
        const request = ++requestRef.current;
        listLogFiles()
            .then((found) => {
                if (request !== requestRef.current) {
                    return;
                }
                setFiles(found);
                if (found.length > 0) {
                    openDay(found[0].name);
                }
            })
            .catch((e: unknown) => {
                if (request === requestRef.current) {
                    setError(`Erro listando logs: ${errMessage(e)}`);
                }
            });
    }, [visible, openDay]);

    const lines = useMemo(() => entries.map((e) => e.line), [entries]);
    const tags = useMemo(() => {
        const found = collectTags(lines);
        return tag !== null && !found.includes(tag) ? [tag, ...found] : found;
    }, [lines, tag]);
    const shown = useMemo(
        () => entries.filter((e) => matchesLogFilter(e.line, filter)),
        [entries, filter]
    );

    if (!visible) {
        return null;
    }

    const canLoadOlder =
        selected !== null && cursor !== null && cursor > 0 && !loading;
    const status =
        `${shown.length} de ${entries.length} linha(s) carregada(s)` +
        (loading
            ? ' · carregando…'
            : cursor === 0
              ? ' · início do arquivo'
              : '');

    return (
        <Modal
            visible
            transparent
            animationType="fade"
            onRequestClose={onClose}
        >
            <View style={styles.screen}>
                <Text style={styles.title}>Logs completos</Text>
                <Text style={styles.hint}>
                    Mais recente primeiro · horário em UTC · toque no dia de
                    novo para recarregar
                </Text>

                <ScrollView
                    horizontal
                    style={styles.chipScroll}
                    contentContainerStyle={styles.chipRow}
                >
                    {files.map((f) => (
                        <Chip
                            key={f.name}
                            testID={`logs-day-${f.name}`}
                            label={`${f.date} · ${formatLogSize(f.size)}`}
                            active={f.name === selected}
                            onPress={() => openDay(f.name)}
                        />
                    ))}
                </ScrollView>

                <View style={styles.chipRow}>
                    {LEVELS.map((l) => (
                        <Chip
                            key={l.key}
                            testID={`logs-level-${l.key}`}
                            label={l.label}
                            active={level === l.key}
                            onPress={() => setLevel(l.key)}
                        />
                    ))}
                </View>

                <ScrollView
                    horizontal
                    style={styles.chipScroll}
                    contentContainerStyle={styles.chipRow}
                >
                    <Chip
                        testID="logs-tag-all"
                        label="Todas as áreas"
                        active={tag === null}
                        onPress={() => setTag(null)}
                    />
                    {tags.map((t) => (
                        <Chip
                            key={t}
                            testID={`logs-tag-${t}`}
                            label={t}
                            active={tag === t}
                            onPress={() => setTag(tag === t ? null : t)}
                        />
                    ))}
                </ScrollView>

                <TextInput
                    testID="logs-search"
                    style={styles.input}
                    placeholder="Buscar texto (ex.: rc=, CRÍTICO, sessão 123)"
                    placeholderTextColor="#888"
                    autoCapitalize="none"
                    autoCorrect={false}
                    // Mesmo motivo do TefPromptModal: sem isto o IME abre em
                    // fullscreen/extract sobre a janela immersive do K2.
                    disableFullscreenUI
                    value={text}
                    onChangeText={setText}
                    onFocus={(e) => forceShowKeyboard(e.nativeEvent.target)}
                    onBlur={hideKeyboard}
                />

                <Text testID="logs-status" style={styles.hint}>
                    {status}
                </Text>
                {error !== null && <Text style={styles.error}>{error}</Text>}

                <FlatList
                    testID="logs-list"
                    style={styles.log}
                    data={shown}
                    keyExtractor={(item) => item.key}
                    renderItem={({ item }) => <LogLine line={item.line} />}
                    initialNumToRender={40}
                    maxToRenderPerBatch={40}
                    windowSize={9}
                    ListEmptyComponent={
                        <Text style={styles.line}>
                            {loading
                                ? '(carregando…)'
                                : files.length === 0 && error === null
                                  ? '(sem logs)'
                                  : '(nenhuma linha com esse filtro)'}
                        </Text>
                    }
                />

                <View style={styles.buttonGrid}>
                    {canLoadOlder && (
                        <ActionButton
                            testID="logs-load-older"
                            label="Carregar mais antigas"
                            onPress={() => void load(selected, cursor, true)}
                        />
                    )}
                    <ActionButton
                        testID="logs-close"
                        label="Fechar"
                        variant="secondary"
                        onPress={onClose}
                    />
                </View>
            </View>
        </Modal>
    );
};

const styles = StyleSheet.create({
    buttonGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginTop: 8,
    },
    chip: {
        borderColor: '#888',
        borderRadius: 16,
        borderWidth: 1,
        marginRight: 6,
        marginTop: 6,
        paddingHorizontal: 12,
        paddingVertical: 6,
    },
    chipActive: {
        backgroundColor: '#c8131b',
        borderColor: '#c8131b',
    },
    chipRow: {
        flexDirection: 'row',
        flexWrap: 'nowrap',
    },
    chipScroll: {
        flexGrow: 0,
    },
    chipText: {
        color: '#333',
        fontSize: 13,
    },
    chipTextActive: {
        color: '#fff',
        fontWeight: 'bold',
    },
    error: {
        color: '#c8131b',
        marginTop: 4,
    },
    hint: {
        color: '#555',
        fontSize: 12,
        marginTop: 4,
    },
    input: {
        backgroundColor: '#fff',
        borderColor: '#bbb',
        borderRadius: 8,
        borderWidth: 1,
        color: '#111',
        marginTop: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
    },
    line: {
        color: '#9f9',
        fontFamily: 'monospace',
        fontSize: 12,
        paddingVertical: 1,
    },
    lineError: {
        backgroundColor: '#4a0d0d',
        color: '#ff8a80',
    },
    lineWarn: {
        backgroundColor: '#3d3200',
        color: '#ffd54f',
    },
    log: {
        backgroundColor: '#111',
        borderRadius: 8,
        flex: 1,
        marginTop: 8,
        padding: 10,
    },
    screen: {
        backgroundColor: '#f6f6f6',
        flex: 1,
        padding: 24,
    },
    title: {
        color: '#111',
        fontSize: 20,
        fontWeight: 'bold',
    },
});
