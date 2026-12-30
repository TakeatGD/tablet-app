#!/usr/bin/env node
// Publica o app-universal-release.apk em Devs › Atualizações do tablet
// (POST /admin/tablet/releases do api-garcom-digital) depois de conferir, na
// máquina de quem corta a release, o mesmo que o backend confere ao receber:
// pacote, versionCode e versionName do `aapt2 dump badging` (nada é digitado)
// e o certificado que assinou o APK — o backend recusa outro certificado, mas
// aqui a recusa vem antes do upload e com o diagnóstico do apksigner.
//
//   npm run release:publish -- --notes "o que muda"
//   npm run release:publish -- --apk caminho/app.apk --dry-run
//
// A versão publicada vale para TODOS os restaurantes com Tablet (não existe
// canário): valide o APK na bancada por adb antes de publicar.
//
// Opções: --apk <path> (default: saída do assembleProdRelease) · --notes <txt>
// · --backend <url> (default: produção; TABLET_BACKEND_URL) · --email <login do
// painel> (TABLET_RELEASE_EMAIL; senha pedida no terminal ou
// TABLET_RELEASE_PASSWORD) · --dry-run (confere tudo, não publica) · --yes
// (não pede confirmação). O login também pede, no terminal, o código de 6
// dígitos que chega por e-mail; sem terminal, use um token pronto:
// TABLET_RELEASE_TOKEN (JWT de funcionário tech/devs, os mesmos setores da aba
// Devs do internal-dashboard).
//
// Certificado esperado: TABLET_KEYSTORE_SHA256 (a fingerprint, como no secret
// do GitHub) ou, sem ela, lido do android/keystore.properties + keytool. Sem
// nenhum dos dois o script RECUSA publicar: um APK do debug.keystore na frota
// é armadilha de mão única (docs/release.md).
'use strict';

const crypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const REPO = path.resolve(__dirname, '..', '..');
const DEFAULT_APK = path.join(
    REPO,
    'android/app/build/outputs/apk/prod/release/app-prod-universal-release.apk'
);
const DEFAULT_BACKEND = 'https://backend-gm.takeat.app';
const EXPECTED_PACKAGE = 'com.takeat.tablet';
/** versionCode = rc × 1000 + ABI (build.gradle); o universal termina em 999. */
const UNIVERSAL_ABI_CODE = 999;
const REQUIRED_ABIS = ['arm64-v8a', 'armeabi-v7a'];
const VERSION_NAME_PATTERN = /^\d+\.\d+\.\d+(-rc\d+)?$/;
/** O que o build.gradle usa quando faltam -PversionName / -PversionCode. */
const GRADLE_DEFAULT_VERSION_NAME = '0.1.0';
const GRADLE_DEFAULT_VERSION_CODE = 1;
const NOTES_MAX = 500;

class PublishError extends Error {}

const die = (message) => {
    throw new PublishError(message);
};

// ---------------------------------------------------------------- argumentos

function parseArgs(argv) {
    const args = {
        apk: DEFAULT_APK,
        notes: '',
        backend: process.env.TABLET_BACKEND_URL || DEFAULT_BACKEND,
        email: process.env.TABLET_RELEASE_EMAIL || '',
        dryRun: false,
        yes: false,
        help: false,
    };
    const takesValue = {
        '--apk': 'apk',
        '--notes': 'notes',
        '--backend': 'backend',
        '--email': 'email',
    };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        const eq = arg.indexOf('=');
        const name = eq > 0 ? arg.slice(0, eq) : arg;
        if (name === '--restaurantes') {
            die(
                '--restaurantes não existe mais: toda versão publicada vale para ' +
                    'todos os restaurantes com Tablet (valide na bancada por adb antes)'
            );
        }
        if (name in takesValue) {
            const value = eq > 0 ? arg.slice(eq + 1) : argv[(i += 1)];
            if (value === undefined) {
                die(`${name} precisa de um valor`);
            }
            args[takesValue[name]] = value;
        } else if (arg === '--dry-run') {
            args.dryRun = true;
        } else if (arg === '--yes' || arg === '-y') {
            args.yes = true;
        } else if (arg === '--help' || arg === '-h') {
            args.help = true;
        } else {
            die(`opção desconhecida: ${arg}`);
        }
    }
    args.backend = args.backend.replace(/\/+$/, '');
    return args;
}

// --------------------------------------------------------------- SDK/tools

