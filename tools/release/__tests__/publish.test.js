// Testa as conferências puras do tools/release/publish.js: o que é lido do
// aapt2/apksigner/keytool e o que recusa um APK antes de subir.
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    buildLeiameEntry,
    compareVersions,
    findSdkDir,
    keystoreFingerprint,
    login,
    normalizeFingerprint,
    parseArgs,
    parseBadging,
    parseCerts,
    parseKeytoolFingerprint,
    pickBuildTools,
    validateApk,
    appendLeiame,
} = require('../publish');

const BADGING_RC16 = [
    "package: name='com.takeat.tablet' versionCode='16999' versionName='0.1.0-rc16' platformBuildVersionName='13' platformBuildVersionCode='33' compileSdkVersion='33' compileSdkVersionCodename='13'",
    "sdkVersion:'22'",
    "targetSdkVersion:'33'",
    "application-label:'Takeat Tablet'",
    "native-code: 'arm64-v8a' 'armeabi-v7a'",
    '',
].join('\n');

const CERTS_RELEASE = [
    'Verifies',
    'Verified using v1 scheme (JAR signing): true',
    'Verified using v2 scheme (APK Signature Scheme v2): true',
    'Number of signers: 1',
    'Signer #1 certificate DN: CN=Takeat Tablet, O=TAKEAT TECNOLOGIA LTDA, C=BR',
    'Signer #1 certificate SHA-256 digest: 204f32e7d2e7f68ae1923b9657d0fb283df0015d58340c30703031e1704d75ac',
    'Signer #1 certificate SHA-1 digest: 3a575334fa2301836ae3bce915051af5893b2118',
    '',
].join('\n');

const CERT_SHA =
    '204f32e7d2e7f68ae1923b9657d0fb283df0015d58340c30703031e1704d75ac';

const KEYTOOL = [
    'Alias name: tablet',
    'Owner: CN=Takeat Tablet, O=TAKEAT TECNOLOGIA LTDA, C=BR',
    'Certificate fingerprints:',
    '\t SHA1: 3A:57:53:34:FA:23:01:83:6A:E3:BC:E9:15:05:1A:F5:89:3B:21:18',
    '\t SHA256: 20:4F:32:E7:D2:E7:F6:8A:E1:92:3B:96:57:D0:FB:28:3D:F0:01:5D:58:34:0C:30:70:30:31:E1:70:4D:75:AC',
    '',
].join('\n');

const okInput = () => ({
    badging: parseBadging(BADGING_RC16),
    certs: parseCerts(CERTS_RELEASE),
    expectedSha256: CERT_SHA,
});

describe('parseBadging', () => {
    it('lê pacote, versão, SDKs e ABIs do aapt2 dump badging', () => {
        expect(parseBadging(BADGING_RC16)).toEqual({
            packageName: 'com.takeat.tablet',
            versionCode: 16999,
            versionName: '0.1.0-rc16',
            minSdk: 22,
            targetSdk: 33,
            nativeCode: ['arm64-v8a', 'armeabi-v7a'],
        });
    });

    it('aceita o minSdkVersion das build-tools novas', () => {
        expect(
            parseBadging(
                BADGING_RC16.replace("sdkVersion:'22'", "minSdkVersion:'22'")
            ).minSdk
        ).toBe(22);
    });

    it('recusa saída sem a linha package', () => {
        expect(() => parseBadging("sdkVersion:'22'\n")).toThrow(/package/);
    });
});

describe('parseCerts / fingerprints', () => {
    it('lê o veredito e o signatário do apksigner', () => {
        expect(parseCerts(CERTS_RELEASE)).toEqual({
            verifies: true,
            signers: [
                {
                    dn: 'CN=Takeat Tablet, O=TAKEAT TECNOLOGIA LTDA, C=BR',
                    sha256: CERT_SHA,
                },
            ],
        });
    });

    it('normaliza a fingerprint do keytool e do secret para o mesmo hex', () => {
        expect(parseKeytoolFingerprint(KEYTOOL)).toBe(CERT_SHA);
        expect(
            normalizeFingerprint(
                'SHA256: 20:4F:32:E7:D2:E7:F6:8A:E1:92:3B:96:57:D0:FB:28:3D:F0:01:5D:58:34:0C:30:70:30:31:E1:70:4D:75:AC'
            )
        ).toBe(CERT_SHA);
        expect(normalizeFingerprint(CERT_SHA.toUpperCase())).toBe(CERT_SHA);
        expect(normalizeFingerprint('abc')).toBeNull();
        expect(normalizeFingerprint(undefined)).toBeNull();
    });
});

