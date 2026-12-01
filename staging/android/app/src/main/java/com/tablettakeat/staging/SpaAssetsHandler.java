package com.tablettakeat.staging;

import android.content.res.AssetManager;
import android.webkit.WebResourceResponse;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.webkit.WebViewAssetLoader;

import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * Serve o build do Vite (assets/www) como se fosse um site estático em https,
 * devolvendo index.html para qualquer rota desconhecida (BrowserRouter).
 */
final class SpaAssetsHandler implements WebViewAssetLoader.PathHandler {
    private static final String ROOT = "www/";
    private static final String INDEX = "index.html";
    private static final Map<String, String> MIME = new HashMap<>();

    static {
        MIME.put("html", "text/html");
        MIME.put("js", "text/javascript");
        MIME.put("mjs", "text/javascript");
        MIME.put("css", "text/css");
        MIME.put("json", "application/json");
        MIME.put("svg", "image/svg+xml");
        MIME.put("png", "image/png");
        MIME.put("jpg", "image/jpeg");
        MIME.put("jpeg", "image/jpeg");
        MIME.put("gif", "image/gif");
        MIME.put("webp", "image/webp");
        MIME.put("ico", "image/x-icon");
        MIME.put("woff", "font/woff");
        MIME.put("woff2", "font/woff2");
        MIME.put("ttf", "font/ttf");
        MIME.put("otf", "font/otf");
        MIME.put("txt", "text/plain");
        MIME.put("webmanifest", "application/manifest+json");
        MIME.put("wasm", "application/wasm");
    }

    private final AssetManager assets;

    SpaAssetsHandler(@NonNull AssetManager assets) {
        this.assets = assets;
    }

    @Nullable
    @Override
    public WebResourceResponse handle(@NonNull String path) {
        String relative = path.isEmpty() || path.endsWith("/") ? path + INDEX : path;
        InputStream stream = open(relative);
        if (stream == null) {
            relative = INDEX;
            stream = open(relative);
        }
        if (stream == null) {
            return null;
        }
        return new WebResourceResponse(mimeFor(relative), "utf-8", stream);
    }

    @Nullable
    private InputStream open(String relative) {
        try {
            return assets.open(ROOT + relative);
        } catch (IOException e) {
            return null;
        }
    }

    private static String mimeFor(String relative) {
        int dot = relative.lastIndexOf('.');
        String ext = dot >= 0 ? relative.substring(dot + 1).toLowerCase() : "";
        String mime = MIME.get(ext);
        return mime != null ? mime : "application/octet-stream";
    }
}
