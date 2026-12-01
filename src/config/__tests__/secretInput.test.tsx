import React, { useState } from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '../../test-utils/renderHarness';
import { MASK_CHAR, needsManualMask, SecretTextInput } from '../secretInput';

const dots = (n: number) => MASK_CHAR.repeat(n);

describe('needsManualMask', () => {
    it('só no Android 15 (API 35) em diante', () => {
        expect(needsManualMask('android', 35)).toBe(true);
        expect(needsManualMask('android', 36)).toBe(true);
        expect(needsManualMask('android', 34)).toBe(false);
        expect(needsManualMask('android', 25)).toBe(false);
        expect(needsManualMask('ios', '18.0')).toBe(false);
    });
});

const FIELD_STYLE = {
    borderWidth: 1,
    color: '#111',
    marginVertical: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
};

const Field = ({
    secret = true,
    manualMask,
    onValue,
}: {
    secret?: boolean;
    manualMask: boolean;
    onValue?: (v: string) => void;
}) => {
    const [value, setValue] = useState('');
    return (
        <SecretTextInput
            testID="field"
            style={FIELD_STYLE}
            secret={secret}
            manualMask={manualMask}
            value={value}
            onChangeText={(next) => {
                setValue(next);
                onValue?.(next);
            }}
        />
    );
};

describe('SecretTextInput', () => {
    it('abaixo do Android 15 segue o secureTextEntry nativo', () => {
        render(<Field manualMask={false} />);
        fireEvent.changeText(screen.getByTestId('field'), 'abc');
        const field = screen.getByTestId('field');
        expect(field.props.secureTextEntry).toBe(true);
        expect(field.props.value).toBe('abc');
        expect(screen.queryByTestId('field-mask')).toBeNull();
    });

    it('com máscara manual o campo guarda o texto real, transparente, e mostra bolinhas', () => {
        const onValue = jest.fn();
        render(<Field manualMask onValue={onValue} />);
        // O teclado da Samsung reenvia a palavra inteira a cada tecla.
        for (const text of ['T', 'To', 'Tot', 'Tot3']) {
            fireEvent.changeText(screen.getByTestId('field'), text);
        }
        const field = screen.getByTestId('field');
        expect(onValue).toHaveBeenLastCalledWith('Tot3');
        expect(field.props.value).toBe('Tot3');
        expect(field.props.secureTextEntry).toBeUndefined();
        expect(StyleSheet.flatten(field.props.style).color).toBe('transparent');
        expect(field.props.autoComplete).toBe('off');
        expect(screen.getByTestId('field-mask').props.children).toBe(dots(4));

        fireEvent.changeText(field, 'Tot');
        expect(screen.getByTestId('field-mask').props.children).toBe(dots(3));
    });

    it('a margem sai do campo para as bolinhas cobrirem só a caixa', () => {
        render(<Field manualMask />);
        const inner = StyleSheet.flatten(
            screen.getByTestId('field').props.style
        );
        expect(inner.marginVertical).toBeUndefined();
        expect(inner.paddingHorizontal).toBe(12);
    });

    it('campo que não é secreto fica comum', () => {
        render(<Field secret={false} manualMask />);
        fireEvent.changeText(screen.getByTestId('field'), 'abc');
        const field = screen.getByTestId('field');
        expect(field.props.value).toBe('abc');
        expect(field.props.secureTextEntry).toBeUndefined();
        expect(screen.queryByTestId('field-mask')).toBeNull();
    });
});

describe('SecretTextInput revelado', () => {
    it.each([true, false])(
        'mostra o texto sem trocar o campo (máscara manual: %s)',
        (manualMask) => {
            const { rerender } = render(
                <SecretTextInput
                    testID="field"
                    style={FIELD_STYLE}
                    manualMask={manualMask}
                    value="abc"
                    onChangeText={() => {}}
                />
            );
            const before = screen.getByTestId('field');
            rerender(
                <SecretTextInput
                    testID="field"
                    style={FIELD_STYLE}
                    manualMask={manualMask}
                    revealed
                    value="abc"
                    onChangeText={() => {}}
                />
            );
            const after = screen.getByTestId('field');
            // Mesma instância: o teclado não fecha ao tocar no olho.
            expect(after).toBe(before);
            expect(after.props.secureTextEntry).toBeFalsy();
            expect(StyleSheet.flatten(after.props.style).color).toBe('#111');
            if (manualMask) {
                expect(screen.getByTestId('field-mask').props.children).toBe(
                    ''
                );
            }
        }
    );
});
