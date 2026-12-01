// ABOUTME: Builder de AppConfig p/ testes (Fase 0) — `{...DEFAULT_CONFIG,
// ...over}` a partir da base neutra (drivers mock). Consome snapshots,
// configActions e useAppConfig.
import { AppConfig, DEFAULT_CONFIG } from '../config/AppConfig';

export const makeAppConfig = (over: Partial<AppConfig> = {}): AppConfig => ({
    ...DEFAULT_CONFIG,
    ...over,
});

/** AppConfig de um device fiserv-sitef COMPLETO — todos os obrigatórios
 *  preenchidos e CNPJs com dígito verificador válido.
 *
 *  Existe porque `makeAppConfig({ tefDriver: 'fiserv-sitef' })` produz uma
 *  config pela METADE (os defaults dos campos sitef* são vazios de
 *  propósito): serve pra testar tela, não pra testar "device pronto".
 *  Desde o T-17 o save avisa o que falta em vez de fechar calado, e um
 *  teste de "save feliz" precisa partir de um device de verdade. */
export const makeCompleteSitefConfig = (
    over: Partial<AppConfig> = {}
): AppConfig =>
    makeAppConfig({
        tefDriver: 'fiserv-sitef',
        sitefHost: '10.0.2.2:4096',
        sitefEmpresa: '00000000',
        sitefTerminal: 'TK000001',
        sitefCnpjLoja: '11222333000181',
        sitefCnpjSoftware: '12345678000195',
        ...over,
    });
