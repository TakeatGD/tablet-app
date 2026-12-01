import { NativeModules } from 'react-native';
import packageJson from '../package.json';

/** Backend de produção do tablet: o mesmo `VITE_API_KEY` do deploy Amplify
 *  da main. A consulta do update e o log remoto vão para cá. */
export const BASE_URL = 'https://backend-gd.takeat.app';

/** Versão do app — fonte única; App e tela oculta importam daqui em vez de
 *  cada um dar require() cru no TSX.
 *
 *  Vem do `BuildConfig.VERSION_NAME` (`-PversionName` no build de release),
 *  com fallback pro package.json. Mesmo padrão do `TOTEM_URL` em
 *  hooks/useAppConfig.ts. */
export const APP_VERSION: string =
    (NativeModules.TotemConfigModule?.APP_VERSION as string | undefined) ??
    packageJson.version;

/** Fallback caso o módulo nativo TotemConfigModule não esteja disponível:
 *  o deploy Amplify da `main` do repo `tablet`, que o app antigo
 *  (`com.tablettakeat`) também carrega. */
export const DEFAULT_TOTEM_URL = 'https://main.dhs1151rg8mt8.amplifyapp.com';
