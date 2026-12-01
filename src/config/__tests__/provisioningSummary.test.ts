// ABOUTME: Testes do resumo de provisionamento (T-16) — o que o painel
// Info marca como perigoso antes de o device sair para a loja.
import { AppConfig, DEFAULT_CONFIG } from '../AppConfig';
import {
    buildProvisioningSummary,
    pendingSitefFields,
} from '../provisioningSummary';

jest.mock('../../utils/fileLogger');

/** Config de um device PRONTO para produção — o baseline dos testes. */
const pronto = (over: Partial<AppConfig> = {}): AppConfig => ({
    ...DEFAULT_CONFIG,
    tefDriver: 'fiserv-sitef',
    // Um device PRONTO não tem impressora mock — o DEFAULT_CONFIG tem, e é
    // por isso que ele precisa ser sobrescrito aqui. Ver a linha
    // 'impressora' do resumo: mock em produção cobra sem comprovante.
    printerDriver: 'sunmi-k2',
    sitefComExterna: '4',
    sitefTlsToken: 'TOKEN-1234',
    sitefHost: 'tls-prod.fiservapp.com',
    sitefEmpresa: '00012345',
    sitefTerminal: 'TK000001',
    sitefCnpjLoja: '11222333000181',
    sitefCnpjSoftware: '12345678000195',
    sitefSemPinpad: false,
    tefBackendUrl: '',
    ...over,
});

const row = (config: AppConfig, label: string, isProd = true) => {
    const found = buildProvisioningSummary(config, isProd).find(
        (r) => r.label === label
    );
    if (!found) {
        throw new Error(`linha "${label}" não existe no resumo`);
    }
    return found;
};

const avisos = (config: AppConfig, isProd = true): string[] =>
    buildProvisioningSummary(config, isProd)
        .filter((r) => r.warn)
        .map((r) => r.label);

describe('buildProvisioningSummary', () => {
    it('device pronto para produção → nenhum aviso', () => {
        expect(avisos(pronto())).toEqual([]);
    });

    it('driver mock → resume só o driver, sem alarme falso dos campos sitef*', () => {
        const resumo = buildProvisioningSummary(
            pronto({ tefDriver: 'mock' }),
            true
        );
        expect(resumo).toHaveLength(1);
        expect(resumo[0].label).toBe('driver TEF');
        expect(resumo[0].warn).toBe(true);
    });

    it('driver mock fora de produção → nem avisa (é o normal da bancada)', () => {
        expect(avisos(pronto({ tefDriver: 'mock' }), false)).toEqual([]);
    });
});

