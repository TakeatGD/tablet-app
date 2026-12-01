import AsyncStorage from '@react-native-async-storage/async-storage';
import { BASE_PROFILE, EMULATOR_PROFILE } from '../../device/profiles';
import {
    AppConfig,
    checkPassword,
    DEFAULT_CONFIG,
    djb2,
    getDefaultConfig,
    isValidCnpj,
    loadConfig,
    LOCAL_URL,
    PASSWORD_HASH,
    resolveWebappUrl,
    normalizeCnpj,
    AMPLIFY_URL,
    STAGING_URL,
    validateSitefCnpjs,
    validateSitefTerminal,
    validateSitefTls,
    CAMPOS_DO_CLIENTE,
    camposDoClientePreenchidos,
} from '../AppConfig';

describe('resolveWebappUrl', () => {
    const BUILD_URL = 'https://auto.takeat.app';

    it('prod usa a URL do BuildConfig', () => {
        expect(resolveWebappUrl(DEFAULT_CONFIG, BUILD_URL)).toBe(BUILD_URL);
    });

    it('staging usa a URL de staging', () => {
        expect(
            resolveWebappUrl(
                { ...DEFAULT_CONFIG, urlPreset: 'staging' },
                BUILD_URL
            )
        ).toBe(STAGING_URL);
    });

    it('amplify usa o deploy da branch no Amplify', () => {
        expect(
            resolveWebappUrl(
                {
                    ...DEFAULT_CONFIG,
                    urlPreset: 'amplify',
                    customUrl: 'http://x',
                },
                BUILD_URL
            )
        ).toBe(AMPLIFY_URL);
    });

    // 4173 = `vite preview` do dist buildado. O 5173 (`vite dev`) NÃO roda no
    // WebView 62 do K2 — ESM + optional chaining sem transpilar.
    it('local usa o dist servido no desktop', () => {
        expect(
            resolveWebappUrl(
                { ...DEFAULT_CONFIG, urlPreset: 'local' },
                BUILD_URL
            )
        ).toBe(LOCAL_URL);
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
                    customUrl: ' http://10.0.2.2:4173 ',
                },
                BUILD_URL
            )
        ).toBe('http://10.0.2.2:4173');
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

describe('defaults por perfil de device (factory)', () => {
    beforeEach(() => AsyncStorage.clear());

    it('getDefaultConfig aplica o hardware do perfil sobre o neutro', () => {
        const cfg = getDefaultConfig(BASE_PROFILE);
        expect(cfg.printerDriver).toBe('sunmi-k2');
        expect(cfg.tefDriver).toBe('fiserv-sitef');
        expect(cfg.printerWidth).toBe(576);
        // O resto continua o default neutro.
        expect(cfg.urlPreset).toBe(DEFAULT_CONFIG.urlPreset);
        expect(cfg.sitefOperador).toBe(DEFAULT_CONFIG.sitefOperador);
    });

    it('sem config salva, loadConfig devolve os defaults do perfil', async () => {
        const cfg = await loadConfig(BASE_PROFILE);
        expect(cfg.printerDriver).toBe('sunmi-k2');
        expect(cfg.tefDriver).toBe('fiserv-sitef');
    });

    it('config salva na tela oculta vence os defaults do perfil', async () => {
        await AsyncStorage.setItem(
            '@totem:config',
            JSON.stringify({ printerDriver: 'tcp9100', tefDriver: 'mock' })
        );
        const cfg = await loadConfig(BASE_PROFILE);
        expect(cfg.printerDriver).toBe('tcp9100');
        expect(cfg.tefDriver).toBe('mock');
        // Campo não salvo continua vindo do perfil.
        expect(cfg.printerWidth).toBe(576);
    });

    it('driver salvo que não existe mais cai no default do perfil', async () => {
        // Device com config de uma versão anterior (ex.: driver
        // aposentado). Sem normalizar, o nome órfão venceria o default, o
        // registry não resolveria e o device perderia a camada em
        // silêncio (capabilities=false → webapp cai no HTTP).
        await AsyncStorage.setItem(
            '@totem:config',
            JSON.stringify({
                printerDriver: 'impressora-que-nao-existe',
                tefDriver: 'tef-aposentado',
                printerWidth: 384,
            })
        );
        const cfg = await loadConfig(BASE_PROFILE);
        expect(cfg.printerDriver).toBe('sunmi-k2');
        expect(cfg.tefDriver).toBe('fiserv-sitef');
        // Só os drivers são normalizados; o resto da config salva vale.
        expect(cfg.printerWidth).toBe(384);
    });

    it('no ambiente de teste (sem identidade Android) o perfil é emulator', async () => {
        // loadConfig() sem argumento usa o perfil detectado — em jest a
        // identidade é ilegível e cai no emulator (drivers mock), o que
        // mantém o comportamento histórico do DEFAULT_CONFIG.
        const cfg = await loadConfig();
        expect(cfg).toEqual(getDefaultConfig(EMULATOR_PROFILE));
        expect(cfg.printerDriver).toBe('mock');
    });
});

describe('senha da tela oculta', () => {
    // A senha REAL não vive mais no repo (P1 09/09): a validação é testada
    // via hash INJETADO com uma dummy própria do teste; o hash oficial só
    // aparece como número (que já está no código de produção mesmo).
    const DUMMY = 'senha-dummy-de-teste';

    it('aceita a senha cujo djb2 bate com o hash injetado', () => {
        expect(checkPassword(DUMMY, djb2(DUMMY))).toBe(true);
    });

    it.each(['', 'totem123', 'TOTEM1234', 'senha'])('rejeita %s', (attempt) => {
        // Contra o hash injetado e contra o oficial (default).
        expect(checkPassword(attempt, djb2(DUMMY))).toBe(false);
        expect(checkPassword(attempt)).toBe(false);
    });

    it('djb2 é estável (vetor fixo)', () => {
        expect(djb2('takeat')).toBe(1742789643);
    });

    it('o hash oficial embarcado não muda por acidente', () => {
        expect(PASSWORD_HASH).toBe(3841071161);
    });
});

describe('validateSitefTerminal (faixa reservada)', () => {
    it.each(['SE000900', 'SE000950', 'SE000999', 'se000901'])(
        'rejeita %s (faixa SE000900–SE000999)',
        (terminal) => {
            const err = validateSitefTerminal(terminal);
            expect(err).toContain('SE000900');
        }
    );

    it.each(['', 'SE000001', 'SE000899', 'SE001000', 'SE000325', 'TT001'])(
        'aceita %s',
        (terminal) => {
            expect(validateSitefTerminal(terminal)).toBeNull();
        }
    );

    it('ignora espaços em volta', () => {
        expect(validateSitefTerminal('  SE000900  ')).toContain('reservada');
        expect(validateSitefTerminal('  SE000001  ')).toBeNull();
    });
});

// Restaurar padrões (decisão do time, 02/09): apaga TUDO que veio da loja
// ou da bancada e preserva só o que é fixo. O botão apaga credencial que
// só a loja pode repor — se a lista divergir do DEFAULT_CONFIG, o operador
// vê um aviso que não bate com o que aconteceu.
describe('camposDoClientePreenchidos (restaurar padrões)', () => {
    it('device zerado → nada a perder', () => {
        expect(camposDoClientePreenchidos(DEFAULT_CONFIG)).toEqual([]);
    });

    it('lista só o que está preenchido, com rótulo legível', () => {
        const cfg = {
            ...DEFAULT_CONFIG,
            sitefCnpjLoja: '11222333000181',
            sitefTlsToken: '1234-5678-9012-3456',
        };
        expect(camposDoClientePreenchidos(cfg)).toEqual([
            'CNPJ da loja',
            'TokenRegistro (credencial TLS)',
        ]);
    });

    it('whitespace não conta como preenchido', () => {
        expect(
            camposDoClientePreenchidos({ ...DEFAULT_CONFIG, sitefHost: '   ' })
        ).toEqual([]);
    });

    // O CNPJ da automação é o mesmo em toda a frota e tem default de
    // fábrica: restaurar NÃO pode apagá-lo, senão o operador teria de
    // redigitar um valor que nunca muda.
    it('o que é FIXO sobrevive ao restaurar', () => {
        const restaurado = getDefaultConfig();
        expect(restaurado.sitefCnpjSoftware).toBe('37511891000150');
        expect(restaurado.sitefOperador).toBe('0001');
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

describe('validateSitefTls (F7 — comExterna 4 sem token e sem CA)', () => {
    const tls = (over: Partial<typeof DEFAULT_CONFIG>) =>
        validateSitefTls({
            ...DEFAULT_CONFIG,
            tefDriver: 'fiserv-sitef',
            sitefComExterna: '4',
            ...over,
        });

    it('4 sem token e sem CA → bloqueia com a causa', () => {
        const err = tls({ sitefTlsToken: '', sitefCaCertPath: '' });
        expect(err).toContain('TokenRegistro');
        expect(err).toContain('certificado CA');
    });

    it('whitespace não conta como preenchido', () => {
        expect(tls({ sitefTlsToken: '  ', sitefCaCertPath: ' ' })).toContain(
            'TokenRegistro'
        );
    });

    it('4 com token passa (forma TLSGWP)', () => {
        expect(tls({ sitefTlsToken: '1234-5678-9012-3456' })).toBeNull();
    });

    it('4 com CA passa (forma SSL+CA)', () => {
        expect(tls({ sitefCaCertPath: '/x/ca_cert.pem' })).toBeNull();
    });

    // O guia de campo (docs/implantacao-loja.md §2.3) manda pedir o token
    // PURO à loja porque o `;` do registro COMPLETO fecha o grupo do
    // ParametrosAdicionais e trunca o ParmsClient seguinte dentro da lib.
    // Até 01/09 essa regra existia só no guia: a validação checava vazio e
    // deixava salvar o formato longo sem uma palavra.
    it('token no registro COMPLETO (com ;) é recusado', () => {
        const err = tls({
            sitefTlsToken: '1.00; 1234-5678-9012-3456;18/11/2022 14:47:54;',
        });
        expect(err).toContain('token PURO');
    });

    it('qualquer ; no token é recusado, não só o formato conhecido', () => {
        expect(tls({ sitefTlsToken: '1234-5678;' })).toContain('token PURO');
    });

    it('comExterna 0 nunca bloqueia (rig/SitDemo)', () => {
        expect(tls({ sitefComExterna: '0' })).toBeNull();
    });

    it('driver mock nunca bloqueia (campos sitef* nem aparecem)', () => {
        expect(tls({ tefDriver: 'mock' })).toBeNull();
    });
});

// T-04 — a 117.123 passou a conferir o dígito verificador do CNPJ e a
// DESCARTAR a configuração inteira quando não bate (`CNPJ digito 1 nao
// confere` / `Dados invalidos. Configuracao descartada` no binário). Sem
// isto o erro só apareceria como CONFIG_ERROR_11 na primeira venda, longe
// da causa — e quem provisiona digita numa touchscreen.
describe('normalizeCnpj', () => {
    it('tira máscara e sobe a caixa (a lib recusa minúscula)', () => {
        expect(normalizeCnpj(' 11.222.333/0001-81 ')).toBe('11222333000181');
        expect(normalizeCnpj('12abc678/0001-95')).toBe('12ABC678000195');
    });

    it('string vazia continua vazia (campo não preenchido)', () => {
        expect(normalizeCnpj('')).toBe('');
        expect(normalizeCnpj('   ')).toBe('');
    });
});

describe('isValidCnpj', () => {
    it('aceita CNPJ real, com ou sem máscara', () => {
        expect(isValidCnpj('11222333000181')).toBe(true);
        expect(isValidCnpj('11.222.333/0001-81')).toBe(true);
    });

    it('recusa dígito verificador errado', () => {
        expect(isValidCnpj('11222333000182')).toBe(false);
        expect(isValidCnpj('11222333000191')).toBe(false);
    });

    it('recusa tamanho fora de 14', () => {
        expect(isValidCnpj('1122233300018')).toBe(false);
        expect(isValidCnpj('112223330001812')).toBe(false);
    });

    // Passa no mod 11 mas não é CNPJ — o clássico falso positivo.
    it('recusa base toda repetida', () => {
        expect(isValidCnpj('00000000000000')).toBe(false);
        expect(isValidCnpj('11111111111111')).toBe(false);
    });

    // O CNPJ passa a aceitar letras na base a partir de 2026, e a mensagem
    // da lib ("contém letra minúscula") mostra que letra é esperada.
    it('aceita base alfanumérica com DV coerente', () => {
        expect(isValidCnpj('12ABC34501DE35')).toBe(true);
    });

    it('recusa letra nos dois últimos dígitos (o DV é sempre numérico)', () => {
        expect(isValidCnpj('112223330001AB')).toBe(false);
    });
});

describe('validateSitefCnpjs', () => {
    const comFiserv = (over: Partial<AppConfig> = {}): AppConfig => ({
        ...DEFAULT_CONFIG,
        tefDriver: 'fiserv-sitef',
        ...over,
    });

    it('CNPJs válidos passam', () => {
        expect(
            validateSitefCnpjs(
                comFiserv({
                    sitefCnpjLoja: '11.222.333/0001-81',
                    sitefCnpjSoftware: '12345678000195',
                })
            )
        ).toBeNull();
    });

    // Provisionamento é feito aos poucos: bloquear campo vazio prenderia
    // quem está no meio da configuração. Obrigatório mesmo é na transação
    // (validateConfig, em params.ts).
    it('campo vazio passa — obrigatoriedade é da transação', () => {
        expect(validateSitefCnpjs(comFiserv())).toBeNull();
    });

    it('CNPJ da loja inválido → erro nomeando o campo e o CONFIG_ERROR_11', () => {
        const erro = validateSitefCnpjs(
            comFiserv({ sitefCnpjLoja: '11222333000182' })
        );
        expect(erro).toContain('CNPJ da loja');
        expect(erro).toContain('CONFIG_ERROR_11');
    });

    it('CNPJ da automação inválido também é barrado', () => {
        expect(
            validateSitefCnpjs(comFiserv({ sitefCnpjSoftware: '123' }))
        ).toContain('CNPJ da automação');
    });

    // Com o mock os campos sitef* nem aparecem na tela; um resíduo salvo
    // não é emitido. Mesmo critério do validateSitefTls.
    it('driver mock → não valida', () => {
        expect(
            validateSitefCnpjs({
                ...DEFAULT_CONFIG,
                tefDriver: 'mock',
                sitefCnpjLoja: 'lixo',
            })
        ).toBeNull();
    });
});
