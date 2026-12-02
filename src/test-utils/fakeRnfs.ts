// ABOUTME: Fake dirigível de react-native-fs (Fase 0, F1) — Map path→conteúdo
// com injeção de falha (`failNext`, `diskFull`). É a fixture mais
// compartilhada do repo: desbloqueia os catches de I/O (jobStore/journal/
// archive/fsUtil/fileLogger/recovery). Passe `harness.rnfs` no
// `jest.mock('react-native-fs', () => harness.rnfs)`.

export type RnfsOp =
    | 'mkdir'
    | 'writeFile'
    | 'appendFile'
    | 'readFile'
    | 'exists'
    | 'unlink'
    | 'moveFile'
    | 'readDir'
    | 'stat'
    | 'read';

interface RnfsDirEntry {
    path: string;
    name: string;
    size: number;
    isFile: () => boolean;
    isDirectory: () => boolean;
}

export interface FakeRnfs {
    DocumentDirectoryPath: string;
    mkdir: jest.Mock;
    writeFile: jest.Mock;
    appendFile: jest.Mock;
    readFile: jest.Mock;
    exists: jest.Mock;
    unlink: jest.Mock;
    moveFile: jest.Mock;
    readDir: jest.Mock;
    stat: jest.Mock;
    read: jest.Mock;
}

export interface FakeRnfsHarness {
    /** Objeto a passar pro jest.mock('react-native-fs', () => harness.rnfs). */
    rnfs: FakeRnfs;
    /** Disco em memória (path absoluto → conteúdo). Inspecionável no teste. */
    files: Map<string, string>;
    /** Limpa disco + falhas pendentes + modo disco-cheio. */
    reset(): void;
    /** Próxima chamada de `op` rejeita (one-shot). */
    failNext(op: RnfsOp, error?: Error): void;
    /** writeFile/appendFile/mkdir/moveFile passam a rejeitar (ENOSPC) até reset. */
    diskFull(): void;
    /** Teto de bytes por `read` (simula a leitura curta do Android). */
    setMaxReadBytes(max: number | null): void;
}

const DOCS = '/docs';

const enospc = (): Error =>
    Object.assign(new Error('ENOSPC: no space left on device'), {
        code: 'ENOSPC',
    });

const enoent = (path: string): Error =>
    Object.assign(new Error(`ENOENT: no such file or directory, ${path}`), {
        code: 'ENOENT',
    });

export const makeFakeRnfs = (
    seed?: Record<string, string>
): FakeRnfsHarness => {
    const files = new Map<string, string>(Object.entries(seed ?? {}));
    const pendingFail = new Map<RnfsOp, Error>();
    let diskFullMode = false;
    let maxReadBytes: number | null = null;
    const byteLength = (content: string) => Buffer.byteLength(content, 'utf8');

    const consumeFail = (op: RnfsOp): Error | null => {
        const oneShot = pendingFail.get(op);
        if (oneShot) {
            pendingFail.delete(op);
            return oneShot;
        }
        if (
            diskFullMode &&
            (op === 'writeFile' ||
                op === 'appendFile' ||
                op === 'mkdir' ||
                op === 'moveFile')
        ) {
            return enospc();
        }
        return null;
    };

    const rnfs: FakeRnfs = {
        DocumentDirectoryPath: DOCS,
        mkdir: jest.fn((_dir: string) => {
            const fail = consumeFail('mkdir');
            return fail ? Promise.reject(fail) : Promise.resolve();
        }),
        writeFile: jest.fn((path: string, content: string) => {
            const fail = consumeFail('writeFile');
            if (fail) {
                return Promise.reject(fail);
            }
            files.set(path, content);
            return Promise.resolve();
        }),
        appendFile: jest.fn((path: string, content: string) => {
            const fail = consumeFail('appendFile');
            if (fail) {
                return Promise.reject(fail);
            }
            files.set(path, (files.get(path) ?? '') + content);
            return Promise.resolve();
        }),
        readFile: jest.fn((path: string) => {
            const fail = consumeFail('readFile');
            if (fail) {
                return Promise.reject(fail);
            }
            return files.has(path)
                ? Promise.resolve(files.get(path) as string)
                : Promise.reject(enoent(path));
        }),
        exists: jest.fn((path: string) => {
            const fail = consumeFail('exists');
            return fail
                ? Promise.reject(fail)
                : Promise.resolve(files.has(path));
        }),
        unlink: jest.fn((path: string) => {
            const fail = consumeFail('unlink');
            if (fail) {
                return Promise.reject(fail);
            }
            files.delete(path);
            return Promise.resolve();
        }),
        moveFile: jest.fn((from: string, to: string) => {
            const fail = consumeFail('moveFile');
            if (fail) {
                return Promise.reject(fail);
            }
            if (files.has(from)) {
                files.set(to, files.get(from) as string);
                files.delete(from);
            }
            return Promise.resolve();
        }),
        readDir: jest.fn((dir: string): Promise<RnfsDirEntry[]> => {
            const fail = consumeFail('readDir');
            if (fail) {
                return Promise.reject(fail);
            }
            return Promise.resolve(
                [...files.keys()]
                    .filter((path) => {
                        const rest = path.slice(dir.length + 1);
                        return (
                            path.startsWith(`${dir}/`) && !rest.includes('/')
                        );
                    })
                    .map((path) => ({
                        path,
                        name: path.slice(dir.length + 1),
                        size: byteLength(files.get(path) as string),
                        isFile: () => true,
                        isDirectory: () => false,
                    }))
            );
        }),
        stat: jest.fn((path: string) => {
            const fail = consumeFail('stat');
            if (fail) {
                return Promise.reject(fail);
            }
            return files.has(path)
                ? Promise.resolve({
                      path,
                      size: byteLength(files.get(path) as string),
                      isFile: () => true,
                      isDirectory: () => false,
                  })
                : Promise.reject(enoent(path));
        }),
        // Só 'base64' (o único encoding que o fileLogger usa no read).
        read: jest.fn((path: string, length: number, position: number) => {
            const fail = consumeFail('read');
            if (fail) {
                return Promise.reject(fail);
            }
            if (!files.has(path)) {
                return Promise.reject(enoent(path));
            }
            const bytes = Buffer.from(files.get(path) as string, 'utf8');
            const take =
                maxReadBytes === null ? length : Math.min(length, maxReadBytes);
            return Promise.resolve(
                bytes.subarray(position, position + take).toString('base64')
            );
        }),
    };

    return {
        rnfs,
        files,
        reset() {
            files.clear();
            pendingFail.clear();
            diskFullMode = false;
            maxReadBytes = null;
        },
        failNext(op, error) {
            pendingFail.set(
                op,
                error ??
                    Object.assign(new Error(`fake rnfs ${op} rejeitou`), {
                        code: 'EFAKE',
                    })
            );
        },
        diskFull() {
            diskFullMode = true;
        },
        setMaxReadBytes(max) {
            maxReadBytes = max;
        },
    };
};