// Frota heterogênea (K2 + Elgin MK15): o perfil de device escolhe os
// defaults, mas até 05/09 a única evidência de qual perfil resolveu era um
// logInfo no arquivo local — invisível para quem está de pé na frente do
// totem, e o guia de campo não manda ler log.
describe('buildProvisioningSummary — identidade do device', () => {
    const k2 = {
        model: 'K2',
        profileName: 'base',
        profilePrinterDriver: 'sunmi-k2',
    };
    const mk15 = {
        model: 'rk3568_r',
        profileName: 'elgin-mk15',
        profilePrinterDriver: 'elgin-e1',
    };

    const deviceRow = (
        config: AppConfig,
        label: string,
        device: typeof k2,
        isProd = true
    ) => {
        const found = buildProvisioningSummary(config, isProd, device).find(
            (r) => r.label === label
        );
        if (!found) {
            throw new Error(`linha "${label}" não existe no resumo`);
        }
        return found;
    };

    it('sem device não inventa linha (compat: chamada de 2 args)', () => {
        const labels = buildProvisioningSummary(pronto(), true).map(
            (r) => r.label
        );
        expect(labels).not.toContain('device / perfil');
        expect(labels).not.toContain('driver × perfil');
    });

    it('mostra modelo e perfil resolvido', () => {
        expect(deviceRow(pronto(), 'device / perfil', k2).value).toBe(
            'K2 · base'
        );
    });

    it('driver de acordo com o perfil → sem aviso', () => {
        expect(deviceRow(pronto(), 'driver × perfil', k2).warn).toBe(false);
        expect(avisosCom(pronto(), k2)).toEqual([]);
    });

    it('MK15 com o driver do K2 salvo → avisa e diz os dois nomes', () => {
        // O cenário real: perfil resolveu errado (ou veio de outro device),
        // o técnico salvou a tela oculta pelos campos do SiTef e CONGELOU o
        // driver — config salva vence perfil, então nem APK novo conserta.
        const linha = deviceRow(
            pronto({ printerDriver: 'sunmi-k2' }),
            'driver × perfil',
            mk15
        );
        expect(linha.warn).toBe(true);
        expect(linha.value).toContain('sunmi-k2');
        expect(linha.value).toContain('elgin-e1');
    });

    it('perfil emulador num device de verdade → avisa', () => {
        // É o achado da varredura de 05/09: ROM Rockchip reportando
        // brand=Android fazia um MK15 real cair no perfil de emulador.
        const linha = deviceRow(pronto(), 'device / perfil', {
            model: 'rk3568_r',
            profileName: 'emulator',
            profilePrinterDriver: 'mock',
        });
        expect(linha.warn).toBe(true);
    });

    it('as linhas de device aparecem TAMBÉM no ramo do driver mock', () => {
        // Justamente onde mais importam: device real em perfil emulador cai
        // neste ramo, e é onde o MockTefDriver aprova venda sem cobrar.
        const labels = buildProvisioningSummary(
            pronto({ tefDriver: 'mock' }),
            true,
            mk15
        ).map((r) => r.label);
        expect(labels).toContain('device / perfil');
        expect(labels).toContain('driver × perfil');
    });

    it('modelo ilegível não vira string vazia na tela', () => {
        expect(
            deviceRow(pronto(), 'device / perfil', {
                ...k2,
                model: '  ',
            }).value
        ).toBe('(vazio) · base');
    });
});

const avisosCom = (
    config: AppConfig,
    device: {
        model: string;
        profileName: string;
        profilePrinterDriver: string;
    }
): string[] =>
    buildProvisioningSummary(config, true, device)
        .filter((r) => r.warn)
        .map((r) => r.label);

