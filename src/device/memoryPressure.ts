// ABOUTME: Pressão de memória do sistema (onTrimMemory nativo) — o que
// transforma "renderer morreu, didCrash=false" de palpite em evidência.
// Guarda o último aperto em memória do JS de propósito: o renderer morre, o
// JS do RN não, então no instante do crash a resposta já está aqui e a
// leitura é SÍNCRONA — nada de um await no caminho que precisa registrar a
// morte.
import { DeviceEventEmitter, NativeModules } from 'react-native';

import { logWarn } from '../utils/fileLogger';

/** Java: MemoryPressureModule.EVENT. */
export const MEMORY_EVENT = 'TotemMemoryEvent';

export interface MemoryPressureSnapshot {
    /** false = o aparelho NUNCA apertou desde o boot. É informação, não
     *  ausência dela: argumenta contra a hipótese de memória. */
    houveAperto: boolean;
    level: number;
    label: string;
    /** Há quanto tempo foi o aperto; -1 quando nunca houve. */
    ageMs: number;
    availMb: number;
    totalMb: number;
    lowMemory: boolean;
    trimCount: number;
}

let ultimo: MemoryPressureSnapshot | null = null;

/** Só estes significam aperto com o totem NA FRENTE (ComponentCallbacks2).
 *  Os outros níveis dizem que algo cobriu a tela — sintoma diferente. */
const EM_PRIMEIRO_PLANO = [
    'RUNNING_MODERATE',
    'RUNNING_LOW',
    'RUNNING_CRITICAL',
];

const resumo = (s: MemoryPressureSnapshot): string =>
    `${s.label} ha ${Math.round(s.ageMs / 1000)}s ` +
    `(livre ${s.availMb}MB de ${s.totalMb}MB, lowMemory=${s.lowMemory})`;

/**
 * Assina o evento nativo. Devolve o cancelamento; sem o módulo (Jest, APK
 * antigo) é no-op — e aí o snapshot segue nulo, que a descrição abaixo
 * reporta como "não instrumentado" em vez de fingir que não houve aperto.
 */
export const startMemoryPressureWatch = (): (() => void) => {
    const sub = DeviceEventEmitter.addListener(
        MEMORY_EVENT,
        (evento: MemoryPressureSnapshot) => {
            ultimo = evento;
            // O nativo já silencia repetição do mesmo nível por 60s, então
            // toda linha que chega aqui é informação nova.
            logWarn(
                'memoria',
                `${EM_PRIMEIRO_PLANO.includes(evento.label) ? 'aperto' : 'trim'}: ${resumo(evento)}`
            );
        }
    );
    return () => sub.remove();
};

/** Último aperto conhecido, sem ida ao nativo. */
export const getLastMemoryPressure = (): MemoryPressureSnapshot | null =>
    ultimo;

/**
 * Uma linha para pendurar no registro de outro evento — hoje, a morte do
 * renderer. As três respostas possíveis são todas úteis, e por isso nenhuma
 * delas é vazia.
 */
export const describeMemoryPressure = (): string => {
    if (!NativeModules.TotemMemory) {
        return 'memoria: nao instrumentada neste APK';
    }
    if (!ultimo || !ultimo.houveAperto) {
        return 'memoria: nenhum aperto desde o boot';
    }
    return `memoria: ${resumo(ultimo)}`;
};

interface MemoryNative {
    getMemoryPressure?: () => Promise<MemoryPressureSnapshot>;
}

/**
 * Leitura sob demanda — relê a memória AGORA, diferente do cache acima.
 * Responde "quanto sobra neste instante" mesmo num aparelho que nunca
 * recebeu um trim.
 */
export const readMemoryPressure =
    async (): Promise<MemoryPressureSnapshot | null> => {
        try {
            const native = NativeModules.TotemMemory as
                MemoryNative | undefined;
            return (await native?.getMemoryPressure?.()) ?? null;
        } catch {
            return null;
        }
    };
