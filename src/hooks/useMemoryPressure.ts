// ABOUTME: Assina o aperto de memória do sistema (onTrimMemory nativo) pelo
// tempo de vida do app. Vive no App ([]) pelo mesmo motivo do heartbeat: o
// recreate do WebView não derruba o JS do RN, e é exatamente na morte do
// renderer que o último aperto precisa estar guardado.
import { useEffect } from 'react';

import { startMemoryPressureWatch } from '../device/memoryPressure';

export const useMemoryPressure = (): void => {
    useEffect(() => startMemoryPressureWatch(), []);
};
