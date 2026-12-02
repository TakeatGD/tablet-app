// ABOUTME: tagLogger — nível opcional roteado pra logInfo/logWarn/logError
// com a tag fixa (o formato injetado em TEF/impressão).
jest.mock('../fileLogger');

import { logError, logInfo, logWarn } from '../fileLogger';
import { tagLogger } from '../tagLogger';

beforeEach(() => jest.clearAllMocks());

it('sem nível = INFO; WARN/ERROR vão pro nível certo com a mesma tag', () => {
    const logger = tagLogger('tef');
    logger('normal');
    logger('atenção', 'WARN');
    logger('falhou', 'ERROR');
    logger('explícito', 'INFO');

    expect(logInfo).toHaveBeenCalledWith('tef', 'normal');
    expect(logInfo).toHaveBeenCalledWith('tef', 'explícito');
    expect(logWarn).toHaveBeenCalledWith('tef', 'atenção');
    expect(logError).toHaveBeenCalledWith('tef', 'falhou');
    expect(logInfo).toHaveBeenCalledTimes(2);
});