describe('validateApk', () => {
    it('aceita o universal rc16 assinado com o certificado do tablet', () => {
        expect(validateApk(okInput())).toEqual([]);
    });

    it('recusa o flavor dev', () => {
        const input = okInput();
        input.badging.packageName = 'com.takeat.tablet.dev';
        expect(validateApk(input).join('\n')).toMatch(
            /com\.takeat\.tablet\.dev/
        );
    });

    it('recusa o split por ABI (versionCode 16003)', () => {
        const input = okInput();
        input.badging.versionCode = 16003;
        input.badging.nativeCode = ['arm64-v8a'];
        const errors = validateApk(input).join('\n');
        expect(errors).toMatch(/não é do APK universal/);
        expect(errors).toMatch(/sem as ABIs armeabi-v7a/);
    });

    it('recusa o build sem -PversionName/-PversionCode (defaults do gradle)', () => {
        const input = okInput();
        input.badging.versionName = '0.1.0';
        input.badging.versionCode = 1999;
        const errors = validateApk(input).join('\n');
        expect(errors).toMatch(/faltou -PversionName/);
        expect(errors).toMatch(/faltou -PversionCode/);
    });

    it('recusa versionName fora do padrão', () => {
        const input = okInput();
        input.badging.versionName = 'rc16';
        expect(validateApk(input).join('\n')).toMatch(/fora do formato/);
    });

    it('recusa o debug.keystore e qualquer outro certificado', () => {
        const debug = okInput();
        debug.certs = parseCerts(
            CERTS_RELEASE.replace(
                'CN=Takeat Tablet, O=TAKEAT TECNOLOGIA LTDA, C=BR',
                'CN=Android Debug, O=Android, C=US'
            ).replace(CERT_SHA, 'f'.repeat(64))
        );
        const errors = validateApk(debug).join('\n');
        expect(errors).toMatch(/debug\.keystore/);
        expect(errors).toMatch(/INSTALL_FAILED_UPDATE_INCOMPATIBLE/);
    });

    it('recusa publicar sem saber o certificado esperado', () => {
        const input = okInput();
        input.expectedSha256 = null;
        expect(validateApk(input).join('\n')).toMatch(/TABLET_KEYSTORE_SHA256/);
    });

    it('recusa APK que o apksigner não verificou ou com mais de um signatário', () => {
        const input = okInput();
        input.certs = parseCerts(
            `DOES NOT VERIFY\n${CERTS_RELEASE.replace('Verifies\n', '')}Signer #2 certificate DN: CN=X\nSigner #2 certificate SHA-256 digest: ${'a'.repeat(64)}\n`
        );
        const errors = validateApk(input).join('\n');
        expect(errors).toMatch(/não verificou/);
        expect(errors).toMatch(/2 signatários/);
    });
});

describe('parseArgs', () => {
    it('lê as opções nas duas grafias e normaliza o backend', () => {
        const args = parseArgs([
            '--apk=x.apk',
            '--notes',
            'muda tudo',
            '--backend',
            'https://b/',
            '--dry-run',
            '-y',
        ]);
        expect(args).toMatchObject({
            apk: 'x.apk',
            notes: 'muda tudo',
            backend: 'https://b',
            dryRun: true,
            yes: true,
        });
        expect(args).not.toHaveProperty('restaurantes');
        expect(() => parseArgs(['--foo'])).toThrow(/desconhecida/);
        expect(() => parseArgs(['--notes'])).toThrow(/precisa de um valor/);
    });

    it('--restaurantes é erro de uso: não existe mais canário', () => {
        for (const argv of [
            ['--restaurantes', '192772'],
            ['--restaurantes=192772'],
            ['--notes', 'x', '--restaurantes', ''],
        ]) {
            expect(() => parseArgs(argv)).toThrow(
                /--restaurantes não existe mais.*todos os restaurantes/
            );
        }
    });
});