function readProperties(file) {
    const props = {};
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) {
            continue;
        }
        const eq = trimmed.indexOf('=');
        if (eq > 0) {
            props[trimmed.slice(0, eq).trim()] = trimmed
                .slice(eq + 1)
                .trim()
                .replace(/\\:/g, ':');
        }
    }
    return props;
}

function findSdkDir(env = process.env, repo = REPO) {
    for (const key of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) {
        if (env[key] && fs.existsSync(env[key])) {
            return env[key];
        }
    }
    const local = path.join(repo, 'android', 'local.properties');
    if (fs.existsSync(local)) {
        const { 'sdk.dir': sdkDir } = readProperties(local);
        if (sdkDir && fs.existsSync(sdkDir)) {
            return sdkDir;
        }
    }
    return null;
}

const compareVersions = (a, b) => {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
        const d = (pa[i] || 0) - (pb[i] || 0);
        if (d !== 0) {
            return d;
        }
    }
    return 0;
};

/** A build-tools mais nova que tenha aapt2 E apksigner (ou a pedida em
 *  ANDROID_BUILD_TOOLS). */
function pickBuildTools(sdkDir, preferred = null) {
    const base = path.join(sdkDir, 'build-tools');
    if (!fs.existsSync(base)) {
        return null;
    }
    const complete = (dir) =>
        ['aapt2', 'apksigner'].every((tool) =>
            fs.existsSync(path.join(base, dir, tool))
        );
    if (preferred) {
        return complete(preferred) ? path.join(base, preferred) : null;
    }
    const versions = fs
        .readdirSync(base)
        .filter((dir) => /^\d+(\.\d+)*$/.test(dir) && complete(dir))
        .sort(compareVersions);
    return versions.length > 0 ? path.join(base, versions.at(-1)) : null;
}

function run(cmd, args, options = {}) {
    try {
        return execFileSync(cmd, args, {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            maxBuffer: 16 * 1024 * 1024,
            ...options,
        });
    } catch (e) {
        const detail = (e.stderr || e.stdout || e.message || '').trim();
        die(`${path.basename(cmd)} falhou: ${detail}`);
    }
}

// ----------------------------------------------------------- APK: conferir

