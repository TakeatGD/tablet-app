package com.takeat;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

/**
 * Capa do kiosk simulado: no instante em que alguém tira o totem da tela
 * (HOME, recentes, outro app), uma janela "Sobrepor a outros apps" cobre a
 * tela inteira e engole os toques enquanto a MainActivity volta. Sem ela a
 * tela inicial ficava ~1,4 s exposta e tocável.
 *
 * <p>Some quando a MainActivity recupera o foco — ou sozinha em
 * {@link #MAX_VISIBLE_MS}, para que uma falha no relaunch nunca deixe o
 * aparelho coberto. Não cobre a barra de status nem a de notificações: o
 * sistema as desenha acima de qualquer app.
 */
final class KioskCover {

  private static final String TAG = "KioskCover";
  static final long MAX_VISIBLE_MS = 3_000L;
  /** Depois de uma capa que estourou o prazo, ela não volta por isto: o
   *  relaunch está falhando, e uma capa piscando sem parar impediria o
   *  técnico de mexer no aparelho. */
  static final long COOLDOWN_AFTER_TIMEOUT_MS = 60_000L;

  private static final Handler main = new Handler(Looper.getMainLooper());
  // Só tocados na main thread.
  private static View cover;
  private static long suppressedUntilMs = 0L;

  private static final Runnable autoHide =
      () -> {
        Log.w(TAG, "totem não voltou a tempo — capa removida");
        suppressedUntilMs = SystemClock.uptimeMillis() + COOLDOWN_AFTER_TIMEOUT_MS;
        removeNow();
      };

  private KioskCover() {}

  static boolean canShow(Context context) {
    return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
        && Settings.canDrawOverlays(context);
  }

  static void show(Context context) {
    Context app = context.getApplicationContext();
    main.post(
        () -> {
          if (cover != null
              || SystemClock.uptimeMillis() < suppressedUntilMs
              || !canShow(app)) {
            return;
          }
          View view = build(app);
          try {
            windowManager(app).addView(view, layoutParams());
            cover = view;
            main.postDelayed(autoHide, MAX_VISIBLE_MS);
          } catch (RuntimeException e) {
            Log.w(TAG, "capa não entrou: " + e.getMessage());
          }
        });
  }

  /** Seam de teste: estado estático entre testes. */
  static void resetForTest() {
    removeNow();
    suppressedUntilMs = 0L;
  }

  static boolean isShowingForTest() {
    return cover != null;
  }

  /** O totem voltou à frente: tira a capa e encerra qualquer castigo. */
  static void hide() {
    main.post(
        () -> {
          suppressedUntilMs = 0L;
          removeNow();
        });
  }

  private static void removeNow() {
    main.removeCallbacks(autoHide);
    View view = cover;
    cover = null;
    if (view == null) {
      return;
    }
    try {
      windowManager(view.getContext()).removeViewImmediate(view);
    } catch (RuntimeException e) {
      Log.w(TAG, "capa não saiu: " + e.getMessage());
    }
  }

  private static WindowManager windowManager(Context context) {
    return (WindowManager) context.getSystemService(Context.WINDOW_SERVICE);
  }

  @SuppressWarnings("deprecation") // TYPE_PHONE: só abaixo da API 26, onde canShow já barra
  private static WindowManager.LayoutParams layoutParams() {
    int type =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            : WindowManager.LayoutParams.TYPE_PHONE;
    WindowManager.LayoutParams params =
        new WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.OPAQUE);
    params.gravity = Gravity.TOP | Gravity.START;
    return params;
  }

  /** Mesma cara da Splash do app (vermelho Takeat, título e spinner). */
  private static View build(Context context) {
    LinearLayout layout = new LinearLayout(context);
    layout.setOrientation(LinearLayout.VERTICAL);
    layout.setGravity(Gravity.CENTER);
    layout.setBackgroundColor(Color.parseColor("#c8131b"));
    layout.setClickable(true);

    TextView title = new TextView(context);
    title.setText("Totem Takeat");
    title.setTextColor(Color.WHITE);
    title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 28);
    layout.addView(title);

    ProgressBar spinner = new ProgressBar(context);
    spinner.setIndeterminate(true);
    spinner.setIndeterminateTintList(ColorStateList.valueOf(Color.WHITE));
    layout.addView(spinner);
    return layout;
  }
}
