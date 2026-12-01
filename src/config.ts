import { NativeModules } from 'react-native';
import packageJson from '../package.json';

export const BASE_URL = 'https://backend-gm.takeat.app';

/** Versão do app — fonte única; App e tela oculta importam daqui em vez de
 *  cada um dar require() cru no TSX.
 *
 *  Vem do `BuildConfig.VERSION_NAME` (que o CI preenche com a tag via
 *  `-PversionName`), com fallback pro package.json. Até 28/08 lia só o
 *  package.json, cravado em `0.1.0` e nunca bumpado: todo APK de release se
 *  apresentava como 0.1.0 no painel Info, na splash, no HELLO e no log
 *  local — ou seja, era impossível saber de qual build veio um incidente de
 *  campo. (O log REMOTO já mandava a versão certa, por outro caminho.)
 *  Mesmo padrão do `TOTEM_URL` em hooks/useAppConfig.ts. */
export const APP_VERSION: string =
    (NativeModules.TotemConfigModule?.APP_VERSION as string | undefined) ??
    packageJson.version;

// Fallback caso o módulo nativo TotemConfigModule não esteja disponível.
// `auto.takeat.app` = o self-service em produção (S3+CloudFront). Confirmado
// em 22/07: serve o mesmo index.html deste repo irmão, deploy do próprio dia,
// e é a URL que o protótipo anterior (com.totemtakeat) já carregava. O antigo
// `totem.takeat.app` era um placeholder que NUNCA existiu no DNS.
export const DEFAULT_TOTEM_URL = 'https://auto.takeat.app';

/**
 * Variante da biblioteca CliSiTef embarcada em `android/app/src/main/jniLibs/`.
 *
 * **Desde 27/08/26 é a de PRODUÇÃO** (`7.0.117.123P.r1`, `distr=Producao`,
 * entregue pela Fiserv após a homologação aprovada; pacote em
 * `docs/dev/enviados-jonas/`). Ela COBRA DE VERDADE. A anterior era a
 * `7.0.117.112S.r7` Simulado, que só conversava com o SiTef_S/SitDemo.
 *
 * Esta constante é declaração, não detecção: quem sabe a verdade é o `.so`.
 * Ela precisa mudar **no mesmo commit** dos binários — os dois sentidos do
 * desencontro são graves (ver `tef/fiservsitef/libVariant.ts`), e é por isso
 * que existe o cross-check do boot.
 *
 * Consumidores: gate do `EmAmbienteDeHomologacao` (`fiservsitef/params.ts`),
 * `capabilities.tefSimulated` do HELLO, avisos da tela oculta e o
 * cross-check em `tefService.verifyTefLibVariant`. Ver docs/tef.md, o
 * plano `docs/dev/tasklist/plan-g1-swap-lib-producao.md` e ESTR-183.
 */
export const TEF_LIB_VARIANT: 'simulado' | 'producao' = 'producao';
