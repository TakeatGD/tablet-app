// ABOUTME: Campos secretos no Android 15+ (senha da tela oculta e supervisor
// do TEF) — a máscara é nossa, para o acesso remoto enxergar o campo, e o
// valor real continua sendo o que destrava/responde.
jest.mock('../../utils/fileLogger');

import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import { Platform } from 'react-native';
import { fireEvent, render, screen } from '../../test-utils/renderHarness';
import { djb2 } from '../AppConfig';
import { PasswordGate } from '../PasswordGate';
import { MASK_CHAR } from '../secretInput';
import { TefPromptModal } from '../TefPromptModal';
import { EMPTY_TEF_SESSION, TefPrompt } from '../tefPromptSession';

const PASSWORD = 'senha-dummy-de-teste';

/** Digita como o teclado da Samsung: a palavra inteira a cada tecla. */
const typeLikeSamsung = (testID: string, text: string) => {
    for (let i = 1; i <= text.length; i++) {
        fireEvent.changeText(screen.getByTestId(testID), text.slice(0, i));
    }
};

const realOS = Object.getOwnPropertyDescriptor(Platform, 'OS');
const realVersion = Object.getOwnPropertyDescriptor(Platform, 'Version');

describe('PasswordGate com máscara manual', () => {
    beforeAll(() => {
        Object.defineProperty(Platform, 'OS', {
            configurable: true,
            get: () => 'android',
        });
        Object.defineProperty(Platform, 'Version', {
            configurable: true,
            get: () => 35,
        });
    });
    afterAll(() => {
        if (realOS) Object.defineProperty(Platform, 'OS', realOS);
        if (realVersion)
            Object.defineProperty(Platform, 'Version', realVersion);
    });

    beforeEach(async () => {
        jest.clearAllMocks();
        await AsyncStorage.clear();
    });

    it('mostra só bolinhas, sem campo de senha, e destrava com a senha real', () => {
        const onUnlocked = jest.fn();
        render(
            <PasswordGate
                onUnlocked={onUnlocked}
                onClose={jest.fn()}
                passwordHash={djb2(PASSWORD)}
            />
        );
        typeLikeSamsung('config-password', PASSWORD);
        const input = screen.getByTestId('config-password');
        expect(input.props.secureTextEntry).toBeUndefined();
        expect(screen.getByTestId('config-password-mask').props.children).toBe(
            MASK_CHAR.repeat(PASSWORD.length)
        );

        fireEvent.press(screen.getByTestId('config-password-ok'));
        expect(onUnlocked).toHaveBeenCalledTimes(1);
    });

    it('senha errada limpa o campo e a próxima digitação começa do zero', () => {
        const onUnlocked = jest.fn();
        render(
            <PasswordGate
                onUnlocked={onUnlocked}
                onClose={jest.fn()}
                passwordHash={djb2(PASSWORD)}
            />
        );
        typeLikeSamsung('config-password', 'errada');
        fireEvent.press(screen.getByTestId('config-password-ok'));
        expect(screen.getByTestId('config-password').props.value).toBe('');
        expect(screen.getByTestId('config-password-mask').props.children).toBe(
            ''
        );

        typeLikeSamsung('config-password', PASSWORD);
        fireEvent.press(screen.getByTestId('config-password-ok'));
        expect(onUnlocked).toHaveBeenCalledTimes(1);
    });

    it('supervisor do TEF: mostra bolinhas e responde com a senha real', () => {
        const supervisor = 'senha-dummy-supervisor';
        const prompt: TefPrompt = {
            kind: 'input_field',
            fieldId: 500,
            minLength: 0,
            maxLength: 20,
            message: 'Forneca o codigo do supervisor',
            currency: false,
        };
        const onReply = jest.fn();
        render(
            <TefPromptModal
                visible
                title="Menu admin TEF (110)"
                session={{ ...EMPTY_TEF_SESSION, prompt }}
                running
                result={null}
                onReply={onReply}
                onAbort={jest.fn()}
                onClose={jest.fn()}
                supervisorHash={djb2(supervisor)}
            />
        );
        typeLikeSamsung('tef-input', supervisor);
        const field = screen.getByTestId('tef-input');
        expect(field.props.secureTextEntry).toBeUndefined();
        expect(screen.getByTestId('tef-input-mask').props.children).toBe(
            MASK_CHAR.repeat(supervisor.length)
        );

        fireEvent.press(screen.getByTestId('tef-input-send'));
        expect(onReply).toHaveBeenCalledWith(supervisor);
    });

    it('Mostrar senha revela o texto e Ocultar volta às bolinhas', () => {
        render(
            <PasswordGate
                onUnlocked={jest.fn()}
                onClose={jest.fn()}
                passwordHash={djb2(PASSWORD)}
            />
        );
        typeLikeSamsung('config-password', 'abc');
        fireEvent.press(screen.getByTestId('config-password-toggle'));
        expect(screen.getByText('Ocultar senha')).toBeTruthy();
        expect(screen.getByTestId('config-password-mask').props.children).toBe(
            ''
        );
        fireEvent.press(screen.getByTestId('config-password-toggle'));
        expect(screen.getByText('Mostrar senha')).toBeTruthy();
        expect(screen.getByTestId('config-password-mask').props.children).toBe(
            MASK_CHAR.repeat(3)
        );
    });
});
