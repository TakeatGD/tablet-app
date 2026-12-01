// ABOUTME: Wrapper do KeyboardModule nativo — força o soft IME a subir no
// K2, onde o teclado de hardware embutido (rk29-keypad) faz o Android
// suprimir o teclado virtual no foco normal do TextInput. Chamar no onFocus
// dos campos críticos (senha da config, campos do TEF).
import { NativeModules } from 'react-native';

interface KeyboardNative {
    forceShow(reactTag: number): void;
    hide(): void;
}

const native = NativeModules.KeyboardModule as KeyboardNative | undefined;

/** Força o teclado virtual sobre o TextInput do `reactTag`. No-op fora do
 *  device (emulador/mock sem o módulo nativo). Passe `e.nativeEvent.target`
 *  do onFocus: o campo vive num RN Modal (Dialog), então o nativo resolve a
 *  view pelo tag — `getCurrentFocus()` da Activity é null nesse caso. O lado
 *  nativo reagenda o show em 0/150/400 ms, então não precisa de defer aqui. */
export const forceShowKeyboard = (reactTag?: number): void => {
    if (typeof reactTag === 'number') {
        native?.forceShow(reactTag);
    }
};

/** Esconde o teclado — chamar no onBlur/desmontagem dos campos. O
 *  SHOW_FORCED pode deixar um teclado "zumbi" pendurado sem isto. */
export const hideKeyboard = (): void => {
    native?.hide();
};
