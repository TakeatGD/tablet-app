// ABOUTME: Resumo de provisionamento pro painel Info da tela oculta —
// função pura AppConfig+variante → linhas, com os estados perigosos
// marcados. Puro de propósito: o que decide "este totem está pronto para
// cobrar?" é regra, não render, e regra se testa.
import { AppConfig, isValidCnpj, validateSitefTerminal } from './AppConfig';
import { missingSitefFields } from '../tef/fiservsitef/params';

/** Campos obrigatórios ainda vazios, do ponto de vista do SAVE (T-17).
 *
 *  A lista é a MESMA que a transação usa (`missingSitefFields`, em
 *  params.ts) — de propósito: duas listas divergiriam, e a divergência
 *  apareceria como "salvou sem reclamar e a venda falhou". Aqui só se faz
 *  o de-para AppConfig → config da CliSiTef.
 *
 *  Com o mock não há o que exigir: os campos sitef* nem chegam à lib. */
export const pendingSitefFields = (config: AppConfig): string[] =>
    config.tefDriver !== 'fiserv-sitef'
        ? []
        : missingSitefFields({
              host: config.sitefHost,
              loja: config.sitefEmpresa,
              terminal: config.sitefTerminal,
              cnpjLoja: config.sitefCnpjLoja,
              cnpjAutomacao: config.sitefCnpjSoftware,
              operador: config.sitefOperador,
              comExterna: config.sitefComExterna,
          });

export interface ProvisioningRow {
    label: string;
    value: string;
    /** true = estado que impede, ou compromete, operar cobrando de verdade. */
    warn: boolean;
}

const VAZIO = '(vazio)';

/**
 * Identidade de hardware no topo do resumo.
 *
 * Existe por causa da frota heterogênea (K2 + Elgin MK15). O perfil de
 * device escolhe os defaults de impressora/TEF, mas até aqui a ÚNICA
 * evidência de qual perfil resolveu era um `logInfo` no arquivo de log
 * local. Se um device real cair no perfil errado, o sintoma em campo é
 * `capabilities.printer=false` sem causa aparente — o técnico não tem como
 * ver o porquê, e o guia de implantação não manda ler log nenhum.
 *
 * As duas linhas abaixo transformam esse diagnóstico em cinco segundos de
 * leitura. Sem device (`device` undefined) não inventa linha nenhuma.
 */
const deviceRows = (
    config: AppConfig,
    device?: DeviceSummary
): ProvisioningRow[] => {
    if (!device) {
        return [];
    }
    const model = device.model.trim() === '' ? VAZIO : device.model.trim();
    // Driver salvo diverge do que o perfil defaultaria. Não é erro por si
    // (a tela oculta existe para permitir override), mas em campo quase
    // sempre é o rastro de um perfil que resolveu errado e foi CONGELADO
    // pelo save — e config salva vence perfil, então um APK novo não
    // conserta sozinho.
    const driverDiverge = config.printerDriver !== device.profilePrinterDriver;
    return [
        {
            label: 'device / perfil',
            value: `${model} · ${device.profileName}`,
            // Perfil de emulador num aparelho de verdade é o cenário que a
            // varredura de 05/09 achou: drivers mock num device real.
            warn: device.profileName === 'emulator',
        },
        {
            label: 'driver × perfil',
            value: driverDiverge
                ? `salvo ${config.printerDriver} ≠ perfil ${device.profilePrinterDriver}`
                : 'de acordo',
            warn: driverDiverge,
        },
    ];
};

/**
 * Consolida num lugar só o que o operador precisa conferir ANTES do smoke.
 *
 * Por que existe: os valores já estavam todos na tela — espalhados pelas
 * abas Operação e Rig, cada um num campo, sem nada dizendo quais combinações
 * são perigosas. O painel Info mostrava versão, URL e capabilities, e nada de
 * provisionamento. Conferir um device era abrir três abas e lembrar de cor o
 * que cada campo deveria ser. Ver plan-g1 §12 (T-16).
 *
 * `isProduction` entra por parâmetro (e não lendo `TEF_LIB_VARIANT` direto)
 * porque é ele que muda o veredito de metade das linhas: `comExterna=0` é o
 * normal da bancada e um problema em loja.
 */
/** Identidade de hardware para o resumo. Entra por parâmetro (e não lendo
 *  `getDeviceProfile()` aqui dentro) pela mesma razão do `isProduction`:
 *  esta função é pura e testável, e o teste precisa poder simular um device
 *  que não é o da máquina que roda o jest. */
export interface DeviceSummary {
    /** `Build.MODEL` cru — é o que se compara com o esperado em campo. */
    model: string;
    /** Nome do perfil resolvido (`base`, `elgin-mk15`, `emulator`…). */
    profileName: string;
    /** Driver que o PERFIL defaultaria, para confrontar com o salvo. */
    profilePrinterDriver: string;
}