/** Saída do `aapt2 dump badging`. */
function parseBadging(text) {
    const attr = (line, name) => {
        const m = new RegExp(`\\b${name}='([^']*)'`).exec(line);
        return m ? m[1] : null;
    };
    const packageLine = text.split('\n').find((l) => l.startsWith('package:'));
    if (!packageLine) {
        die('aapt2 não achou a linha "package:" no APK');
    }
    const versionCode = Number(attr(packageLine, 'versionCode'));
    // build-tools ≤ 33 imprime sdkVersion; a 36 imprime minSdkVersion.
    const sdkOf = (...keys) => {
        for (const key of keys) {
            const m = new RegExp(`^${key}:'(\\d+)'`, 'm').exec(text);
            if (m) {
                return Number(m[1]);
            }
        }
        return null;
    };
    const nativeLine = /^native-code:(.*)$/m.exec(text);
    const nativeCode = nativeLine
        ? [...nativeLine[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
        : [];
    return {
        packageName: attr(packageLine, 'name'),
        versionCode: Number.isInteger(versionCode) ? versionCode : null,
        versionName: attr(packageLine, 'versionName'),
        minSdk: sdkOf('minSdkVersion', 'sdkVersion'),
        targetSdk: sdkOf('targetSdkVersion'),
        nativeCode,
    };
}

/** Saída do `apksigner verify --print-certs -v`. */
function parseCerts(text) {
    const lines = text.split('\n').map((l) => l.trim());
    const signers = {};
    for (const line of lines) {
        const dn = /^Signer #(\d+) certificate DN: (.*)$/.exec(line);
        if (dn) {
            signers[dn[1]] = { ...signers[dn[1]], dn: dn[2] };
        }
        const sha =
            /^Signer #(\d+) certificate SHA-256 digest: ([0-9a-f]+)$/i.exec(
                line
            );
        if (sha) {
            signers[sha[1]] = {
                ...signers[sha[1]],
                sha256: sha[2].toLowerCase(),
            };
        }
    }
    return {
        verifies: lines.includes('Verifies'),
        signers: Object.keys(signers)
            .sort()
            .map((k) => signers[k]),
    };
}

/** "20:4F:…" (keytool) ou "204f…" (apksigner/secret) → hex minúsculo. */
function normalizeFingerprint(value) {
    const hex = String(value ?? '')
        .replace(/^SHA-?256:\s*/i, '')
        .replace(/[:\s]/g, '')
        .toLowerCase();
    return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
}

/** Linha "SHA256: AA:BB:…" do `keytool -list -v`. */
function parseKeytoolFingerprint(text) {
    const m = /^\s*SHA256:\s*([0-9A-Fa-f:]{95})\s*$/m.exec(text);
    return m ? normalizeFingerprint(m[1]) : null;
}

/** Tudo que precisa bater antes de subir; devolve a lista de recusas. */
function validateApk({ badging, certs, expectedSha256 }) {
    const errors = [];
    if (badging.packageName !== EXPECTED_PACKAGE) {
        errors.push(
            `pacote ${badging.packageName}: só ${EXPECTED_PACKAGE} vai para a frota ` +
                '(APK do flavor dev?)'
        );
    }
    if (badging.versionCode === null || badging.versionCode < 1) {
        errors.push('versionCode ilegível no manifesto');
    } else if (badging.versionCode % 1000 !== UNIVERSAL_ABI_CODE) {
        errors.push(
            `versionCode ${badging.versionCode} não é do APK universal ` +
                `(termina em ${UNIVERSAL_ABI_CODE}): envie o app-prod-universal-release.apk`
        );
    } else if (
        badging.versionCode ===
        GRADLE_DEFAULT_VERSION_CODE * 1000 + UNIVERSAL_ABI_CODE
    ) {
        errors.push(
            `versionCode ${badging.versionCode} é o default do gradle (${GRADLE_DEFAULT_VERSION_CODE}): ` +
                'faltou -PversionCode=<rc> no build'
        );
    }
    if (
        !badging.versionName ||
        !VERSION_NAME_PATTERN.test(badging.versionName)
    ) {
        errors.push(
            `versionName "${badging.versionName}" fora do formato 1.2.3 ou 1.2.3-rcN`
        );
    } else if (badging.versionName === GRADLE_DEFAULT_VERSION_NAME) {
        errors.push(
            `versionName ${GRADLE_DEFAULT_VERSION_NAME} é o default do gradle: ` +
                'faltou -PversionName=<versão> no build'
        );
    }
    const missingAbis = REQUIRED_ABIS.filter(
        (abi) => !badging.nativeCode.includes(abi)
    );
    if (missingAbis.length > 0) {
        errors.push(
            `APK sem as ABIs ${missingAbis.join(', ')}: não é o universal ` +
                `(tem: ${badging.nativeCode.join(', ') || 'nenhuma'})`
        );
    }
    if (!certs.verifies) {
        errors.push('apksigner não verificou a assinatura do APK');
    }
    if (certs.signers.length !== 1) {
        errors.push(`APK com ${certs.signers.length} signatários (esperado 1)`);
    }
    const signer = certs.signers[0];
    if (signer && /CN=Android Debug/i.test(signer.dn || '')) {
        errors.push(
            'APK assinado com o debug.keystore (CN=Android Debug): ' +
                'rode o assembleProdRelease com -PrequireReleaseKeystore'
        );
    }
    if (!expectedSha256) {
        errors.push(
            'certificado esperado desconhecido: defina TABLET_KEYSTORE_SHA256 ' +
                'ou tenha android/keystore.properties + keytool'
        );
    } else if (signer && signer.sha256 !== expectedSha256) {
        errors.push(
            `certificado do APK (${signer.sha256}) não é o do keystore do tablet ` +
                `(${expectedSha256}): a frota recusaria com INSTALL_FAILED_UPDATE_INCOMPATIBLE`
        );
    }
    return errors;
}

function sha256File(file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        fs.createReadStream(file)
            .on('data', (chunk) => hash.update(chunk))
            .on('error', reject)
            .on('end', () => resolve(hash.digest('hex')));
    });
}

/** Fingerprint do certificado do tablet.keystore via keytool (senha só por
 *  env, nunca na linha de comando). */
