// ABOUTME: Narrowing de erro de shape desconhecido — os `catch (e: unknown)`
// da camada leem message/code sem cair no `any`. Fonte única do errMessage
// (o padrão instanceof/String aparecia espalhado).

export const errMessage = (err: unknown): string =>
    err instanceof Error ? err.message : String(err);

/** Lê uma propriedade string opcional de um erro de shape desconhecido
 *  (ex.: err.code do TefError/PrinterError) sem forçar any. */
export const errProp = (err: unknown, key: string): string | undefined => {
    if (typeof err === 'object' && err !== null && key in err) {
        const value = (err as Record<string, unknown>)[key];
        return typeof value === 'string' ? value : undefined;
    }
    return undefined;
};