export const buildProvisioningSummary = (
    config: AppConfig,
    isProduction: boolean,
    device?: DeviceSummary
): ProvisioningRow[] => {
    // Com o mock os campos sitef* não chegam à lib — resumir o que não é
    // enviado só produziria alarme falso. Mesmo critério do
    // validateSitefTls / validateSitefCnpjs / do aviso de boot.
    if (config.tefDriver !== 'fiserv-sitef') {
        // As linhas de device entram AQUI TAMBÉM — e aqui elas importam
        // ainda mais: um device real que caiu no perfil `emulator` chega
        // exatamente neste ramo (tefDriver mock), e é o cenário em que o
        // MockTefDriver aprova venda sem cobrar.
        return [
            ...deviceRows(config, device),
            {
                label: 'driver TEF',
                value: config.tefDriver,
                warn: isProduction,
            },
        ];
    }

    const vazio = (v: string): boolean => v.trim() === '';
    const cnpj = (v: string): ProvisioningRow['value'] =>
        vazio(v) ? VAZIO : v.trim();
    const temTls =
        !vazio(config.sitefTlsToken) || !vazio(config.sitefCaCertPath);

    return [
        ...deviceRows(config, device),
        {
            label: 'comunicação externa',
            value:
                config.sitefComExterna === '4'
                    ? '4 · TLS Fiserv'
                    : '0 · SiTef dedicado/SitDemo',
            // Em loja o valor é 4. O 0 aponta pra um SiTef dedicado que não
            // existe em campo — e é o estado que um device traz da bancada.
            warn: isProduction && config.sitefComExterna === '0',
        },
        {
            label: 'credencial TLS',
            // NUNCA o valor: este painel é lido por quem estiver perto do
            // totem, e o TokenRegistro é credencial (mesma razão do redact
            // no log do configure).
            value: !vazio(config.sitefTlsToken)
                ? 'TokenRegistro presente'
                : !vazio(config.sitefCaCertPath)
                  ? 'certificado CA presente'
                  : '(nenhuma)',
            warn: config.sitefComExterna === '4' && !temTls,
        },
        {
            label: 'host (IPSiTef)',
            value: vazio(config.sitefHost) ? VAZIO : config.sitefHost.trim(),
            warn: vazio(config.sitefHost),
        },
        {
            label: 'empresa / terminal',
            value: `${vazio(config.sitefEmpresa) ? VAZIO : config.sitefEmpresa.trim()} / ${
                vazio(config.sitefTerminal)
                    ? VAZIO
                    : config.sitefTerminal.trim()
            }`,
            warn:
                vazio(config.sitefEmpresa) ||
                vazio(config.sitefTerminal) ||
                validateSitefTerminal(config.sitefTerminal) !== null,
        },
        {
            label: 'CNPJ loja / automação',
            value: `${cnpj(config.sitefCnpjLoja)} / ${cnpj(config.sitefCnpjSoftware)}`,
            // Vazio é pendência de provisionamento; inválido a 117.123
            // recusa, descartando a configuração inteira.
            warn:
                vazio(config.sitefCnpjLoja) ||
                vazio(config.sitefCnpjSoftware) ||
                !isValidCnpj(config.sitefCnpjLoja) ||
                !isValidCnpj(config.sitefCnpjSoftware),
        },
        {
            label: 'pinpad',
            value: config.sitefSemPinpad
                ? 'DESLIGADO (transação digitada)'
                : 'USB (ANDROID_USB)',
            warn: config.sitefSemPinpad,
        },
        {
            // Sem esta linha o resumo dizia que o device estava pronto com
            // uma impressora MOCK ativa: o mock devolve sucesso, o journal
            // marca `printed`, o report sai e a venda CONFIRMA — cobra sem
            // comprovante, que é o que a regra AA proíbe. Achado da varredura
            // de 01/09: o resumo não tinha impressora nenhuma.
            label: 'impressora',
            value:
                config.printerDriver === 'mock'
                    ? 'MOCK (não imprime de verdade)'
                    : `${config.printerDriver} · ${config.printerWidth} dots` +
                      (config.printerDriver === 'sunmi-k2' &&
                      config.printerWidth === 576 &&
                      config.printerForceRaw
                          ? ' (F)'
                          : ''),
            warn: isProduction && config.printerDriver === 'mock',
        },
        {
            label: 'backend do report',
            // Vazio = o de produção. Preenchido em campo significa que as
            // vendas seriam reportadas para o backend da bancada.
            value: vazio(config.tefBackendUrl)
                ? '(produção)'
                : config.tefBackendUrl.trim(),
            warn: isProduction && !vazio(config.tefBackendUrl),
        },
    ];
};