describe('SDK e build-tools', () => {
    let tmp;
    beforeEach(() => {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-test-'));
    });
    afterEach(() => {
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    const mkBuildTools = (version, tools) => {
        const dir = path.join(tmp, 'build-tools', version);
        fs.mkdirSync(dir, { recursive: true });
        for (const tool of tools) {
            fs.writeFileSync(path.join(dir, tool), '');
        }
    };

    it('escolhe a build-tools mais nova que tenha aapt2 e apksigner', () => {
        mkBuildTools('30.0.3', ['aapt2', 'apksigner']);
        mkBuildTools('33.0.0', ['aapt2', 'apksigner']);
        mkBuildTools('36.0.0', ['aapt2']);
        expect(pickBuildTools(tmp)).toBe(
            path.join(tmp, 'build-tools', '33.0.0')
        );
        expect(pickBuildTools(tmp, '30.0.3')).toBe(
            path.join(tmp, 'build-tools', '30.0.3')
        );
        expect(pickBuildTools(tmp, '36.0.0')).toBeNull();
        expect(compareVersions('33.0.0', '9.0.0')).toBeGreaterThan(0);
    });

    it('acha o SDK pelo env ou pelo local.properties', () => {
        expect(findSdkDir({ ANDROID_HOME: tmp }, tmp)).toBe(tmp);
        fs.mkdirSync(path.join(tmp, 'android'), { recursive: true });
        fs.writeFileSync(
            path.join(tmp, 'android', 'local.properties'),
            `# gerado\nsdk.dir=${tmp.replace(/:/g, '\\:')}\n`
        );
        expect(findSdkDir({}, tmp)).toBe(tmp);
        expect(
            findSdkDir(
                { ANDROID_HOME: path.join(tmp, 'nope') },
                path.join(tmp, 'x')
            )
        ).toBeNull();
    });
});

describe('keystoreFingerprint', () => {
    it('recusa TABLET_KEYSTORE_SHA256 que não é um SHA-256', () => {
        expect(() =>
            keystoreFingerprint('/nao/existe', {
                TABLET_KEYSTORE_SHA256:
                    '3A:57:53:34:FA:23:01:83:6A:E3:BC:E9:15:05:1A:F5:89:3B:21:18',
            })
        ).toThrow(/TABLET_KEYSTORE_SHA256 inválida/);
        expect(
            keystoreFingerprint('/nao/existe', {
                TABLET_KEYSTORE_SHA256: CERT_SHA,
            })
        ).toEqual({
            sha256: CERT_SHA,
            source: 'TABLET_KEYSTORE_SHA256',
        });
        expect(keystoreFingerprint('/nao/existe', {})).toEqual({
            sha256: null,
            source: null,
        });
    });
});

describe('buildLeiameEntry', () => {
    it('registra versão, hashes, certificado e ativa, sem lista de restaurantes', () => {
        const entry = buildLeiameEntry({
            release: {
                versionName: '0.1.0-rc16',
                versionCode: 16999,
                sha256: 'a'.repeat(64),
                size: 30 * 1024 * 1024,
                publishedAt: '2026-10-27T12:00:00.000Z',
                publishedBy: 'Fulano',
                notes: 'driver gertec',
            },
            activeVersionCode: 16999,
            certSha256: CERT_SHA,
            backend: 'https://backend-gm.takeat.app',
            commit: '6432c69',
            apk: '/x/app-prod-universal-release.apk',
        });
        expect(entry).toContain(
            '## 0.1.0-rc16 (16999) — publicada em 2026-10-27T12:00:00.000Z'
        );
        expect(entry).toContain(
            '- APK: `app-prod-universal-release.apk` (30.0 MB)'
        );
        expect(entry).toContain(`- certificado (SHA-256): \`${CERT_SHA}\``);
        expect(entry).toContain('- ativa: sim');
        expect(entry).not.toContain('liberada para');
        expect(entry).not.toContain('canário');
        expect(entry).toContain('- publicada por: Fulano');
    });
});

describe('appendLeiame', () => {
    it('grava em docs/releases-publicadas.md com cabeçalho só na primeira vez', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leiame-'));
        const file = path.join(dir, 'releases-publicadas.md');
        appendLeiame('## a\n', file);
        appendLeiame('## b\n', file);
        const text = fs.readFileSync(file, 'utf8');
        expect(text.startsWith('# Releases publicadas do tablet')).toBe(true);
        expect(text.match(/^# Releases/gm)).toHaveLength(1);
        expect(text).toContain('## a');
        expect(text).toContain('## b');
    });
});

describe('login', () => {
    const URL = 'https://backend.test/public/sessions/employees';
    const CHALLENGE = {
        code_required: true,
        challenge: 'desafio',
        email: 'an***@takeat.app',
        expires_in: 600,
    };
    const respond = (status, body) =>
        new Response(JSON.stringify(body), { status });
    const signIn = (askCode) =>
        login('https://backend.test', 'ana@takeat.app', 'senha', askCode);
    const requests = () =>
        global.fetch.mock.calls.map(([url, init]) => [
            url,
            JSON.parse(init.body),
        ]);

    beforeEach(() => {
        jest.spyOn(global, 'fetch');
        jest.spyOn(console, 'log').mockImplementation(() => {});
    });
    afterEach(() => jest.restoreAllMocks());

    test('confirma o código do e-mail e devolve o token', async () => {
        global.fetch
            .mockResolvedValueOnce(respond(200, CHALLENGE))
            .mockResolvedValueOnce(respond(200, { token: 'jwt' }));
        const askCode = jest.fn().mockResolvedValue('123456');

        await expect(signIn(askCode)).resolves.toBe('jwt');
        expect(askCode).toHaveBeenCalledWith('an***@takeat.app');
        expect(requests()).toEqual([
            [URL, { email: 'ana@takeat.app', password: 'senha' }],
            [`${URL}/verify-code`, { challenge: 'desafio', code: '123456' }],
        ]);
    });

    test('código errado pergunta de novo com o mesmo desafio', async () => {
        global.fetch
            .mockResolvedValueOnce(respond(200, CHALLENGE))
            .mockResolvedValueOnce(
                respond(400, {
                    message: 'Código incorreto',
                    errorType: 'invalid_login_code',
                })
            )
            .mockResolvedValueOnce(respond(200, { token: 'jwt' }));
        const askCode = jest
            .fn()
            .mockResolvedValueOnce('000000')
            .mockResolvedValueOnce('123456');

        await expect(signIn(askCode)).resolves.toBe('jwt');
        expect(requests()[2]).toEqual([
            `${URL}/verify-code`,
            { challenge: 'desafio', code: '123456' },
        ]);
    });

    test('código expirado encerra com a mensagem do backend', async () => {
        global.fetch
            .mockResolvedValueOnce(respond(200, CHALLENGE))
            .mockResolvedValueOnce(
                respond(400, {
                    message: 'Código expirado.',
                    errorType: 'login_code_expired',
                })
            );
        const askCode = jest.fn().mockResolvedValue('123456');

        await expect(signIn(askCode)).rejects.toThrow(
            'login falhou (400): Código expirado.'
        );
        expect(askCode).toHaveBeenCalledTimes(1);
    });

    test('senha errada não pede código', async () => {
        global.fetch.mockResolvedValueOnce(
            respond(401, { message: 'Senha incorreta' })
        );
        const askCode = jest.fn();

        await expect(signIn(askCode)).rejects.toThrow(
            'login falhou (401): Senha incorreta'
        );
        expect(askCode).not.toHaveBeenCalled();
    });

    test('backend sem o código ligado devolve o token direto', async () => {
        global.fetch.mockResolvedValueOnce(respond(200, { token: 'jwt' }));

        await expect(signIn(jest.fn())).resolves.toBe('jwt');
    });

    test('sem terminal interativo manda usar o token pronto', async () => {
        const { isTTY } = process.stdin;
        process.stdin.isTTY = false;
        global.fetch.mockResolvedValueOnce(respond(200, CHALLENGE));
        try {
            await expect(signIn()).rejects.toThrow('TABLET_RELEASE_TOKEN');
        } finally {
            process.stdin.isTTY = isTTY;
        }
    });
});