describe('buildProvisioningSummary — o que é perigoso em produção', () => {
    it('comExterna 0 avisa em produção e NÃO avisa na bancada', () => {
        const bancada = pronto({ sitefComExterna: '0' });
        expect(row(bancada, 'comunicação externa', true).warn).toBe(true);
        expect(row(bancada, 'comunicação externa', false).warn).toBe(false);
    });

    it('comExterna 4 sem token e sem CA avisa (emitiria SSL puro)', () => {
        expect(
            row(
                pronto({ sitefTlsToken: '', sitefCaCertPath: '' }),
                'credencial TLS'
            ).warn
        ).toBe(true);
    });

    it('certificado CA conta como credencial TLS', () => {
        const comCa = pronto({
            sitefTlsToken: '',
            sitefCaCertPath: '/x/ca.pem',
        });
        expect(row(comCa, 'credencial TLS').warn).toBe(false);
        expect(row(comCa, 'credencial TLS').value).toContain('CA');
    });

    // O painel é lido por quem estiver perto do totem — mesma razão do
    // redact no log do configure.
    it('NUNCA mostra o valor do TokenRegistro', () => {
        const linha = row(
            pronto({ sitefTlsToken: 'SEGREDO-999' }),
            'credencial TLS'
        );
        expect(linha.value).not.toContain('SEGREDO-999');
        expect(linha.value).toBe('TokenRegistro presente');
    });

    it('campos obrigatórios vazios avisam', () => {
        expect(row(pronto({ sitefHost: '' }), 'host (IPSiTef)').warn).toBe(
            true
        );
        expect(
            row(pronto({ sitefEmpresa: '' }), 'empresa / terminal').warn
        ).toBe(true);
        expect(
            row(pronto({ sitefTerminal: '' }), 'empresa / terminal').warn
        ).toBe(true);
    });

    it('terminal na faixa proibida pela homologação avisa', () => {
        expect(
            row(pronto({ sitefTerminal: 'SE000950' }), 'empresa / terminal')
                .warn
        ).toBe(true);
    });

    // A 117.123 confere o DV e descarta a configuração inteira.
    it('CNPJ com dígito verificador errado avisa', () => {
        expect(
            row(
                pronto({ sitefCnpjLoja: '11222333000182' }),
                'CNPJ loja / automação'
            ).warn
        ).toBe(true);
    });

    it('semPinpad avisa e diz o que acontece', () => {
        const linha = row(pronto({ sitefSemPinpad: true }), 'pinpad');
        expect(linha.warn).toBe(true);
        expect(linha.value).toContain('digitada');
    });

    // Vendas reportadas ao backend da bancada é dinheiro registrado no
    // lugar errado — e nada mais na tela mostra isso.
    it('backend do report apontando pra bancada avisa em produção', () => {
        const linha = row(
            pronto({ tefBackendUrl: 'http://10.0.2.2:3333' }),
            'backend do report'
        );
        expect(linha.warn).toBe(true);
        expect(row(pronto(), 'backend do report').value).toBe('(produção)');
    });

    // A varredura de 01/09 achou o resumo SEM linha de impressora nenhuma.
    // Um device com impressora mock em produção passava por "pronto": o mock
    // devolve sucesso, o journal marca `printed`, o report sai e a venda
    // CONFIRMA — cobra sem comprovante, que é o que a regra AA proíbe.
    it('impressora mock acende em produção e é silenciosa na bancada', () => {
        const mock = pronto({ printerDriver: 'mock' });
        expect(row(mock, 'impressora').value).toContain('MOCK');
        expect(row(mock, 'impressora').warn).toBe(true);
        expect(row(mock, 'impressora', false).warn).toBe(false);
    });

    it('impressora real mostra driver e largura, sem aviso', () => {
        const linha = row(pronto(), 'impressora');
        expect(linha.value).toContain('sunmi-k2');
        expect(linha.warn).toBe(false);
    });

    it('device recém-saído da bancada acende tudo que importa de uma vez', () => {
        expect(
            avisos(
                pronto({
                    sitefComExterna: '0',
                    sitefTlsToken: '',
                    sitefSemPinpad: true,
                    printerDriver: 'mock',
                    tefBackendUrl: 'http://10.0.2.2:3333',
                })
            )
        ).toEqual([
            'comunicação externa',
            'pinpad',
            'impressora',
            'backend do report',
        ]);
    });
});

// T-17 — a lista de obrigatórios já existia, mas só rodava NA TRANSAÇÃO:
// o operador descobria que o device estava pela metade na primeira venda.
// Aqui ela é a MESMA (`missingSitefFields`, de params.ts); duas listas
// divergiriam e a divergência apareceria como "salvou sem reclamar e a
// venda falhou".
describe('pendingSitefFields', () => {
    it('device completo → nada pendente', () => {
        expect(pendingSitefFields(pronto())).toEqual([]);
    });

    it('nomeia cada campo obrigatório vazio', () => {
        expect(pendingSitefFields(pronto({ sitefHost: '' }))).toEqual([
            'endereço do SiTef',
        ]);
        expect(pendingSitefFields(pronto({ sitefEmpresa: '' }))).toEqual([
            'código da loja',
        ]);
        expect(pendingSitefFields(pronto({ sitefTerminal: '' }))).toEqual([
            'terminal',
        ]);
        expect(pendingSitefFields(pronto({ sitefCnpjLoja: '' }))).toEqual([
            'CNPJ da loja',
        ]);
        expect(pendingSitefFields(pronto({ sitefCnpjSoftware: '' }))).toEqual([
            'CNPJ da automação',
        ]);
    });

    it('device zerado lista tudo de uma vez', () => {
        expect(
            pendingSitefFields(
                pronto({
                    sitefHost: '',
                    sitefEmpresa: '',
                    sitefTerminal: '',
                    sitefCnpjLoja: '',
                    sitefCnpjSoftware: '',
                })
            )
        ).toHaveLength(5);
    });

    it('só espaço em branco conta como vazio', () => {
        expect(pendingSitefFields(pronto({ sitefTerminal: '   ' }))).toEqual([
            'terminal',
        ]);
    });

    it('driver mock → nada a exigir', () => {
        expect(
            pendingSitefFields(pronto({ tefDriver: 'mock', sitefHost: '' }))
        ).toEqual([]);
    });
});