function keystoreFingerprint(repo = REPO, env = process.env) {
    if (env.TABLET_KEYSTORE_SHA256) {
        const fromEnv = normalizeFingerprint(env.TABLET_KEYSTORE_SHA256);
        if (!fromEnv) {
            die(
                'TABLET_KEYSTORE_SHA256 inválida: esperado o SHA-256 do certificado ' +
                    '(64 hex, com ou sem ":")'
            );
        }
        return { sha256: fromEnv, source: 'TABLET_KEYSTORE_SHA256' };
    }
    const propsFile = path.join(repo, 'android', 'keystore.properties');
    if (!fs.existsSync(propsFile)) {
        return { sha256: null, source: null };
    }
    const props = readProperties(propsFile);
    const storeFile = path.isAbsolute(props.storeFile || '')
        ? props.storeFile
        : path.join(
              repo,
              'android',
              'app',
              props.storeFile || 'tablet.keystore'
          );
    if (!fs.existsSync(storeFile)) {
        die(`keystore.properties aponta para ${storeFile}, que não existe`);
    }
    const out = run(
        'keytool',
        [
            '-list',
            '-v',
            '-keystore',
            storeFile,
            '-alias',
            props.keyAlias || 'tablet',
            '-storepass:env',
            'TABLET_PUBLISH_STOREPASS',
        ],
        { env: { ...env, TABLET_PUBLISH_STOREPASS: props.storePassword || '' } }
    );
    const sha256 = parseKeytoolFingerprint(out);
    if (!sha256) {
        die('keytool não devolveu a fingerprint SHA256 do certificado');
    }
    return { sha256, source: path.relative(repo, storeFile) };
}

// --------------------------------------------------------------- backend

async function readJson(res) {
    const text = await res.text();
    try {
        return text ? JSON.parse(text) : {};
    } catch {
        return { message: text.slice(0, 300) };
    }
}

const backendMessage = (body, fallback) =>
    [body?.message, body?.error, body?.msg].find(
        (v) => typeof v === 'string' && v.trim()
    ) || fallback;

async function postSession(url, payload) {
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
    });
    return { res, body: await readJson(res) };
}

/** Senha certa não basta: o backend manda um código por e-mail e só devolve o
 *  token quando ele é confirmado. Código errado pergunta de novo; quem conta as
 *  tentativas e a validade é o backend. */
async function login(backend, email, password, askCode = askLoginCode) {
    const url = `${backend}/public/sessions/employees`;
    let { res, body } = await postSession(url, { email, password });
    if (res.ok && body.code_required) {
        const { challenge, email: sentTo } = body;
        do {
            const code = await askCode(sentTo);
            ({ res, body } = await postSession(`${url}/verify-code`, {
                challenge,
                code,
            }));
            if (body.errorType === 'invalid_login_code') {
                console.log(backendMessage(body, 'Código incorreto'));
            }
        } while (body.errorType === 'invalid_login_code');
    }
    if (!res.ok || typeof body.token !== 'string') {
        die(
            `login falhou (${res.status}): ${backendMessage(body, 'sem detalhe')}`
        );
    }
    return body.token;
}

async function publish({ backend, token, apk, notes }) {
    const form = new FormData();
    if (notes) {
        form.append('notes', notes);
    }
    form.append(
        'apk',
        await fs.openAsBlob(apk, {
            type: 'application/vnd.android.package-archive',
        }),
        path.basename(apk)
    );

    const res = await fetch(`${backend}/admin/tablet/releases`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: form,
    });
    const body = await readJson(res);
    if (!res.ok) {
        const hint =
            res.status === 401
                ? ' (TABLET_RELEASE_TOKEN vencido? rode sem a env para logar com e-mail/senha)'
                : res.status === 403
                  ? ' (token de funcionário fora dos setores tech/devs?)'
                  : res.status === 409
                    ? ' (versionCode já publicado ou publicação concorrente)'
                    : '';
        die(
            `backend respondeu ${res.status}${hint}: ${backendMessage(body, 'sem detalhe')}`
        );
    }
    if (!body.release || typeof body.release.versionCode !== 'number') {
        die('resposta do backend fora do contrato (sem release.versionCode)');
    }
    return body;
}

// ------------------------------------------------------------- LEIAME

function buildLeiameEntry({
    release,
    activeVersionCode,
    certSha256,
    backend,
    commit,
    apk,
}) {
    return [
        `## ${release.versionName} (${release.versionCode}) — publicada em ${release.publishedAt}`,
        '',
        `- APK: \`${path.basename(apk)}\` (${(release.size / 1024 / 1024).toFixed(1)} MB)`,
        `- sha256: \`${release.sha256}\``,
        `- certificado (SHA-256): \`${certSha256}\``,
        `- commit: ${commit || '(fora do git)'}`,
        `- backend: ${backend}`,
        `- ativa: ${activeVersionCode === release.versionCode ? 'sim' : `não (ativa = ${activeVersionCode})`}`,
        `- publicada por: ${release.publishedBy || '—'}`,
        `- notas: ${release.notes || '—'}`,
        '',
    ].join('\n');
}

