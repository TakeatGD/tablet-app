// ABOUTME: Complemento de AppConfig.test.ts — persistência (saveConfig grava
// o JSON; setItem que rejeita sobe) e resiliência do boot (loadConfig com JSON
// corrompido cai no catch e devolve os defaults, não quebra). Arquivo novo p/
// não editar a suíte existente.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { makeAppConfig } from '../../test-utils/makeAppConfig';
import { getDefaultConfig, loadConfig, saveConfig } from '../AppConfig';

const STORAGE_KEY = '@tablet:config';

beforeEach(async () => {
    jest.restoreAllMocks();
    await AsyncStorage.clear();
});

describe('saveConfig', () => {
    it('grava a config serializada no AsyncStorage', async () => {
        const cfg = makeAppConfig({ backendUrl: 'http://localhost:3333' });
        await saveConfig(cfg);

        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        expect(raw).not.toBeNull();
        expect(JSON.parse(raw as string)).toEqual(cfg);
    });

    it('propaga o erro se o setItem falhar (sem catch)', async () => {
        jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(
            new Error('storage cheio')
        );
        await expect(saveConfig(makeAppConfig())).rejects.toThrow(
            'storage cheio'
        );
    });
});

describe('loadConfig — JSON corrompido', () => {
    it('cai no catch e devolve os defaults (não quebra o boot)', async () => {
        await AsyncStorage.setItem(STORAGE_KEY, '{lixo');
        const cfg = await loadConfig();
        expect(cfg).toEqual(getDefaultConfig());
    });
});
