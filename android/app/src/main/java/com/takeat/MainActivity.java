package com.takeat;

import android.content.Intent;
import android.graphics.Rect;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;

import com.facebook.react.ReactActivity;
import com.facebook.react.ReactActivityDelegate;
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint;
import com.facebook.react.defaults.DefaultReactActivityDelegate;

public class MainActivity extends ReactActivity {

  /** Watchdog (KeepAliveService) lê este flag para saber se a UI está viva. */
  public static volatile boolean isResumed = false;

  /**
   * IME no ar? Enquanto true, NÃO aplicamos fullscreen/hide-navigation: se a
   * janela-alvo do IME é fullscreen (imersiva), o teclado sobe COLAPSADO
   * (dumpsys: mInputShown=true mas o painel vira ~58px). Isso acontece no
   * TefPromptModal porque a CliSiTef faz setActivity(MainActivity) e o foco
   * de input vai pra janela imersiva da MainActivity. O KeyboardModule liga
   * isto no forceShow e desliga no hide. As barras reaparecem SÓ durante a
   * digitação (não permanente) — kiosk volta ao imersivo ao fechar o teclado.
   */
  private static volatile boolean sImeActive = false;

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  @Override
  protected String getMainComponentName() {
    // Deve casar com "name" do app.json (chave do AppRegistry.registerComponent).
    return "TotemTakeat";
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(null);
    // Totem: tela nunca apaga enquanto a activity existir. O fullscreen é
    // feito SÓ via systemUiVisibility (applyImmersiveMode); NÃO usar a window
    // flag FLAG_FULLSCREEN — no Android 7 (API 25) ela impede o soft keyboard
    // de subir dentro dos dialogs (RN Modal: senha da config, campos do TEF).
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    // Diálogo/overlay de SISTEMA pode derrubar o immersive SEM devolver o
    // foco pra activity (visto 06/08: diálogo de tampa aberta do Sunmi OS
    // deixa a nav bar exposta — achado 02/0806); o onWindowFocusChanged
    // sozinho não cobre. Com IMMERSIVE_STICKY a revelação transitória por
    // swipe NÃO dispara este listener (doc do Android), então reaplicar
    // aqui não briga com o sticky. Guard do IME: reaplicar fullscreen com
    // o teclado no ar o colapsa (mesma regra do resto da classe).
    getWindow()
        .getDecorView()
        .setOnSystemUiVisibilityChangeListener(
            visibility -> {
              if (!sImeActive
                  && (visibility & View.SYSTEM_UI_FLAG_HIDE_NAVIGATION) == 0) {
                applyImmersiveMode();
              }
            });
    KeepAliveService.start(this);
  }

  @Override
  protected void onStart() {
    super.onStart();
    KeepAliveService.noteActivityStarted();
  }

  @Override
  protected void onUserLeaveHint() {
    super.onUserLeaveHint();
    KeepAliveService.noteUserLeaving();
  }

  @Override
  protected void onStop() {
    super.onStop();
    KeepAliveService.noteActivityStopped();
  }

  @Override
  protected void onResume() {
    super.onResume();
    isResumed = true;
    // Watchdog: cada retomada renova a janela de grace do heartbeat JS —
    // os timers do RN pausam com o host pausado (diálogo USB do pinpad),
    // então a última batida pode ser antiga sem o JS estar em wedge.
    KeepAliveService.noteActivityResumed();
    // Com um RN Modal aberto (tela oculta, senha, TEF) o foco volta pra
    // janela do Dialog e o onWindowFocusChanged(true) daqui não chega.
    KioskCover.hide();
    applyImmersiveMode();
    // Kiosk: entra em lock task se o app for device owner.
    KioskModule.enterKioskIfOwner(this);
  }

  @Override
  protected void onPause() {
    super.onPause();
    isResumed = false;
  }

  @Override
  public void onWindowFocusChanged(boolean hasFocus) {
    super.onWindowFocusChanged(hasFocus);
    if (hasFocus) {
      KioskCover.hide();
    }
    if (hasFocus && !isImeVisible()) {
      // Immersive sticky se perde ao abrir dialogs — reaplicar. MAS não
      // enquanto o teclado está no ar: reaplicar systemUiVisibility com o
      // IME visível pode reesconde-lo (o teclado tem que persistir nos
      // campos de senha/TEF do K2). Sem IME → garante que o modo-teclado
      // não ficou preso (safety se um hide() não chegou).
      sImeActive = false;
      applyImmersiveMode();
    }
  }

  /**
   * Liga/desliga o "modo teclado" (suprime fullscreen p/ o IME compor) e
   * reaplica o system UI. Chamado pelo KeyboardModule no forceShow/hide.
   */
  public void setImeActive(boolean active) {
    sImeActive = active;
    runOnUiThread(this::applyImmersiveMode);
  }

  /**
   * Teclado visível? Heurística pela sobra de altura entre o frame visível
   * e a altura total do decorView (o IME ocupa a parte de baixo). Threshold
   * ~15% da tela evita falso-positivo de status/nav bar.
   */
  private boolean isImeVisible() {
    View decor = getWindow().getDecorView();
    Rect visible = new Rect();
    decor.getWindowVisibleDisplayFrame(visible);
    int screenHeight = decor.getHeight();
    if (screenHeight == 0) {
      return false;
    }
    int keypad = screenHeight - visible.bottom;
    return keypad > screenHeight * 0.15;
  }

  private void applyImmersiveMode() {
    if (sImeActive) {
      // Modo teclado: sem FULLSCREEN/HIDE_NAVIGATION (senão o IME colapsa
      // quando ancorado na janela imersiva da MainActivity). LAYOUT_STABLE
      // mantém o layout previsível enquanto as barras aparecem.
      getWindow()
          .getDecorView()
          .setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
      return;
    }
    getWindow()
        .getDecorView()
        .setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
  }

  /**
   * Returns the instance of the {@link ReactActivityDelegate}. Here we use a util class {@link
   * DefaultReactActivityDelegate} which allows you to easily enable Fabric and Concurrent React
   * (aka React 18) with two boolean flags.
   */
  @Override
  protected ReactActivityDelegate createReactActivityDelegate() {
    return new DefaultReactActivityDelegate(
        this,
        getMainComponentName(),
        DefaultNewArchitectureEntryPoint.getFabricEnabled(), // fabricEnabled
        DefaultNewArchitectureEntryPoint.getConcurrentReactEnabled() // concurrentRootEnabled
        );
  }
}
