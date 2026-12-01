// ABOUTME: Seção "Atualização do app" da aba Ações da tela oculta —
// instalada × disponível, se o aparelho atualiza sozinho, "Verificar
// atualizações" e "Baixar e instalar" com progresso. A orquestração (gates, conferência, log remoto) é do
// serviço appUpdate; aqui só estado de tela.
import React, { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { ActionButton } from '../config/ActionButton';
import { APP_VERSION } from '../config';
import { errMessage } from '../utils/errors';
import {
    checkForUpdate,
    describeSilentUpdate,
    downloadAndInstall,
    DownloadProgress,
    getInstallState,
    getInstalledVersionCode,
    getUpdateBlockReason,
    openInstallSourceSettings,
    SilentUpdateStatus,
    UpdateCheck,
} from './appUpdate';

type Phase = 'idle' | 'checking' | 'downloading';

export const formatBytes = (bytes: number): string => {
    if (!Number.isFinite(bytes) || bytes < 0) {
        return '?';
    }
    if (bytes < 1024 * 1024) {
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
};

const describeProgress = (p: DownloadProgress): string =>
    p.total > 0
        ? `Baixando… ${Math.floor((p.received / p.total) * 100)}% ` +
          `(${formatBytes(p.received)} de ${formatBytes(p.total)})`
        : `Baixando… ${formatBytes(p.received)}`;

export const AppUpdateSection = () => {
    const [phase, setPhase] = useState<Phase>('idle');
    const [check, setCheck] = useState<UpdateCheck | null>(null);
    const [progress, setProgress] = useState<DownloadProgress | null>(null);
    const [message, setMessage] = useState('');
    const mounted = useRef(true);
    useEffect(
        () => () => {
            mounted.current = false;
        },
        []
    );
    const safe =
        <T,>(setter: (v: T) => void) =>
        (v: T) => {
            if (mounted.current) {
                setter(v);
            }
        };

    const [silent, setSilent] = useState<SilentUpdateStatus | null>(null);
    const readSilent = React.useCallback(async () => {
        const state = await getInstallState();
        if (mounted.current) {
            setSilent(state ? describeSilentUpdate(state) : null);
        }
    }, []);
    // Relê a cada 10 s: a permissão muda por fora, na tela do Android.
    useEffect(() => {
        void readSilent();
        const timer = setInterval(() => void readSilent(), 10000);
        return () => clearInterval(timer);
    }, [readSilent]);

    const versionCode = getInstalledVersionCode();
    const busy = phase !== 'idle';

    const handleCheck = async () => {
        if (busy) {
            return;
        }
        setPhase('checking');
        setMessage('');
        setProgress(null);
        try {
            const result = await checkForUpdate();
            safe(setCheck)(result);
            if (result.available) {
                safe(setMessage)((await getUpdateBlockReason()) ?? '');
            }
        } catch (e: unknown) {
            safe(setCheck)(null);
            safe(setMessage)(`Verificação falhou: ${errMessage(e)}`);
        } finally {
            safe(setPhase)('idle');
        }
    };

    const install = async (target: UpdateCheck) => {
        setPhase('downloading');
        setMessage('');
        setProgress({ received: 0, total: target.latest?.size ?? 0 });
        try {
            const outcome = await downloadAndInstall(target, {
                onProgress: (p) => {
                    safe(setProgress)(p);
                },
                onLateFailure: (e) =>
                    safe(setMessage)(`Instalação não concluída: ${e.message}`),
            });
            safe(setMessage)(
                outcome === 'pending_user_action'
                    ? 'Confirme a instalação na tela do Android. O app ' +
                          'reabre na versão nova.'
                    : 'Instalado. O app vai reiniciar na versão nova.'
            );
        } catch (e: unknown) {
            safe(setMessage)(`Atualização falhou: ${errMessage(e)}`);
        } finally {
            safe(setPhase)('idle');
        }
    };

    const handleInstall = async () => {
        if (busy || !check?.available || !check.latest) {
            return;
        }
        const blocked = await getUpdateBlockReason();
        if (blocked) {
            setMessage(blocked);
            return;
        }
        const target = check;
        Alert.alert(
            'Baixar e instalar',
            `Instalar ${target.latest?.versionName}? O app fecha durante a ` +
                'troca e volta sozinho na versão nova.',
            [
                { text: 'Cancelar', style: 'cancel' },
                {
                    text: 'Instalar',
                    onPress: () => {
                        void install(target);
                    },
                },
            ]
        );
    };

    const latest = check?.latest ?? null;

    return (
        <View>
            <Text style={styles.section}>Atualização do app</Text>
            <Text style={styles.info} testID="update-installed">
                Instalada: {APP_VERSION} (versionCode {versionCode ?? '?'})
            </Text>
            {silent && (
                <Text
                    style={silent.silent ? styles.info : styles.warn}
                    testID="update-silent"
                >
                    Atualiza sozinho: {silent.reason}
                </Text>
            )}
            {silent?.needsInstallPermission && (
                <View style={styles.buttonGrid}>
                    <ActionButton
                        testID="update-install-permission"
                        label="Permitir instalar desta fonte"
                        onPress={() =>
                            void openInstallSourceSettings().then(readSilent)
                        }
                    />
                </View>
            )}
            <View style={styles.buttonGrid}>
                <ActionButton
                    testID="update-check"
                    label={
                        phase === 'checking'
                            ? 'Verificando…'
                            : 'Verificar atualizações'
                    }
                    onPress={() => void handleCheck()}
                />
                {check?.available && latest && (
                    <ActionButton
                        testID="update-install"
                        label={
                            phase === 'downloading'
                                ? 'Baixando…'
                                : 'Baixar e instalar'
                        }
                        onPress={() => void handleInstall()}
                    />
                )}
            </View>
            {check && !check.available && (
                <Text style={styles.info} testID="update-current">
                    Está atualizado.
                </Text>
            )}
            {check?.available && latest && (
                <Text style={styles.info} testID="update-available">
                    Disponível: {latest.versionName} (versionCode{' '}
                    {latest.versionCode}) · {formatBytes(latest.size)}
                    {latest.notes ? `\n${latest.notes}` : ''}
                </Text>
            )}
            {progress && phase === 'downloading' && (
                <Text style={styles.info} testID="update-progress">
                    {describeProgress(progress)}
                </Text>
            )}
            {message !== '' && (
                <Text style={styles.warn} testID="update-message">
                    {message}
                </Text>
            )}
        </View>
    );
};

const styles = StyleSheet.create({
    buttonGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
    },
    info: {
        color: '#333',
        fontFamily: 'monospace',
        fontSize: 13,
        marginTop: 2,
    },
    section: {
        color: '#555',
        fontSize: 13,
        fontWeight: 'bold',
        letterSpacing: 1,
        marginBottom: 4,
        marginTop: 20,
        textTransform: 'uppercase',
    },
    warn: {
        color: '#b45309',
        fontSize: 13,
        fontWeight: '600',
        marginTop: 2,
    },
});