/** Registro durável das publicações: versionado em docs/, não na pasta de
 *  build (que o `gradlew clean` apaga). Quem publica commita o arquivo. */
const LEIAME_FILE = path.join(REPO, 'docs', 'releases-publicadas.md');

function appendLeiame(entry, file = LEIAME_FILE) {
    const header = fs.existsSync(file)
        ? ''
        : '# Releases publicadas do tablet\n\nGerado por `npm run release:publish` (tools/release/publish.js); commitar junto da release.\n\n';
    fs.appendFileSync(file, `${header}${entry}\n`);
    return file;
}

// ---------------------------------------------------------------- prompts

function ask(question) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
        });
        rl.question(question, (answer) => {
            rl.close();
            resolve(answer);
        });
    });
}

/** Código de 6 dígitos que o backend mandou para `sentTo` (e-mail mascarado). */
async function askLoginCode(sentTo) {
    if (!process.stdin.isTTY) {
        die(
            'o login pede um código enviado por e-mail e não há terminal ' +
                'interativo para digitá-lo: defina TABLET_RELEASE_TOKEN'
        );
    }
    for (;;) {
        const answer = await ask(`código enviado para ${sentTo}: `);
        const code = answer.replace(/\s/g, '');
        if (/^\d{6}$/.test(code)) {
            return code;
        }
        console.log('o código tem 6 dígitos');
    }
}

/** Senha sem eco: stdin em raw mode, byte a byte (Enter termina, Backspace
 *  apaga, Ctrl-C aborta). Sem TTY não há como esconder: exige a env. */
function askSecret(question) {
    if (!process.stdin.isTTY) {
        die(
            'sem terminal interativo para pedir a senha: defina ' +
                'TABLET_RELEASE_PASSWORD ou TABLET_RELEASE_TOKEN'
        );
    }
    return new Promise((resolve) => {
        const { stdin, stdout } = process;
        let buffer = '';
        stdout.write(question);
        stdin.setRawMode(true);
        stdin.resume();
        stdin.setEncoding('utf8');
        const onData = (chunk) => {
            for (const ch of chunk) {
                if (ch === '\u0003') {
                    stdin.setRawMode(false);
                    stdout.write('\n');
                    process.exit(1);
                }
                if (ch === '\r' || ch === '\n') {
                    stdin.setRawMode(false);
                    stdin.pause();
                    stdin.off('data', onData);
                    stdout.write('\n');
                    resolve(buffer);
                    return;
                }
                if (ch === '\u007f' || ch === '\b') {
                    buffer = buffer.slice(0, -1);
                } else {
                    buffer += ch;
                }
            }
        };
        stdin.on('data', onData);
    });
}

