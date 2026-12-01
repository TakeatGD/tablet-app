// ABOUTME: Base do backend (tela oculta × produção) e o token do restaurante
// lido do localStorage do front.
import { NativeModules } from 'react-native';
import { BASE_URL } from '../../config';
import {
    getBackendUrl,
    parseFrontToken,
    rememberAuthToken,
    setBackendUrl,
} from '../backend';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJpZCI6Mn0.c2lnbmF0dXJh';

afterEach(() => {
    delete NativeModules.LoggingModule;
    setBackendUrl('');
});

describe('getBackendUrl / setBackendUrl', () => {
    it('vazio → produção', () => {
        setBackendUrl('  ');
        expect(getBackendUrl()).toBe(BASE_URL);
    });

    it('preenchido → sem barra no fim, e repassado ao nativo', () => {
        const setNative = jest.fn();
        NativeModules.LoggingModule = { setBackendUrl: setNative };
        setBackendUrl('http://localhost:3333/ ');
        expect(getBackendUrl()).toBe('http://localhost:3333');
        expect(setNative).toHaveBeenCalledWith('http://localhost:3333/ ');
    });

    it('sem o módulo nativo não lança', () => {
        expect(() => setBackendUrl('http://x')).not.toThrow();
    });
});

describe('parseFrontToken', () => {
    it('valor do front (JSON string) → JWT puro', () => {
        expect(parseFrontToken(JSON.stringify(JWT))).toBe(JWT);
    });

    it('JWT cru também vale', () => {
        expect(parseFrontToken(JWT)).toBe(JWT);
    });

    it.each([null, undefined, '', 'null', '"abc"', '{"a":1}', 42])(
        'sem token válido (%p) → null',
        (raw) => {
            expect(parseFrontToken(raw)).toBeNull();
        }
    );
});

describe('rememberAuthToken', () => {
    it('grava no LoggingModule', () => {
        const setAuthToken = jest.fn();
        NativeModules.LoggingModule = { setAuthToken };
        rememberAuthToken(JWT);
        expect(setAuthToken).toHaveBeenCalledWith(JWT);
    });
});
