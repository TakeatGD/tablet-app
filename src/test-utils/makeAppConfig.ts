// ABOUTME: Builder de AppConfig p/ testes — `{...DEFAULT_CONFIG, ...over}`.
// Consome configActions, ConfigScreen, App e useAppConfig.
import { AppConfig, DEFAULT_CONFIG } from '../config/AppConfig';

export const makeAppConfig = (over: Partial<AppConfig> = {}): AppConfig => ({
    ...DEFAULT_CONFIG,
    ...over,
});
