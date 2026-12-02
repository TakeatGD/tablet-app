// ABOUTME: O valor deste módulo é uma frase que aparece no registro da morte
// do renderer. Os testes travam as TRÊS respostas possíveis — houve aperto,
// não houve, e nem instrumentado —, porque as três são informação e nenhuma
// pode virar string vazia no log.
import { DeviceEventEmitter, NativeModules } from 'react-native';

import { logWarn } from '../../utils/fileLogger';

jest.mock('../../utils/fileLogger');

const APERTO = {
    houveAperto: true,
    level: 15,
    label: 'RUNNING_CRITICAL',
    ageMs: 8000,
    availMb: 118,
    totalMb: 1897,
    lowMemory: true,
    trimCount: 3,
};

// O snapshot é estado de MÓDULO (de propósito: o último aperto continua
// valendo depois que alguém para de assinar). Cada teste recarrega o módulo
// para não herdar o aperto do anterior.
type Modulo = typeof import('../memoryPressure');
const carregar = (): Modulo => {
    let m!: Modulo;
    jest.isolateModules(() => {
        m = require('../memoryPressure') as Modulo;
    });
    return m;
};

describe('memoryPressure', () => {
    let mod: Modulo;
    let parar: (() => void) | undefined;

    beforeEach(() => {
        jest.clearAllMocks();
        NativeModules.TotemMemory = {
            getMemoryPressure: jest.fn(() => Promise.resolve(APERTO)),
        };
        mod = carregar();
        parar = mod.startMemoryPressureWatch();
    });

    afterEach(() => {
        parar?.();
        delete NativeModules.TotemMemory;
    });

    it('sem aperto ainda, diz que não houve — e não fica mudo', () => {
        expect(mod.describeMemoryPressure()).toBe(
            'memoria: nenhum aperto desde o boot'
        );
    });

    it('evento do nativo vira a linha que o crash do renderer pendura', () => {
        DeviceEventEmitter.emit(mod.MEMORY_EVENT, APERTO);
        expect(mod.describeMemoryPressure()).toBe(
            'memoria: RUNNING_CRITICAL ha 8s (livre 118MB de 1897MB, lowMemory=true)'
        );
        expect(mod.getLastMemoryPressure()).toEqual(APERTO);
    });

    it('todo evento que chega é registrado — o nativo já silenciou repetição', () => {
        DeviceEventEmitter.emit(mod.MEMORY_EVENT, APERTO);
        expect(logWarn).toHaveBeenCalledWith(
            'memoria',
            expect.stringContaining('aperto: RUNNING_CRITICAL')
        );
    });

    // Níveis fora dos RUNNING_* significam que ALGO COBRIU a tela — num
    // quiosque isso é sintoma próprio, e não pode se disfarçar de aperto.
    it('nível de background não é chamado de aperto', () => {
        DeviceEventEmitter.emit(mod.MEMORY_EVENT, {
            ...APERTO,
            level: 20,
            label: 'UI_HIDDEN',
        });
        expect(logWarn).toHaveBeenCalledWith(
            'memoria',
            expect.stringContaining('trim: UI_HIDDEN')
        );
    });

    // Fail-honest: um APK sem o módulo não pode responder "nenhum aperto",
    // que soaria como aparelho saudável. Ausência de instrumento ≠ ausência
    // de sintoma.
    it('APK sem o módulo diz que não está instrumentado', () => {
        delete NativeModules.TotemMemory;
        expect(mod.describeMemoryPressure()).toBe(
            'memoria: nao instrumentada neste APK'
        );
    });

    it('leitura sob demanda devolve o snapshot do nativo', async () => {
        await expect(mod.readMemoryPressure()).resolves.toEqual(APERTO);
    });

    it('leitura sob demanda degrada para null sem derrubar quem chamou', async () => {
        NativeModules.TotemMemory = {
            getMemoryPressure: jest.fn(() => Promise.reject(new Error('x'))),
        };
        await expect(mod.readMemoryPressure()).resolves.toBeNull();
    });

    // Parar de assinar congela o snapshot, não o apaga: o último aperto
    // conhecido continua sendo a melhor resposta que existe.
    it('depois de parar, evento novo não muda mais o snapshot', () => {
        DeviceEventEmitter.emit(mod.MEMORY_EVENT, APERTO);
        parar?.();
        parar = undefined;
        DeviceEventEmitter.emit(mod.MEMORY_EVENT, {
            ...APERTO,
            label: 'RUNNING_LOW',
        });
        expect(mod.getLastMemoryPressure()?.label).toBe('RUNNING_CRITICAL');
    });
});
