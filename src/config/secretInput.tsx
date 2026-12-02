// ABOUTME: Campo de senha que o acesso remoto enxerga. No Android 15+ a
// proteção de compartilhamento de tela apaga a janela que tem um campo de
// senha, e o técnico no AnyDesk/TeamViewer vê preto. Lá a máscara é nossa:
// campo de texto comum com o texto transparente e as bolinhas por cima.
import React from 'react';
import {
    Platform,
    StyleSheet,
    Text,
    TextInput,
    TextInputProps,
    TextStyle,
    View,
    ViewStyle,
} from 'react-native';

export const MASK_CHAR = '•';

/** Android 15 (API 35) em diante. Abaixo dele o `secureTextEntry` nativo
 *  segue como sempre foi (K2, MK15 e o roteiro homologado na Fiserv). */
export const needsManualMask = (
    os: string = Platform.OS,
    version: string | number = Platform.Version
): boolean => os === 'android' && Number(version) >= 35;

const MARGIN_KEYS = [
    'margin',
    'marginVertical',
    'marginHorizontal',
    'marginTop',
    'marginBottom',
    'marginLeft',
    'marginRight',
] as const;

const num = (...values: unknown[]): number => {
    const found = values.find((v) => typeof v === 'number');
    return typeof found === 'number' ? found : 0;
};

/** Margens vão para o contêiner, para a camada das bolinhas cobrir só a
 *  caixa do campo; borda + padding viram o recuo das bolinhas. */
const splitStyle = (style: TextInputProps['style']) => {
    const flat: TextStyle = StyleSheet.flatten(style) ?? {};
    const outer: ViewStyle = {};
    const inner: TextStyle = { ...flat };
    for (const key of MARGIN_KEYS) {
        if (flat[key] !== undefined) {
            (outer as Record<string, unknown>)[key] = flat[key];
            delete (inner as Record<string, unknown>)[key];
        }
    }
    const overlay: ViewStyle = {
        justifyContent: 'center',
        paddingLeft:
            num(flat.borderLeftWidth, flat.borderWidth) +
            num(flat.paddingLeft, flat.paddingHorizontal, flat.padding),
        paddingRight:
            num(flat.borderRightWidth, flat.borderWidth) +
            num(flat.paddingRight, flat.paddingHorizontal, flat.padding),
    };
    const mask: TextStyle = {
        color: flat.color,
        fontFamily: flat.fontFamily,
        fontSize: flat.fontSize,
        textAlign: flat.textAlign,
    };
    return { outer, inner, overlay, mask };
};

type Props = Omit<TextInputProps, 'value' | 'secureTextEntry'> & {
    value: string;
    /** false = campo comum. */
    secret?: boolean;
    /** Botão de olho: mostra o texto sem trocar o campo (trocar o tipo de
     *  componente remontaria o TextInput e fecharia o teclado). */
    revealed?: boolean;
    /** Só teste injeta; o default decide pela versão do Android. */
    manualMask?: boolean;
};

/**
 * TextInput que pode ser secreto.
 *
 * Na máscara manual o campo GUARDA O TEXTO REAL — só não o desenha. Trocar
 * o texto por bolinhas a cada tecla não funciona: o teclado da Samsung
 * segura a palavra em composição e, quando o campo muda por baixo dele,
 * reinsere a palavra inteira (digitar "Tot3" virava "TToTotTot3").
 */
export const SecretTextInput = ({
    secret = true,
    revealed = false,
    manualMask = needsManualMask(),
    style,
    value,
    testID,
    ...rest
}: Props) => {
    if (!secret) {
        return (
            <TextInput {...rest} testID={testID} style={style} value={value} />
        );
    }
    if (!manualMask) {
        return (
            <TextInput
                {...rest}
                testID={testID}
                style={style}
                value={value}
                secureTextEntry={!revealed}
            />
        );
    }
    const { outer, inner, overlay, mask } = splitStyle(style);
    return (
        <View style={outer}>
            <TextInput
                {...rest}
                testID={testID}
                style={revealed ? inner : [inner, styles.invisibleText]}
                value={value}
                caretHidden={!revealed}
                contextMenuHidden
                selectionColor="transparent"
                autoCorrect={false}
                autoComplete="off"
                importantForAutofill="no"
            />
            <View
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, overlay]}
            >
                <Text
                    testID={testID ? `${testID}-mask` : undefined}
                    style={mask}
                    numberOfLines={1}
                >
                    {revealed ? '' : MASK_CHAR.repeat(value.length)}
                </Text>
            </View>
        </View>
    );
};

const styles = StyleSheet.create({
    invisibleText: {
        color: 'transparent',
    },
});
