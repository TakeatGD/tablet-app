import { maskRemoteText, REMOTE_TEXT_MAX } from '../remoteLog';

describe('maskRemoteText', () => {
    it('mascara sequências de 5+ dígitos e preserva códigos curtos', () => {
        expect(maskRemoteText('219 - Nao existe conf.')).toBe(
            '219 - Nao existe conf.'
        );
        expect(maskRemoteText('CPF 12345678901 tel 27999998888')).toBe(
            'CPF ########### tel ###########'
        );
        expect(maskRemoteText('1234 12345')).toBe('1234 #####');
    });

    it('mascara antes de cortar (rabo de número no limite não escapa)', () => {
        const text = `${'a'.repeat(REMOTE_TEXT_MAX - 3)}123456789`;
        const out = maskRemoteText(text);
        expect(out).toHaveLength(REMOTE_TEXT_MAX);
        expect(out.endsWith('###')).toBe(true);
    });

    it('ausente vira string vazia', () => {
        expect(maskRemoteText(undefined)).toBe('');
        expect(maskRemoteText(null)).toBe('');
    });
});
