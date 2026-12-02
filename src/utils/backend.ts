// ABOUTME: Backend e credencial do shell — a base vem da tela oculta (vazio =
// produção) e o Bearer é o token do restaurante que o front guarda no
// localStorage. Os dois vão também para o LoggingModule nativo, que manda o
// log remoto e o crash report.
import { NativeModules } from 'react-native';
import { BASE_URL } from '../config';

interface LoggingNative {
    setBackendUrl?: (url: string) => void;
    setAuthToken?: (token: string) => void;
}

const logging = (): LoggingNative =>
    (NativeModules.LoggingModule ?? {}) as LoggingNative;

let configured = '';

/** Base efetiva, sem barra no fim. */
export const getBackendUrl = (): string => {
    const trimmed = configured.trim().replace(/\/+$/, '');
    return trimmed === '' ? BASE_URL : trimmed;
};

export const setBackendUrl = (url: string): void => {
    configured = url;
    try {
        logging().setBackendUrl?.(url);
    } catch {
        // sem o nativo (jest) o JS segue com a base dele
    }
};

/**
 * Token do restaurante como o front grava: `@takeat:token` com o valor
 * JSON-stringificado (`"eyJ..."`). Devolve o JWT puro ou null.
 */
export const parseFrontToken = (raw: unknown): string | null => {
    if (typeof raw !== 'string' || raw.trim() === '') {
        return null;
    }
    let value: unknown = raw;
    try {
        value = JSON.parse(raw);
    } catch {
        value = raw;
    }
    if (typeof value !== 'string') {
        return null;
    }
    const token = value.trim();
    return /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) ? token : null;
};

/** Persiste no nativo o token lido do front (mesmo slot do log remoto). */
export const rememberAuthToken = (token: string): void => {
    try {
        logging().setAuthToken?.(token);
    } catch {
        // observabilidade e update degradam sem token; nada a fazer aqui
    }
};

/** Script injetado no WebView que devolve o token do front ao shell. */
export const READ_TOKEN_SCRIPT =
    '(function(){try{window.ReactNativeWebView.postMessage(JSON.stringify(' +
    "{type:'TAKEAT_TABLET_TOKEN',token:localStorage.getItem('@takeat:token')}" +
    '));}catch(e){}})();true;';

export const TOKEN_MESSAGE_TYPE = 'TAKEAT_TABLET_TOKEN';
