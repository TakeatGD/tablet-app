// ABOUTME: Allowlist de navegação do WebView do totem — host do webapp
// + domínios Takeat; bloqueia esquemas não-http e hosts externos.

// Hermes do RN 0.71 não tem URL global completo — parse por regex.
export const hostOf = (url: string): string | null => {
    const match = /^https?:\/\/([^/:?#]+)/i.exec(url);
    return match ? match[1].toLowerCase() : null;
};

const ALLOWED_HOST_SUFFIXES = ['takeat.app'];

export const isAllowedUrl = (
    url: string,
    totemHost: string | null
): boolean => {
    if (url === 'about:blank') {
        return true;
    }
    const host = hostOf(url);
    if (!host) {
        return false;
    }
    if (totemHost && host === totemHost) {
        return true;
    }
    return ALLOWED_HOST_SUFFIXES.some(
        (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
};
