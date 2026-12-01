// ABOUTME: Splash do totem — dois usos: config ainda carregando (mínima,
// sem versão) e overlay sobre o WebView (erro de conexão + versão). Eram
// dois JSX quase idênticos no App.tsx.
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

/** Texto default do overlay de erro. O caso de longe mais comum é rede, e
 *  era a única mensagem possível — o que fazia um WebView morrendo por
 *  memória anunciar "Sem conexão" com o Wi-Fi perfeito, mandando o técnico
 *  investigar a rede. */
export const DEFAULT_ERROR_TEXT = 'Sem conexão. Reconectando...';

interface Props {
    showError?: boolean;
    /** Sobrescreve o texto do overlay de erro. Ver DEFAULT_ERROR_TEXT. */
    errorText?: string | null;
    version?: string;
}

export const Splash = ({ showError = false, errorText, version }: Props) => (
    <View style={styles.splash}>
        <Text style={styles.splashTitle}>Totem Takeat</Text>
        <ActivityIndicator size="large" color="#ffffff" />
        {showError && (
            <Text style={styles.splashError}>
                {errorText ?? DEFAULT_ERROR_TEXT}
            </Text>
        )}
        {version !== undefined && (
            <Text style={styles.splashVersion}>v.{version}</Text>
        )}
    </View>
);

const styles = StyleSheet.create({
    splash: {
        alignItems: 'center',
        backgroundColor: '#c8131b',
        justifyContent: 'center',
        ...StyleSheet.absoluteFillObject,
    },
    splashError: {
        color: '#ffffff',
        fontSize: 16,
        marginTop: 16,
    },
    splashTitle: {
        color: '#ffffff',
        fontSize: 32,
        fontWeight: 'bold',
        marginBottom: 24,
    },
    splashVersion: {
        bottom: 16,
        color: '#ffffff',
        fontSize: 12,
        opacity: 0.7,
        position: 'absolute',
    },
});
