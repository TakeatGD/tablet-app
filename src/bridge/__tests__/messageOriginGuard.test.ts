// ABOUTME: Testes da guarda de origem do onMessage — reusa a allowlist de
// navegação: host ativo (incl. dev local custom) e *.takeat.app passam,
// origem estranha é descartada com UMA linha de log, about:blank (boot
// frio) passa, e url ausente é fail-open COM contagem (WebView pode
// reportar getUrl() null / omitir o campo — ver react-native-webview 13.6.4).
import { createMessageOriginGuard } from '../messageOriginGuard';

const TOTEM_HOST = 'auto.takeat.app';

describe('createMessageOriginGuard', () => {
    it('url do host ativo → aceita sem log', () => {
        const log = jest.fn();
        const guard = createMessageOriginGuard(log);
        expect(guard('https://auto.takeat.app/menu', TOTEM_HOST)).toBe(true);
        expect(log).not.toHaveBeenCalled();
    });

    it('url *.takeat.app → aceita', () => {
        const guard = createMessageOriginGuard(jest.fn());
        expect(guard('https://backend-gm.takeat.app/x', TOTEM_HOST)).toBe(true);
    });

    it('host ativo custom (dev local http://localhost:4173) → aceita', () => {
        const guard = createMessageOriginGuard(jest.fn());
        // O host da activeUrl é permitido por construção na allowlist.
        expect(guard('http://localhost:4173/menu', 'localhost')).toBe(true);
        expect(guard('http://192.168.137.1:4173/', '192.168.137.1')).toBe(true);
    });

    it('about:blank (boot frio, marcador injetado cedo) → aceita', () => {
        const log = jest.fn();
        const guard = createMessageOriginGuard(log);
        expect(guard('about:blank', TOTEM_HOST)).toBe(true);
        expect(log).not.toHaveBeenCalled();
    });

    it('origem estranha → descarta com UMA linha de log', () => {
        const log = jest.fn();
        const guard = createMessageOriginGuard(log);
        expect(guard('https://evil.example.com/pwn', TOTEM_HOST)).toBe(false);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0][0]).toContain('evil.example.com');
    });

    it('url gigante no descarte é cortada no log (sem afogar o arquivo)', () => {
        const log = jest.fn();
        const guard = createMessageOriginGuard(log);
        guard(`https://evil.example.com/${'a'.repeat(5000)}`, TOTEM_HOST);
        expect(log.mock.calls[0][0].length).toBeLessThan(200);
    });

    it('sem url (campo ausente/null/vazio) → fail-open com log', () => {
        const log = jest.fn();
        const guard = createMessageOriginGuard(log);
        expect(guard(undefined, TOTEM_HOST)).toBe(true);
        expect(guard(null, TOTEM_HOST)).toBe(true);
        expect(guard('', TOTEM_HOST)).toBe(true);
        // 1ª ocorrência logada; as seguintes só a cada 100.
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0][0]).toContain('fail-open');
        expect(log.mock.calls[0][0]).toContain('total=1');
    });

    it('contagem do fail-open: loga a 1ª e depois a cada 100', () => {
        const log = jest.fn();
        const guard = createMessageOriginGuard(log);
        for (let i = 0; i < 250; i++) {
            guard(undefined, TOTEM_HOST);
        }
        expect(log).toHaveBeenCalledTimes(3); // 1, 100, 200
        expect(log.mock.calls[2][0]).toContain('total=200');
    });
});
