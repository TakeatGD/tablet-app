// ABOUTME: Render da Splash (Onda 3, RENDER) — dois usos: config carregando
// (mínima, sem versão) e overlay de erro sobre o WebView (mensagem de
// reconexão + versão). Comportamento puro de props → JSX.
import { render, screen } from '../../test-utils/renderHarness';
import React from 'react';
import { Splash } from '../Splash';

describe('Splash', () => {
    it('uso mínimo (config carregando): título + spinner, SEM erro e SEM versão', () => {
        render(<Splash />);
        expect(screen.getByText('Totem Takeat')).toBeTruthy();
        expect(screen.queryByText(/Sem conexão/)).toBeNull();
        expect(screen.queryByText(/^v\./)).toBeNull();
    });

    it('showError → mostra o aviso de reconexão', () => {
        render(<Splash showError />);
        expect(screen.getByText('Sem conexão. Reconectando...')).toBeTruthy();
    });

    it('showError=false explícito → sem aviso', () => {
        render(<Splash showError={false} version="9.9.9" />);
        expect(screen.queryByText(/Sem conexão/)).toBeNull();
    });

    it('version definida → renderiza "v.<version>"', () => {
        render(<Splash version="0.1.0" />);
        expect(screen.getByText('v.0.1.0')).toBeTruthy();
    });

    it('overlay completo: erro + versão juntos', () => {
        render(<Splash showError version="1.2.3" />);
        expect(screen.getByText('Totem Takeat')).toBeTruthy();
        expect(screen.getByText('Sem conexão. Reconectando...')).toBeTruthy();
        expect(screen.getByText('v.1.2.3')).toBeTruthy();
    });
});