function gitCommit(repo = REPO) {
    try {
        const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
            cwd: repo,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
        const dirty = execFileSync('git', ['status', '--porcelain'], {
            cwd: repo,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
        return dirty ? `${sha} (árvore suja)` : sha;
    } catch {
        return null;
    }
}

// ------------------------------------------------------------------ main

const USAGE = `uso: npm run release:publish -- [--apk <path>] [--notes <texto>]
                                    [--backend <url>] [--email <login>] [--dry-run] [--yes]
Confere pacote/versionCode/versionName/ABIs (aapt2) e o certificado (apksigner ×
keystore do tablet) do app-prod-universal-release.apk e publica em
Devs › Atualizações do tablet, para TODOS os restaurantes com Tablet (sem canário:
valide na bancada por adb antes). Detalhes no cabeçalho de tools/release/publish.js.`;

async function main(argv) {
    const args = parseArgs(argv);
    if (args.help) {
        console.log(USAGE);
        return 0;
    }
    const log = (msg) => console.log(msg);

    const apk = path.resolve(args.apk);
    if (!fs.existsSync(apk)) {
        die(
            `APK não encontrado: ${apk}\n` +
                'gere com: cd android && ./gradlew assembleProdRelease -PrequireReleaseKeystore ' +
                '-PversionName=<x.y.z-rcN> -PversionCode=<N>'
        );
    }
    const notes = args.notes.trim();
    if (notes.length > NOTES_MAX) {
        die(`--notes aceita no máximo ${NOTES_MAX} caracteres`);
    }

    const sdkDir = findSdkDir();
    if (!sdkDir) {
        die(
            'SDK do Android não encontrado: defina ANDROID_HOME ou android/local.properties'
        );
    }
    const buildTools = pickBuildTools(
        sdkDir,
        process.env.ANDROID_BUILD_TOOLS || null
    );
    if (!buildTools) {
        die(
            `nenhuma build-tools com aapt2 + apksigner em ${sdkDir}/build-tools`
        );
    }
    log(`build-tools: ${buildTools}`);

    const badging = parseBadging(
        run(path.join(buildTools, 'aapt2'), ['dump', 'badging', apk])
    );
    const certs = parseCerts(
        run(path.join(buildTools, 'apksigner'), [
            'verify',
            '--print-certs',
            '-v',
            apk,
        ])
    );
    const expected = keystoreFingerprint();
    const sha256 = await sha256File(apk);
    const size = fs.statSync(apk).size;

    log('');
    log(`APK:          ${apk}`);
    log(`pacote:       ${badging.packageName}`);
    log(
        `versão:       ${badging.versionName} (versionCode ${badging.versionCode})`
    );
    log(`SDK:          min ${badging.minSdk} · target ${badging.targetSdk}`);
    log(`ABIs:         ${badging.nativeCode.join(', ') || '(nenhuma)'}`);
    log(`tamanho:      ${(size / 1024 / 1024).toFixed(1)} MB`);
    log(`sha256:       ${sha256}`);
    log(`assinatura:   ${certs.signers[0]?.dn || '(sem signatário)'}`);
    log(`certificado:  ${certs.signers[0]?.sha256 || '—'}`);
    log(
        `esperado:     ${expected.sha256 || '—'} (${expected.source || 'desconhecido'})`
    );
    log(`backend:      ${args.backend}`);
    log('liberada p/:  todos os restaurantes com Tablet');
    log(`notas:        ${notes || '—'}`);

    const errors = validateApk({
        badging,
        certs,
        expectedSha256: expected.sha256,
    });
    if (errors.length > 0) {
        log('');
        log('RECUSADO:');
        for (const error of errors) {
            log(`  - ${error}`);
        }
        return 2;
    }
    log('');
    log('conferência OK: universal, assinado com o certificado do tablet.');

    if (args.dryRun) {
        log('--dry-run: nada publicado.');
        return 0;
    }

    if (!args.yes) {
        const answer = await ask(
            `Publicar ${badging.versionName} (${badging.versionCode}) como versão ATIVA para toda a frota em ${args.backend}? [s/N] `
        );
        if (!/^s(im)?$/i.test(answer.trim())) {
            log('cancelado.');
            return 1;
        }
    }

    let token = process.env.TABLET_RELEASE_TOKEN || '';
    if (!token) {
        const email = args.email || (await ask('e-mail do painel interno: '));
        const password =
            process.env.TABLET_RELEASE_PASSWORD || (await askSecret('senha: '));
        token = await login(args.backend, email.trim(), password);
    }

    log('enviando…');
    const body = await publish({
        backend: args.backend,
        token,
        apk,
        notes,
    });
    const { release } = body;
    const activeVersionCode = body.activeVersionCode ?? release.versionCode;
    if (
        release.sha256 !== sha256 ||
        release.versionCode !== badging.versionCode
    ) {
        die(
            `o backend gravou sha256 ${release.sha256} / versionCode ${release.versionCode}, ` +
                `diferente do APK local (${sha256} / ${badging.versionCode}): confira no painel antes de liberar`
        );
    }

    const entry = buildLeiameEntry({
        release,
        activeVersionCode,
        certSha256: certs.signers[0].sha256,
        backend: args.backend,
        commit: gitCommit(),
        apk,
    });
    const leiame = appendLeiame(entry);
    log('');
    log(entry);
    log(`publicada e ativa. Registro em ${leiame} — commite o arquivo.`);
    return 0;
}

module.exports = {
    DEFAULT_APK,
    DEFAULT_BACKEND,
    EXPECTED_PACKAGE,
    LEIAME_FILE,
    appendLeiame,
    PublishError,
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
    readProperties,
    validateApk,
};

if (require.main === module) {
    main(process.argv.slice(2)).then(
        (code) => process.exit(code),
        (e) => {
            console.error(
                e instanceof PublishError ? `erro: ${e.message}` : e?.stack || e
            );
            process.exit(e instanceof PublishError ? 2 : 1);
        }
    );
}
