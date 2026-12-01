package com.takeat;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Log;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

public class LoggingModule extends ReactContextBaseJavaModule {

    // volatile: escrito na thread JS (@ReactMethod) e no boot
    // (NativeCrashHandler), lido no worker de envio — sem barreira não há
    // happens-before. Token NUNCA público: escrita só pelo setter.
    private static volatile String sAuthToken = null;
    private static final String BASE_URL = "https://backend-gm.takeat.app";
    // Worker ÚNICO do transporte (15.7/0804): thread nova POR log virava
    // dezenas de threads numa rajada (ex.: fila indo pra dead-letter);
    // serial preserva a ordem dos logs e limita o custo. Daemon: nunca
    // segura o processo.
    private static final ExecutorService LOG_EXECUTOR =
            Executors.newSingleThreadExecutor(r -> {
                Thread t = new Thread(r, "TakeatRemoteLog");
                t.setDaemon(true);
                return t;
            });
    // Fonte: BuildConfig, a mesma do TotemConfigModule — no pos-app vinham
    // de setters que o JS nunca chamava, e todo log chegava ao backend com
    // appVersion/integrationName null.
    private static final String APP_VERSION = BuildConfig.VERSION_NAME;
    private static final String INTEGRATION_NAME = "totem";
    private static final String LOG_TAG = "LoggingModule";
    // Package-private: o NativeCrashHandler grava/lê o crash report no
    // MESMO prefs — renomear aqui sem o outro lado tornaria o report
    // pendente órfão (falha silenciosa).
    static final String PREFS_NAME = "TakeAtApp";
    private static final String PREFS_KEY_AUTH_TOKEN = "auth_token";
    private static final String PREFS_KEY_TERMINAL_ID = "terminal_id";
    private static final String PREFS_KEY_TRANSPORT_FAILURES = "log_transport_failures";

    // Terminal da tela oculta (sitefTerminal) — identifica o aparelho. Dois
    // totens da mesma loja já têm terminais distintos por exigência do SiTef.
    private static volatile String sTerminalId = null;

    // Uma subida de processo: separa "um totem reiniciou 12 vezes" de "12
    // totens reiniciaram". static final inicializa uma vez, antes de qualquer
    // método, sem corrida e sem Context.
    private static final String BOOT_ID = UUID.randomUUID().toString();

    LoggingModule(ReactApplicationContext context) {
        super(context);
    }

    @Override
    @NonNull
    public String getName() {
        return "LoggingModule";
    }

    /** BOOT_ID pro JS: o HELLO repassa ao webapp, que manda o MESMO bootId
     *  nos eventos dele — sem isto os dois lados de uma subida não se
     *  casavam no /logs/totem. */
    @Override
    public Map<String, Object> getConstants() {
        Map<String, Object> constants = new HashMap<>();
        constants.put("BOOT_ID", BOOT_ID);
        return constants;
    }

    /** Único caminho de escrita do token fora da bridge (boot: crash
     *  report pendente do NativeCrashHandler). */
    static void setStaticAuthToken(String token) {
        sAuthToken = token;
    }

    /** Resultado da entrega de um log (2xx do backend) — o crash report
     *  usa isto pra só apagar o pendente depois de o backend aceitar. */
    interface DeliveryCallback {
        void onResult(boolean delivered);
    }

    @ReactMethod
    public void setAuthToken(String token) {
        sAuthToken = token;
        try {
            SharedPreferences prefs =
                getReactApplicationContext()
                    .getSharedPreferences(
                        PREFS_NAME,
                        Context.MODE_PRIVATE
                    );
            prefs.edit()
                .putString(PREFS_KEY_AUTH_TOKEN, token)
                .apply();
        } catch (Exception e) {
            Log.e(
                LOG_TAG,
                "Failed to persist auth token",
                e
            );
        }
    }

    public static String getAuthTokenFromPrefs(
        Context context
    ) {
        try {
            SharedPreferences prefs =
                context.getSharedPreferences(
                    PREFS_NAME,
                    Context.MODE_PRIVATE
                );
            return prefs.getString(
                PREFS_KEY_AUTH_TOKEN, null
            );
        } catch (Exception e) {
            Log.e(
                LOG_TAG,
                "Failed to read auth token",
                e
            );
            return null;
        }
    }

    /** Persistido em prefs pelo mesmo motivo do token: `sendLogStatic` é
     *  estático e sem Context, e os emissores Java rodam no boot antes de o
     *  bundle RN carregar. O JS chama quando a config resolve. */
    @ReactMethod
    public void setTerminalId(String terminalId) {
        sTerminalId = terminalId;
        try {
            SharedPreferences prefs =
                getReactApplicationContext()
                    .getSharedPreferences(
                        PREFS_NAME,
                        Context.MODE_PRIVATE
                    );
            prefs.edit()
                .putString(PREFS_KEY_TERMINAL_ID, terminalId)
                .apply();
        } catch (Exception e) {
            Log.e(LOG_TAG, "Failed to persist terminal id", e);
        }
    }

