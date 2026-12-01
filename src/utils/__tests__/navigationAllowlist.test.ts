import { hostOf, isAllowedUrl } from '../navigationAllowlist';

const TOTEM_HOST = 'auto.takeat.app';

describe('hostOf', () => {
    it.each([
        ['https://auto.takeat.app/menu', 'auto.takeat.app'],
        ['http://localhost:5173/menu', 'localhost'],
        ['http://10.0.2.2:4173/', '10.0.2.2'],
        ['HTTPS://Backend.TAKEAT.app/path?q=1', 'backend.takeat.app'],
        ['mailto:x@y.com', null],
        ['intent://foo#Intent;end', null],
        ['about:blank', null],
        ['not a url', null],
    ])('%s → %s', (url, expected) => {
        expect(hostOf(url)).toBe(expected);
    });
});

describe('isAllowedUrl', () => {
    it.each([
        'https://auto.takeat.app/',
        'https://backend-gm.takeat.app/health',
        'https://takeat.app/x',
        'about:blank',
    ])('permite %s', (url) => {
        expect(isAllowedUrl(url, TOTEM_HOST)).toBe(true);
    });

    it('permite o host do webapp mesmo fora de takeat.app (dev 10.0.2.2)', () => {
        expect(isAllowedUrl('http://10.0.2.2:4173/', '10.0.2.2')).toBe(true);
    });

    // Preset `local` (adb reverse): o host ativo é `localhost` e a navegação
    // dentro dele tem que passar, senão a via local carrega e trava.
    it('permite localhost quando é o host do webapp (preset local)', () => {
        expect(isAllowedUrl('http://localhost:5173/menu', 'localhost')).toBe(
            true
        );
    });

    it.each([
        'https://google.com/',
        'https://eviltakeat.app/', // sufixo sem ponto não conta
        'https://takeat.app.evil.com/', // sufixo no meio não conta
        'mailto:suporte@takeat.app',
        'intent://scan#Intent;end',
        'tel:+5527999999999',
        'http://10.0.2.2:4173/', // host de dev NÃO liberado em prod
    ])('bloqueia %s', (url) => {
        expect(isAllowedUrl(url, TOTEM_HOST)).toBe(false);
    });
});
