// ABOUTME: Render do ActionButton (Onda 3, RENDER) — encapsula o par
// TouchableOpacity+Text da tela oculta. Cobre label, onPress, testID e as
// três variantes (default/danger/secondary — o secondary troca o estilo do
// texto).
import { render, screen, fireEvent } from '../../test-utils/renderHarness';
import React from 'react';
import { ActionButton } from '../ActionButton';

describe('ActionButton', () => {
    it('renderiza o label e dispara onPress ao tocar', () => {
        const onPress = jest.fn();
        render(<ActionButton label="Salvar" onPress={onPress} />);
        fireEvent.press(screen.getByText('Salvar'));
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('propaga o testID pro TouchableOpacity', () => {
        const onPress = jest.fn();
        render(<ActionButton label="X" testID="botao-x" onPress={onPress} />);
        fireEvent.press(screen.getByTestId('botao-x'));
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('variante danger renderiza e é clicável', () => {
        const onPress = jest.fn();
        render(
            <ActionButton
                label="Perigo"
                variant="danger"
                testID="danger"
                onPress={onPress}
            />
        );
        const el = screen.getByTestId('danger');
        // buttonDanger = fundo vinho #7a0c11.
        expect(el.props.style.backgroundColor).toBe('#7a0c11');
        fireEvent.press(el);
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('variante default usa o vermelho do tema', () => {
        render(<ActionButton label="Def" testID="def" onPress={jest.fn()} />);
        expect(screen.getByTestId('def').props.style.backgroundColor).toBe(
            '#c8131b'
        );
    });

    it('variante secondary: sem fundo, texto escuro (#333)', () => {
        render(
            <ActionButton
                label="Sec"
                variant="secondary"
                testID="sec"
                onPress={jest.fn()}
            />
        );
        const btn = screen.getByTestId('sec');
        expect(btn.props.style.backgroundColor).toBeUndefined();
        expect(btn.props.style.borderWidth).toBe(1);
        expect(screen.getByText('Sec').props.style.color).toBe('#333');
    });
});
