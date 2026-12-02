import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    CAMPOS_DO_CLIENTE,
    camposDoClientePreenchidos,
    checkPassword,
    DEFAULT_CONFIG,
    djb2,
    getDefaultConfig,
    loadConfig,
    LOCAL_URL,
    PASSWORD_HASH,
    resolveWebappUrl,
} from '../AppConfig';

describe('resolveWebappUrl', () => {
    const BUILD_URL = 'https://main.dhs1151rg8mt8.amplifyapp.com';

    it('prod usa a URL do BuildConfig', () => {
        expect(resolveWebappUrl(DEFAULT_CONFIG, BUILD_URL)).toBe(BUILD_URL);
    });

    it('local usa o Vite do repo tablet (5173)', () => {
        expect(
            resolveWebappUrl(
                { ...DEFAULT_CONFIG, urlPreset: 'local' },
                BUILD_URL
            )
        ).toBe(LOCAL_URL);
        expect(LOCAL_URL).toBe('http://localhost:5173');
    });

    it('local ignora o customUrl preenchido', () => {
        expect(
            resolveWebappUrl(
                {
                    ...DEFAULT_CONFIG,
                    urlPreset: 'local',
                    customUrl: 'https://outra.coisa',
                },
                BUILD_URL
            )
        ).toBe(LOCAL_URL);
    });

    it('custom usa a URL custom', () => {
        expect(
            resolveWebappUrl(
                {
                    ...DEFAULT_CONFIG,
                    urlPreset: 'custom',
                    customUrl: ' http://10.0.2.2:5173 ',
                },
                BUILD_URL
            )
        ).toBe('http://10.0.2.2:5173');
    });

    it('custom vazio cai no BuildConfig', () => {
        expect(
            resolveWebappUrl(
                { ...DEFAULT_CONFIG, urlPreset: 'custom', customUrl: '  ' },
                BUILD_URL
            )
        ).toBe(BUILD_URL);
    });
});

describe('loadConfig', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
    });

    it('sem config salva devolve os defaults', async () => {
        expect(await loadConfig()).toEqual(getDefaultConfig());
    });

    it('config salva na tela oculta vence os defaults', async () => {
        await AsyncStorage.setItem(
            '@tablet:config',
            JSON.stringify({ backendUrl: 'http://localhost:3333' })
        );
        expect(await loadConfig()).toEqual({
            ...getDefaultConfig(),
            backendUrl: 'http://localhost:3333',
        });
    });
});

describe('senha da tela oculta', () => {
    // A senha REAL não vive no repo: a validação é testada via hash INJETADO
    // com uma dummy própria do teste; o hash oficial só aparece como número
    // (que já está no código de produção mesmo).
    const DUMMY = 'senha-dummy-de-teste';

    it('aceita a senha cujo djb2 bate com o hash injetado', () => {
        expect(checkPassword(DUMMY, djb2(DUMMY))).toBe(true);
    });

    it.each(['', 'tablet123', 'TABLET', 'senha'])('rejeita %s', (attempt) => {
        expect(checkPassword(attempt, djb2(DUMMY))).toBe(false);
        expect(checkPassword(attempt)).toBe(false);
    });

    it('djb2 é estável (vetor fixo)', () => {
        expect(djb2('takeat')).toBe(1742789643);
    });

    it('o hash oficial embarcado não muda por acidente', () => {
        expect(PASSWORD_HASH).toBe(3988450139);
    });

    it('é diferente da senha do totem', () => {
        expect(PASSWORD_HASH).not.toBe(3841071161);
    });
});

describe('camposDoClientePreenchidos (restaurar padrões)', () => {
    it('aparelho zerado → nada a perder', () => {
        expect(camposDoClientePreenchidos(DEFAULT_CONFIG)).toEqual([]);
    });

    it('lista só o que está preenchido, com rótulo legível', () => {
        expect(
            camposDoClientePreenchidos({
                ...DEFAULT_CONFIG,
                backendUrl: 'http://localhost:3333',
            })
        ).toEqual(['Backend do update']);
    });

    it('whitespace não conta como preenchido', () => {
        expect(
            camposDoClientePreenchidos({ ...DEFAULT_CONFIG, customUrl: '   ' })
        ).toEqual([]);
    });

    it('todo campo da lista fica VAZIO no padrão — a lista não pode divergir', () => {
        const restaurado = getDefaultConfig();
        for (const { campo, rotulo } of CAMPOS_DO_CLIENTE) {
            expect({
                [rotulo]: String(restaurado[campo] ?? '').trim(),
            }).toEqual({ [rotulo]: '' });
        }
    });
});