    /** Semeia os statics no boot, antes do primeiro emissor do processo. */
    static void seedTerminalIdFromPrefs(Context context) {
        try {
            SharedPreferences prefs =
                context.getSharedPreferences(
                    PREFS_NAME,
                    Context.MODE_PRIVATE
                );
            sTerminalId = prefs.getString(PREFS_KEY_TERMINAL_ID, null);
            sPrefs = prefs;
            sTransportFailures =
                prefs.getInt(PREFS_KEY_TRANSPORT_FAILURES, 0);
        } catch (Exception e) {
            Log.e(LOG_TAG, "Failed to read terminal id", e);
        }
    }

    /**
     * Falhas de ENTREGA do próprio log, acumuladas. Relatar isto pelo canal
     * que está quebrado não funcionaria — então o contador vai de carona no
     * próximo evento que der certo, e a tela oculta o lê direto.
     *
     * Monotônico e persistido: o processo morre sem aviso (LibStuckRestart),
     * e um contador que zera no restart esconderia exatamente o caso em que
     * o canal falha em laço.
     */
    private static volatile SharedPreferences sPrefs = null;
    private static volatile int sTransportFailures = 0;

    private static synchronized void contarFalhaDeTransporte() {
        sTransportFailures += 1;
        try {
            if (sPrefs != null) {
                sPrefs.edit()
                    .putInt(PREFS_KEY_TRANSPORT_FAILURES, sTransportFailures)
                    .commit();
            }
        } catch (Throwable t) {
            // Contar falha nunca pode virar falha.
        }
    }

    /** Lido pelo painel Info da tela oculta. */
    @ReactMethod
    public void getLogTransportFailures(Promise promise) {
        promise.resolve(sTransportFailures);
    }

    /** Rota própria do totem: até a rc8 era a /pos/android/log, do
     *  takeat-pos-app, e o backend só guarda o que chega nesta. */
    private static final String LOG_PATH = "/waiter/totem/android/log";

    /**
     * Transporte ÚNICO do log remoto (POST no worker serial) — antes o
     * bloco de HTTP era clonado em sendLogStatic e logPaymentResult e já
     * tinha divergido. O payload NÃO vai pro logcat: em fluxo de pagamento
     * carrega dados de transação (adb no totem leria).
     */
    private static void postLog(JSONObject payload, String authToken) {
        postLog(payload, authToken, null);
    }

    private static void postLog(
        JSONObject payload,
        String authToken,
        DeliveryCallback callback
    ) {
        final Runnable task = () -> {
            boolean delivered = false;
            HttpURLConnection conn = null;
            try {
                URL url = new URL(BASE_URL + LOG_PATH);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);
                conn.setRequestProperty(
                    "Content-Type", "application/json"
                );
                conn.setRequestProperty(
                    "Authorization",
                    "Bearer " + authToken
                );
                conn.setDoOutput(true);
                byte[] body = payload.toString()
                    .getBytes("UTF-8");
                conn.getOutputStream().write(body);
                int responseCode = conn.getResponseCode();
                delivered = responseCode >= 200 && responseCode < 300;
                Log.d(LOG_TAG, "postLog response code: " + responseCode);
            } catch (Exception e) {
                Log.e(LOG_TAG, "postLog failed", e);
                contarFalhaDeTransporte();
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
            if (callback != null) {
                try {
                    callback.onResult(delivered);
                } catch (Exception e) {
                    Log.e(LOG_TAG, "delivery callback failed", e);
                    contarFalhaDeTransporte();
                }
            }
        };
        try {
            LOG_EXECUTOR.execute(task);
        } catch (RejectedExecutionException e) {
            // Executor estático nunca é desligado; guarda por segurança.
            Log.e(LOG_TAG, "postLog rejeitado pelo executor", e);
            contarFalhaDeTransporte();
            if (callback != null) {
                callback.onResult(false);
            }
        }
    }

    /**
     * Manda um log pro backend. O caller monta a string JSON de
     * bundleData; aqui só entram os campos de enriquecimento
     * (appVersion/integrationName) e o POST.
     */
    public static void sendLogStatic(
        String logType,
        String bundleData,
        String errorMessage
    ) {
        sendLogStatic(logType, bundleData, errorMessage, null);
    }

    public static void sendLogStatic(
        String logType,
        String bundleData,
        String errorMessage,
        DeliveryCallback callback
    ) {
        Log.d(LOG_TAG, "sendLogStatic called - logType: " + logType);
        if (sAuthToken == null) {
            Log.w(
                LOG_TAG,
                "Auth token not set, skipping log"
            );
            if (callback != null) {
                callback.onResult(false);
            }
            return;
        }
        try {
            JSONObject payload = new JSONObject();
            payload.put("logType", logType);
            payload.put(
                "bundleData",
                new JSONObject(bundleData)
            );
            payload.put("errorMessage", errorMessage);
            payload.put("appVersion", APP_VERSION);
            payload.put(
                "integrationName", INTEGRATION_NAME
            );
            // Aditivos: servidor antigo ignora o que não conhece.
            payload.put("terminalId", sTerminalId);
            payload.put("bootId", BOOT_ID);
            payload.put("logTransportFailures", sTransportFailures);
            postLog(payload, sAuthToken, callback);
        } catch (Exception e) {
            Log.e(LOG_TAG, "sendLogStatic failed", e);
            contarFalhaDeTransporte();
            if (callback != null) {
                callback.onResult(false);
            }
        }
    }

