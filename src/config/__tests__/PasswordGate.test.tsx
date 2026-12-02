// ABOUTME: Render do PasswordGate (Onda 3, RENDER) — senha correta libera,
// errada conta tentativa (3 fecham) e o lockout persistente do
// passwordThrottle barra até a senha certa. A senha REAL não vive no repo
// (P1 09/09): o hash é injetado com uma dummy do teste; djb2/checkPassword
// são reais. fileLogger mockado.
jest.mock('../../utils/fileLogger');

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    act,
    render,
    screen,
    fireEvent,
    waitFor,
} from '../../test-utils/renderHarness';
import React from 'react';
import { PasswordGate } from '../PasswordGate';
import { djb2 } from '../AppConfig';
import {
    loadThrottleState,
    saveThrottleState,
    THROTTLE_FREE_ATTEMPTS,
} from '../passwordThrottle';

const PASSWORD = 'senha-dummy-de-teste';
const PASSWORD_HASH = djb2(PASSWORD);

const setup = () => {
    const onUnlocked = jest.fn();
    const onClose = jest.fn();
    render(
        <PasswordGate
            onUnlocked={onUnlocked}
            onClose={onClose}
            passwordHash={PASSWORD_HASH}
        />
    );
    return { onUnlocked, onClose };
};

/** Deixa o load do throttle (AsyncStorage, microtask) assentar. */
const flushLoad = async () => {
    await act(async () => {});
};

describe('PasswordGate', () => {
    beforeEach(async () => {
        jest.clearAllMocks();
        await AsyncStorage.clear();
    });

    it('senha correta → onUnlocked, sem fechar', () => {
        const { onUnlocked, onClose } = setup();
        fireEvent.changeText(screen.getByTestId('config-password'), PASSWORD);
        fireEvent.press(screen.getByTestId('config-password-ok'));
        expect(onUnlocked).toHaveBeenCalledTimes(1);
        expect(onClose).not.toHaveBeenCalled();
    });

    it('senha errada 1×: mostra o contador (1/3), não libera, limpa o campo', () => {
        const { onUnlocked } = setup();
        const input = screen.getByTestId('config-password');
        fireEvent.changeText(input, 'errada');
        fireEvent.press(screen.getByTestId('config-password-ok'));
        expect(onUnlocked).not.toHaveBeenCalled();
        expect(screen.getByText('Senha incorreta (1/3)')).toBeTruthy();
        // Campo zerado após a tentativa.
        expect(screen.getByTestId('config-password').props.value).toBe('');
    });

    it('3 erros seguidos → onClose', () => {
        const { onClose } = setup();
        const ok = screen.getByTestId('config-password-ok');
        for (let i = 0; i < 3; i++) {
            fireEvent.changeText(screen.getByTestId('config-password'), 'nope');
            fireEvent.press(ok);
        }
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Senha incorreta (3/3)')).toBeTruthy();
    });

    it('onSubmitEditing (enter no teclado) também submete', () => {
        const { onUnlocked } = setup();
        const input = screen.getByTestId('config-password');
        fireEvent.changeText(input, PASSWORD);
        fireEvent(input, 'submitEditing');
        expect(onUnlocked).toHaveBeenCalledTimes(1);
    });

    it('botão Cancelar → onClose sem tentar senha', () => {
        const { onClose, onUnlocked } = setup();
        fireEvent.press(screen.getByText('Cancelar'));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onUnlocked).not.toHaveBeenCalled();
    });

    describe('lockout persistente (P1 09/09)', () => {
        it('erros de sessões anteriores acumulam: o limiar trava e persiste', async () => {
            // "Sessão anterior" deixou 4 erros no storage — o gesto/unmount
            // não zera mais nada.
            await saveThrottleState({
                failures: THROTTLE_FREE_ATTEMPTS - 1,
                lockStartedAt: null,
            });
            const { onUnlocked, onClose } = setup();
            await flushLoad();
            fireEvent.changeText(
                screen.getByTestId('config-password'),
                'errada'
            );
            fireEvent.press(screen.getByTestId('config-password-ok'));
            // 5º erro acumulado → lockout na tela; o gate fica aberto
            // mostrando a espera (não fecha, não valida).
            expect(screen.getByTestId('config-lockout')).toBeTruthy();
            expect(onClose).not.toHaveBeenCalled();
            expect(onUnlocked).not.toHaveBeenCalled();
            // E persistiu: uma "sessão" nova leria o lockout armado.
            const persisted = await loadThrottleState();
            expect(persisted.failures).toBe(THROTTLE_FREE_ATTEMPTS);
            expect(persisted.lockStartedAt).not.toBeNull();
        });

        it('lockout ativo no mount: mostra a espera e nem a senha certa valida', async () => {
            await saveThrottleState({
                failures: THROTTLE_FREE_ATTEMPTS,
                lockStartedAt: Date.now(),
            });
            const { onUnlocked } = setup();
            await waitFor(() =>
                expect(screen.getByTestId('config-lockout')).toBeTruthy()
            );
            expect(
                screen.getByText(/Muitas tentativas erradas\. Aguarde/)
            ).toBeTruthy();
            fireEvent.changeText(
                screen.getByTestId('config-password'),
                PASSWORD
            );
            fireEvent.press(screen.getByTestId('config-password-ok'));
            expect(onUnlocked).not.toHaveBeenCalled();
        });

        it('acerto zera o acumulado persistido', async () => {
            await saveThrottleState({
                failures: THROTTLE_FREE_ATTEMPTS - 1,
                lockStartedAt: null,
            });
            const { onUnlocked } = setup();
            await flushLoad();
            fireEvent.changeText(
                screen.getByTestId('config-password'),
                PASSWORD
            );
            fireEvent.press(screen.getByTestId('config-password-ok'));
            expect(onUnlocked).toHaveBeenCalledTimes(1);
            expect(await loadThrottleState()).toEqual({
                failures: 0,
                lockStartedAt: null,
            });
        });
    });
});
