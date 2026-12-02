package com.tablettakeat.staging;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.DisplayMetrics;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.webkit.WebViewAssetLoader;

import java.util.Locale;

/**
 * Equivalente de staging do com.tablettakeat (react-native-webview em tela cheia
 * apontando para o deploy da main). Aqui o build web fica embarcado em assets/www,
 * servido pelo WebViewAssetLoader na origem https://appassets.androidplatform.net,
 * ou, se START_URL foi informado no build (-PstartUrl=...), carrega essa URL.
 *
 * Sem FLAG_KEEP_SCREEN_ON de propósito: manter a tela ligada é papel do web app
 * (ESTR-288, Screen Wake Lock API), e o wrapper precisa deixar isso ser provado.
 *
 * Simulador de tela (botão no canto inferior direito): desenha o WebView com o
 * tamanho lógico (px de CSS) de outro tablet e o reduz para o tamanho físico
 * daquela tela, pela densidade real deste aparelho. Se a tela simulada for maior
 * que a deste aparelho, ela é reduzida para caber e o botão avisa.
 */
public class MainActivity extends Activity {
    private static final String TAG = "TabletStaging";
    private static final String EMBEDDED_URL =
            "https://" + WebViewAssetLoader.DEFAULT_DOMAIN + "/";
    private static final int REQUEST_CAMERA = 1;
    private static final String PREFS = "simulador";
    private static final String PREF_MODE = "mode";

    // Paisagem. 11" = Galaxy Tab A9+ (1920×1200, densidade 1,5); 8,7" = Tab A7
    // Lite / A9 / A11 (1340×800, densidade 1,33125); 7" = tablet 1024×600 (1,0).
    private static final String[] MODE_NAMES = {"Aparelho", "11\"", "8,7\"", "7\""};
    private static final String[] MODE_LABELS = {
            "Aparelho (tela inteira, sem simular)",
            "11\" — 1280×800",
            "8,7\" — 1007×601",
            "7\" — 1024×600",
    };
    private static final int[][] MODE_CSS = {null, {1280, 800}, {1007, 601}, {1024, 600}};
    private static final float[][] MODE_MM = {null, {236.9f, 148.1f}, {189.7f, 113.3f},
            {153.4f, 89.9f}};

    private WebView webView;
    private FrameLayout root;
    private TextView modeButton;
    private SharedPreferences prefs;
    private int mode;
    private PermissionRequest pendingPermission;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        mode = prefs.getInt(PREF_MODE, 0);

        webView = new WebView(this);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportMultipleWindows(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        // Igual ao app de produção: o react-native-webview liga os dois por
        // padrão (scalesPageToFit), e é isso que faz a meta viewport valer.
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/", new SpaAssetsHandler(getAssets()))
                .build();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return false;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                boolean wantsCamera = false;
                for (String resource : request.getResources()) {
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                        wantsCamera = true;
                    }
                }
                if (!wantsCamera) {
                    request.deny();
                    return;
                }
                if (hasCameraPermission()) {
                    request.grant(request.getResources());
                } else {
                    pendingPermission = request;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, REQUEST_CAMERA);
                }
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage msg) {
                Log.i(TAG, msg.messageLevel() + " " + msg.sourceId() + ":" + msg.lineNumber()
                        + " " + msg.message());
                return true;
            }
        });

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(buildModeButton());
        root.addOnLayoutChangeListener((v, left, top, right, bottom,
                                        oldLeft, oldTop, oldRight, oldBottom) -> {
            if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) {
                v.post(this::applyMode);
            }
        });
        setContentView(root);

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            String url = BuildConfig.START_URL.isEmpty() ? EMBEDDED_URL : BuildConfig.START_URL;
            Log.i(TAG, "loading " + url);
            webView.loadUrl(url);
        }
    }

    private TextView buildModeButton() {
        modeButton = new TextView(this);
        modeButton.setTextColor(Color.WHITE);
        modeButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        int padH = dp(10);
        int padV = dp(6);
        modeButton.setPadding(padH, padV, padH, padV);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0xB3000000);
        bg.setCornerRadius(dp(14));
        bg.setStroke(dp(1), 0x66FFFFFF);
        modeButton.setBackground(bg);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.END);
        lp.setMargins(dp(8), dp(8), dp(8), dp(8));
        modeButton.setLayoutParams(lp);
        modeButton.setOnClickListener(v -> new AlertDialog.Builder(this)
                .setTitle("Simular tela de tablet")
                .setSingleChoiceItems(MODE_LABELS, mode, (dialog, which) -> {
                    dialog.dismiss();
                    setMode(which);
                })
                .show());
        return modeButton;
    }

    private void setMode(int newMode) {
        if (newMode == mode) return;
        mode = newMode;
        prefs.edit().putInt(PREF_MODE, mode).apply();
        applyMode();
        // Recarrega para o index.html avaliar a tela do zero, como num boot.
        webView.reload();
    }

    private void applyMode() {
        int rootW = root.getWidth();
        int rootH = root.getHeight();
        if (rootW == 0 || rootH == 0) return;

        if (mode == 0 || MODE_CSS[mode] == null) {
            webView.setLayoutParams(new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            webView.setScaleX(1f);
            webView.setScaleY(1f);
            modeButton.setText("Tela: aparelho");
            return;
        }

        DisplayMetrics dm = getResources().getDisplayMetrics();
        boolean portrait = rootH > rootW;
        int cssW = MODE_CSS[mode][portrait ? 1 : 0];
        int cssH = MODE_CSS[mode][portrait ? 0 : 1];
        float mmW = MODE_MM[mode][portrait ? 1 : 0];
        float mmH = MODE_MM[mode][portrait ? 0 : 1];

        int widthPx = Math.round(cssW * dm.density);
        int heightPx = Math.round(cssH * dm.density);
        float physical = Math.min(mmW / 25.4f * dm.xdpi / widthPx,
                mmH / 25.4f * dm.ydpi / heightPx);
        float fit = Math.min((float) rootW / widthPx, (float) rootH / heightPx);
        float scale = Math.min(physical, fit);

        webView.setLayoutParams(new FrameLayout.LayoutParams(widthPx, heightPx, Gravity.CENTER));
        webView.setScaleX(scale);
        webView.setScaleY(scale);

        // 2% de folga: xdpi e arredondamentos fazem o 11" num 11" dar 99%.
        String size = physical <= fit * 1.02f
                ? "tamanho real"
                : String.format(Locale.ROOT, "%.0f%% do real, não cabe", 100f * fit / physical);
        modeButton.setText("Tela: " + MODE_NAMES[mode] + " (" + size + ")");
        Log.i(TAG, String.format(Locale.ROOT,
                "simulando %s: %dx%d css, escala %.3f (física %.3f, cabe %.3f), xdpi %.1f, densidade %.3f",
                MODE_NAMES[mode], cssW, cssH, scale, physical, fit, dm.xdpi, dm.density));
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemBars();
        }
    }

    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView.canGoBack()) {
            webView.goBack();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions,
                                           @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQUEST_CAMERA || pendingPermission == null) {
            return;
        }
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            pendingPermission.grant(pendingPermission.getResources());
        } else {
            pendingPermission.deny();
        }
        pendingPermission = null;
    }

    private boolean hasCameraPermission() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M
                || checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        webView.saveState(outState);
    }

    @Override
    protected void onDestroy() {
        webView.destroy();
        super.onDestroy();
    }
}
