// ABOUTME: Botão padrão da tela de config — encapsula o par
// TouchableOpacity+Text repetido, com variantes default/danger/secondary.
import React from 'react';
import {
    StyleSheet,
    Text,
    TouchableOpacity,
    type ViewStyle,
} from 'react-native';

export type ActionButtonVariant = 'default' | 'danger' | 'secondary';

interface Props {
    label: string;
    onPress: () => void;
    variant?: ActionButtonVariant;
    testID?: string;
}

export const ActionButton = ({
    label,
    onPress,
    variant = 'default',
    testID,
}: Props) => (
    <TouchableOpacity
        testID={testID}
        style={BUTTON_STYLES[variant]}
        onPress={onPress}
    >
        <Text
            style={
                variant === 'secondary'
                    ? styles.buttonSecondaryText
                    : styles.buttonText
            }
        >
            {label}
        </Text>
    </TouchableOpacity>
);

const styles = StyleSheet.create({
    button: {
        backgroundColor: '#c8131b',
        borderRadius: 8,
        margin: 4,
        paddingHorizontal: 18,
        paddingVertical: 14,
    },
    buttonDanger: {
        backgroundColor: '#7a0c11',
        borderRadius: 8,
        margin: 4,
        paddingHorizontal: 18,
        paddingVertical: 14,
    },
    buttonSecondary: {
        borderColor: '#888',
        borderRadius: 8,
        borderWidth: 1,
        margin: 4,
        paddingHorizontal: 18,
        paddingVertical: 14,
    },
    buttonSecondaryText: {
        color: '#333',
        fontWeight: 'bold',
    },
    buttonText: {
        color: '#fff',
        fontWeight: 'bold',
    },
});

const BUTTON_STYLES: Record<ActionButtonVariant, ViewStyle> = {
    default: styles.button,
    danger: styles.buttonDanger,
    secondary: styles.buttonSecondary,
};