    @ReactMethod
    public void sendLog(
        String logType,
        String bundleData,
        String errorMessage,
        ReadableMap options
    ) {
        sendLogStatic(logType, bundleData, errorMessage);
    }

    /** Variante com ack de entrega: resolve true SÓ com 2xx do backend —
     *  o crash report JS retém o pendente até a entrega confirmar. */
    @ReactMethod
    public void sendLogAck(
        String logType,
        String bundleData,
        String errorMessage,
        Promise promise
    ) {
        sendLogStatic(logType, bundleData, errorMessage, promise::resolve);
    }

    static final String TRACE_EXPORT_DIR = "trace-tef";
    private static final String TRACE_DOWNLOADS_DIR = "TakeatTotem";
    private static final int TRACE_SEARCH_DEPTH = 4;

    /**
     * Junta o trace da CliSiTef ({@code CliSiTef.dmp.N}, criptografado — só o
     * suporte da Fiserv lê) num zip que o gerenciador de arquivos alcança. O
     * original mora no files/ privado, e o APK de produção não é debuggable
     * nem tem backup. No Android 10+ o zip vai pro Download/ público pelo
     * MediaStore (o Android 11+ esconde o Android/data dos gerenciadores);
     * abaixo disso (K2, API 25) fica no diretório externo do app, que lá
     * ainda aparece e dispensa a permissão de escrita.
     */
    @ReactMethod
    public void exportTefTrace(Promise promise) {
        Context context = getReactApplicationContext();
        File dataDir = new File(context.getApplicationInfo().dataDir);
        List<File> found = new ArrayList<>();
        collectTraceFiles(dataDir, TRACE_SEARCH_DEPTH, found);
        WritableMap result = Arguments.createMap();
        result.putString("searched", dataDir.getAbsolutePath());
        WritableArray files = Arguments.createArray();
        result.putArray("files", files);
        if (found.isEmpty()) {
            promise.resolve(result);
            return;
        }
        String stamp = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date());
        String name = "trace-tef-" + stamp + ".zip";
        try {
            List<String> zipped;
            String path;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                String relativePath = Environment.DIRECTORY_DOWNLOADS + "/" + TRACE_DOWNLOADS_DIR;
                ContentResolver resolver = context.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                values.put(MediaStore.MediaColumns.MIME_TYPE, "application/zip");
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath);
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    throw new IOException("MediaStore recusou criar " + name);
                }
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) {
                        throw new IOException("MediaStore não abriu " + name);
                    }
                    zipped = zipTraceFiles(dataDir, found, out);
                } catch (IOException | RuntimeException e) {
                    resolver.delete(uri, null, null);
                    throw e;
                }
                values.clear();
                values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(uri, values, null, null);
                path = relativePath + "/" + name;
            } else {
                File external = context.getExternalFilesDir(null);
                if (external == null) {
                    throw new IOException("armazenamento externo indisponível");
                }
                File dir = new File(external, TRACE_EXPORT_DIR);
                if (!dir.isDirectory() && !dir.mkdirs()) {
                    throw new IOException("não criou " + dir.getAbsolutePath());
                }
                File target = new File(dir, name);
                try (OutputStream out = new FileOutputStream(target)) {
                    zipped = zipTraceFiles(dataDir, found, out);
                }
                path = target.getAbsolutePath();
            }
            for (String entry : zipped) {
                files.pushString(entry);
            }
            result.putString("path", path);
            promise.resolve(result);
        } catch (IOException e) {
            promise.reject("TRACE_EXPORT_FAILED", e.getMessage(), e);
        }
    }

    /** Grava cada arquivo de {@code found} no zip, com o caminho relativo a
     *  {@code root} como nome da entrada. Devolve os nomes gravados. */
    static List<String> zipTraceFiles(File root, List<File> found, OutputStream out)
            throws IOException {
        List<String> zipped = new ArrayList<>();
        String rootPath = root.getAbsolutePath() + File.separator;
        ZipOutputStream zip = new ZipOutputStream(out);
        byte[] buffer = new byte[8192];
        for (File src : found) {
            String relative = src.getAbsolutePath().substring(rootPath.length());
            zip.putNextEntry(new ZipEntry(relative));
            try (InputStream in = new FileInputStream(src)) {
                int read;
                while ((read = in.read(buffer)) != -1) {
                    zip.write(buffer, 0, read);
                }
            }
            zip.closeEntry();
            zipped.add(relative);
        }
        zip.finish();
        return zipped;
    }

    static void collectTraceFiles(File dir, int depth, List<File> out) {
        File[] entries = dir.listFiles();
        if (entries == null) {
            return;
        }
        for (File entry : entries) {
            if (entry.isDirectory()) {
                if (depth > 0) {
                    collectTraceFiles(entry, depth - 1, out);
                }
            } else if (entry.getName().toLowerCase(Locale.US).contains(".dmp")) {
                out.add(entry);
            }
        }
    }
}
