// ABOUTME: Gate de senha da tela de config — pede a senha oculta, conta
// tentativas (3 erros fecham o modal) e aplica o lockout PERSISTENTE do
// passwordThrottle: os erros acumulam no AsyncStorage, então refazer o
// gesto dos 7 taps ou reiniciar o app não zera as tentativas (P1 09/09).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { forceShowKeyboard, hideKeyboard } from '../utils/keyboard';
import { logInfo } from '../utils/fileLogger';
import { ActionButton } from './ActionButton';
import { checkPassword } from './AppConfig';
import { SecretTextInput } from './secretInput';
import {
    EMPTY_THROTTLE_STATE,
    formatLockoutRemaining,
    loadThrottleState,
    registerFailure,
    registerSuccess,
    remainingLockoutMs,
    saveThrottleState,
    ThrottleState,
} from './passwordThrottle';

const MAX_PASSWORD_ATTEMPTS = 3;

interface Props {
    onUnlocked: () => void;
    onClose: () => void;
    /** Hash djb2 aceito — só teste injeta (default = senha oficial). */
    passwordHash?: number;
}

export const PasswordGate = ({ onUnlocked, onClose, passwordHash }: Props) => {
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [attempts, setAttempts] = useState(0);
    // Fonte de verdade do throttle num ref: o submit é síncrono e o load do
    // AsyncStorage resolve depois do mount — estado React aqui abriria uma
    // corrida entre o setState do load e o do erro.
    const throttleRef = useRef<ThrottleState>(EMPTY_THROTTLE_STATE);
    const [lockRemainingMs, setLockRemainingMs] = useState(0);

    const syncLockUi = useCallback(() => {
        setLockRemainingMs(remainingLockoutMs(throttleRef.current, Date.now()));
    }, []);

    // Carrega os erros acumulados (sobrevivem a unmount/gesto/restart). Se
    // chegou erro local ANTES de o load resolver (corrida só realista em
    // teste — no device o load é questão de ms), vale o lado com MAIS
    // erros: a corrida nunca destrava.
    useEffect(() => {
        let cancelled = false;
        void loadThrottleState().then((loaded) => {
            if (cancelled) {
                return;
            }
            if (loaded.failures > throttleRef.current.failures) {
                throttleRef.current = loaded;
                syncLockUi();
            }
        });
        return () => {
            cancelled = true;
        };
    }, [syncLockUi]);

    // Contagem regressiva do lockout na tela.
    const locked = lockRemainingMs > 0;
    useEffect(() => {
        if (!locked) {
            return undefined;
        }
        const id = setInterval(syncLockUi, 1000);
        return () => clearInterval(id);
    }, [locked, syncLockUi]);

    const submitPassword = useCallback(() => {
        const now = Date.now();
        if (remainingLockoutMs(throttleRef.current, now) > 0) {
            // Lockout ativo: nem valida — só reapresenta o tempo restante.
            syncLockUi();
            return;
        }
        if (checkPassword(password, passwordHash)) {
            throttleRef.current = registerSuccess();
            void saveThrottleState(throttleRef.current);
            logInfo('config', 'tela de config aberta');
            onUnlocked();
            return;
        }
        throttleRef.current = registerFailure(throttleRef.current, now);
        void saveThrottleState(throttleRef.current);
        setPassword('');
        if (remainingLockoutMs(throttleRef.current, now) > 0) {
            // Entrou em lockout: zera o contador da sessão e mantém o gate
            // aberto mostrando a espera (fechar esconderia o motivo de a
            // senha "parar de funcionar" pro técnico legítimo).
            setAttempts(0);
            logInfo('config', 'senha errada — lockout do gate ativado');
            syncLockUi();
            return;
        }
        const next = attempts + 1;
        setAttempts(next);
        if (next >= MAX_PASSWORD_ATTEMPTS) {
            logInfo('config', 'senha errada 3x — fechando');
            onClose();
        }
    }, [password, passwordHash, attempts, onUnlocked, onClose, syncLockUi]);

    return (
        <View style={styles.passwordBackdrop}>
            <View style={styles.passwordBox}>
                <Text style={styles.title}>Configuração</Text>
                <SecretTextInput
                    testID="config-password"
                    style={styles.input}
                    value={password}
                    onChangeText={setPassword}
                    autoFocus
                    // IME nunca em fullscreen/extract (janela immersive do K2).
                    disableFullscreenUI
                    onFocus={(e) => forceShowKeyboard(e.nativeEvent.target)}
                    onBlur={hideKeyboard}
                    onSubmitEditing={submitPassword}
                    placeholder="Senha"
                    revealed={showPassword}
                />
                <TouchableOpacity
                    testID="config-password-toggle"
                    accessibilityRole="button"
                    style={styles.toggle}
                    onPress={() => setShowPassword((v) => !v)}
                >
                    <Text style={styles.toggleText}>
                        {showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    </Text>
                </TouchableOpacity>
                {attempts > 0 && !locked && (
                    <Text style={styles.error}>
                        Senha incorreta ({attempts}/{MAX_PASSWORD_ATTEMPTS})
                    </Text>
                )}
                {locked && (
                    <Text testID="config-lockout" style={styles.error}>
                        Muitas tentativas erradas. Aguarde{' '}
                        {formatLockoutRemaining(lockRemainingMs)} para tentar de
                        novo.
                    </Text>
                )}
                <View style={styles.buttonRow}>
                    <ActionButton
                        label="Cancelar"
                        variant="secondary"
                        onPress={onClose}
                    />
                    <ActionButton
                        testID="config-password-ok"
                        label="Entrar"
                        onPress={submitPassword}
                    />
                </View>
            </View>
        </View>
    );
};

const styles = StyleSheet.create({
    buttonRow: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        marginTop: 16,
    },
    error: {
        color: '#c8131b',
        marginTop: 8,
    },
    input: {
        backgroundColor: '#fff',
        borderColor: '#bbb',
        borderRadius: 8,
        borderWidth: 1,
        color: '#111',
        marginVertical: 6,
        paddingHorizontal: 12,
        paddingVertical: 10,
    },
    passwordBackdrop: {
        alignItems: 'center',
        backgroundColor: 'rgba(0,0,0,0.6)',
        flex: 1,
        justifyContent: 'center',
    },
    passwordBox: {
        backgroundColor: '#f6f6f6',
        borderRadius: 12,
        padding: 24,
        width: '70%',
    },
    title: {
        color: '#111',
        fontSize: 22,
        fontWeight: 'bold',
    },
    toggle: {
        alignSelf: 'flex-end',
        paddingVertical: 6,
    },
    toggleText: {
        color: '#555',
        textDecorationLine: 'underline',
    },
});
