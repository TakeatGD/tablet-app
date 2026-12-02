package com.takeat;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONObject;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

public class NativeCrashHandler implements Thread.UncaughtExceptionHandler {

    private static final String LOG_TAG = "NativeCrashHandler";
    // Prefs compartilhado com o LoggingModule (fonte única do nome).
    private static final String PREFS_NAME = LoggingModule.PREFS_NAME;
    private static final String PREFS_KEY = "native_crash_report";

    private final Context context;
    private final Thread.UncaughtExceptionHandler defaultHandler;

    public NativeCrashHandler(Context context) {
        this.context = context.getApplicationContext();
        this.defaultHandler = Thread.getDefaultUncaughtExceptionHandler();
    }

    @Override
    public void uncaughtException(Thread thread, Throwable throwable) {
        try {
            String crashReport = buildCrashReport(thread, throwable);
            try {
                SharedPreferences prefs = context.getSharedPreferences(
                    PREFS_NAME,
                    Context.MODE_PRIVATE
                );
                prefs.edit()
                    .putString(PREFS_KEY, crashReport)
                    .commit();
            } catch (Exception e) {
                Log.e(LOG_TAG, "Failed to write crash report to SharedPreferences", e);
            }
        } catch (Exception e) {
            Log.e(LOG_TAG, "Error in uncaughtException handler", e);
        }

        if (defaultHandler != null) {
            defaultHandler.uncaughtException(thread, throwable);
        } else {
            System.exit(1);
        }
    }

    static String buildCrashReport(Thread thread, Throwable throwable) {
        try {
            String exceptionClass = throwable.getClass().getName();
            String errorMessage = throwable.getMessage() != null ? throwable.getMessage() : "";
            String stackTrace = getFullStackTrace(throwable);
            String threadName = thread.getName();
            String timestamp = getCurrentTimestampISO8601();

            JSONObject report = new JSONObject();
            report.put("exceptionClass", exceptionClass);
            report.put("errorMessage", errorMessage);
            report.put("stackTrace", stackTrace);
            report.put("threadName", threadName);
            report.put("timestamp", timestamp);

            return report.toString();
        } catch (Exception e) {
            Log.e(LOG_TAG, "Error building crash report", e);
            return "{}";
        }
    }

    private static String getFullStackTrace(Throwable throwable) {
        StringWriter sw = new StringWriter();
        PrintWriter pw = new PrintWriter(sw);
        throwable.printStackTrace(pw);
        pw.close();
        return sw.toString();
    }

    private static String getCurrentTimestampISO8601() {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date());
    }

    public static void sendPendingCrashReport(Context context) {
        try {
            Context appContext = context.getApplicationContext();
            SharedPreferences prefs = appContext.getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
            );

            String crashReport = prefs.getString(PREFS_KEY, null);
            if (crashReport == null) {
                return;
            }

            String authToken = LoggingModule.getAuthTokenFromPrefs(appContext);
            if (authToken == null) {
                return;
            }

            try {
                JSONObject reportJson = new JSONObject(crashReport);
                String stackTrace = reportJson.optString("stackTrace", "");
                String timestamp = reportJson.optString("timestamp", "");
                String errorMessage = reportJson.optString("errorMessage", "");

                JSONObject bundleData = new JSONObject();
                bundleData.put("stackTrace", stackTrace);
                bundleData.put("timestamp", timestamp);

                LoggingModule.setStaticAuthToken(authToken);
                // O report só sai das prefs DEPOIS do ack de entrega
                // (2xx) — boot sem rede/backend fora mantém o pendente
                // pro próximo boot em vez de perdê-lo.
                LoggingModule.sendLogStatic(
                    "native_crash_report",
                    bundleData.toString(),
                    errorMessage,
                    delivered -> {
                        if (!delivered) {
                            Log.w(LOG_TAG,
                                "crash report nao entregue - mantido");
                            return;
                        }
                        prefs.edit()
                            .remove(PREFS_KEY)
                            .commit();
                    }
                );
            } catch (Exception e) {
                Log.e(LOG_TAG, "Error processing crash report", e);
                prefs.edit()
                    .remove(PREFS_KEY)
                    .commit();
            }
        } catch (Exception e) {
            Log.e(LOG_TAG, "Error in sendPendingCrashReport", e);
        }
    }
}
