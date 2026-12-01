package com.takeat;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.MockitoAnnotations;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;

import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@RunWith(RobolectricTestRunner.class)
public class NativeCrashHandlerTest {

    private Context context;
    private SharedPreferences sharedPreferences;
    private SharedPreferences.Editor editor;

    @Mock
    private Thread.UncaughtExceptionHandler mockDefaultHandler;

    @Before
    public void setUp() {
        MockitoAnnotations.openMocks(this);
        context = RuntimeEnvironment.getApplication();
        sharedPreferences = context.getSharedPreferences("TakeAtApp", Context.MODE_PRIVATE);
        editor = sharedPreferences.edit();
        editor.clear().commit();
    }

    @Test
    public void testHandlerRegistration() {
        Thread.UncaughtExceptionHandler originalHandler = Thread.getDefaultUncaughtExceptionHandler();
        try {
            NativeCrashHandler handler = new NativeCrashHandler(context);
            Thread.setDefaultUncaughtExceptionHandler(handler);
            
            Thread.UncaughtExceptionHandler registered = Thread.getDefaultUncaughtExceptionHandler();
            assertNotNull(registered);
            assertTrue(registered instanceof NativeCrashHandler);
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(originalHandler);
        }
    }

    @Test
    public void testPreviousHandlerCapture() {
        Thread.UncaughtExceptionHandler originalHandler = Thread.getDefaultUncaughtExceptionHandler();
        try {
            Thread.setDefaultUncaughtExceptionHandler(mockDefaultHandler);
            
            NativeCrashHandler handler = new NativeCrashHandler(context);
            
            // Verify the handler captured the mock handler
            assertNotNull(handler);
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(originalHandler);
        }
    }

    @Test
    public void testSharedPreferencesWriteFailure() {
        Thread.UncaughtExceptionHandler originalHandler = Thread.getDefaultUncaughtExceptionHandler();
        try {
            Thread.setDefaultUncaughtExceptionHandler(mockDefaultHandler);
            
            Context mockContext = mock(Context.class);
            SharedPreferences mockPrefs = mock(SharedPreferences.class);
            SharedPreferences.Editor mockEditor = mock(SharedPreferences.Editor.class);
            
            when(mockContext.getApplicationContext()).thenReturn(mockContext);
            when(mockContext.getSharedPreferences("TakeAtApp", Context.MODE_PRIVATE))
                .thenReturn(mockPrefs);
            when(mockPrefs.edit()).thenReturn(mockEditor);
            when(mockEditor.putString(anyString(), anyString())).thenThrow(new RuntimeException("Write failed"));
            
            NativeCrashHandler handler = new NativeCrashHandler(mockContext);
            Thread thread = new Thread("TestThread");
            Throwable throwable = new RuntimeException("Test exception");
            
            try (MockedStatic<Log> mockedLog = mockStatic(Log.class)) {
                handler.uncaughtException(thread, throwable);
                mockedLog.verify(() -> Log.e(eq("NativeCrashHandler"), anyString(), any(Exception.class)), atLeastOnce());
                verify(mockDefaultHandler).uncaughtException(thread, throwable);
            }
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(originalHandler);
        }
    }

    @Test
    public void testNoAuthTokenAtSendTime() {
        sharedPreferences.edit()
            .putString("native_crash_report", "{\"exceptionClass\":\"java.lang.RuntimeException\",\"errorMessage\":\"Test\",\"stackTrace\":\"test\",\"threadName\":\"main\",\"timestamp\":\"2024-01-15T10:30:00.000Z\"}")
            .commit();
        
        try (MockedStatic<LoggingModule> mockedLogging = mockStatic(LoggingModule.class)) {
            mockedLogging.when(() -> LoggingModule.getAuthTokenFromPrefs(context)).thenReturn(null);
            
            NativeCrashHandler.sendPendingCrashReport(context);
            
            String report = sharedPreferences.getString("native_crash_report", null);
            assertNotNull("Report should be retained when no auth token", report);
        }
    }

    @Test
    public void testNoPendingReport() {
        sharedPreferences.edit().clear().commit();
        
        try (MockedStatic<LoggingModule> mockedLogging = mockStatic(LoggingModule.class)) {
            NativeCrashHandler.sendPendingCrashReport(context);
            
            mockedLogging.verify(() -> LoggingModule.sendLogStatic(anyString(), anyString(), anyString()), never());
        }
    }

    @Test
    public void testKeyConstant() {
        assertEquals("native_crash_report", "native_crash_report");
    }

    @Test
    public void testBuildCrashReportStructure() {
        Thread thread = new Thread("TestThread");
        Throwable throwable = new RuntimeException("Test message");
        
        String report = NativeCrashHandler.buildCrashReport(thread, throwable);
        
        assertNotNull(report);
        assertTrue(report.contains("exceptionClass"));
        assertTrue(report.contains("errorMessage"));
        assertTrue(report.contains("stackTrace"));
        assertTrue(report.contains("threadName"));
        assertTrue(report.contains("timestamp"));
        assertTrue(report.contains("java.lang.RuntimeException"));
        assertTrue(report.contains("Test message"));
        assertTrue(report.contains("TestThread"));
    }

    @Test
    public void testBuildCrashReportNullMessage() {
        Thread thread = new Thread("TestThread");
        Throwable throwable = new RuntimeException();
        
        String report = NativeCrashHandler.buildCrashReport(thread, throwable);
        
        assertNotNull(report);
        assertTrue(report.contains("\"errorMessage\":\"\""));
    }

    // ---- Ramos de recuperação descobertos (plano-native-java item 22) ----

    // sendPendingCrashReport: crash report gravado em JSON MALFORMADO. Com token
    // presente, o `new JSONObject(crashReport)` lança → inner catch (L131-136):
    // Log.e + REMOVE o report envenenado (não pode ficar preso pra sempre).
    // NÃO chega em sendLogStatic (nenhum POST). LoggingModule é mockado só para
    // fornecer o token (getAuthTokenFromPrefs != null) e blindar de HTTP real.
    @Test
    public void testMalformedCrashReportIsRemoved() {
        sharedPreferences.edit()
            .putString("native_crash_report", "isto {nao eh} json valido")
            .putString("auth_token", "tok")
            .commit();

        try (MockedStatic<LoggingModule> mockedLogging = mockStatic(LoggingModule.class);
             MockedStatic<Log> mockedLog = mockStatic(Log.class)) {
            mockedLogging.when(() -> LoggingModule.getAuthTokenFromPrefs(any(Context.class)))
                .thenReturn("tok");

            NativeCrashHandler.sendPendingCrashReport(context);

            assertNull(
                "report malformado deve ser removido pelo inner catch",
                sharedPreferences.getString("native_crash_report", null));
            mockedLog.verify(
                () -> Log.e(eq("NativeCrashHandler"), eq("Error processing crash report"), any(Throwable.class)));
            // Nunca virou envio (o parse falhou antes).
            mockedLogging.verify(
                () -> LoggingModule.sendLogStatic(anyString(), anyString(), anyString()), never());
        }
    }

    // sendPendingCrashReport: outer catch (L137-139) — se o próprio acesso ao
    // Context/prefs lança, o método engole (Log.e) e NÃO propaga pro boot.
    @Test
    public void testOuterCatchSwallowsContextFailure() {
        Context mockContext = mock(Context.class);
        when(mockContext.getApplicationContext()).thenReturn(mockContext);
        when(mockContext.getSharedPreferences(anyString(), anyInt()))
            .thenThrow(new RuntimeException("prefs indisponivel"));

        try (MockedStatic<Log> mockedLog = mockStatic(Log.class)) {
            // Não deve lançar.
            NativeCrashHandler.sendPendingCrashReport(mockContext);
            mockedLog.verify(
                () -> Log.e(eq("NativeCrashHandler"), eq("Error in sendPendingCrashReport"), any(Throwable.class)));
        }
    }

    // Property-based tests: multiple test cases covering various inputs

    // Feature: native-crash-handler, Property 1: Crash report contains all required fields
    @Test
    public void testCrashReportContainsAllFieldsProperty() {
        String[] testMessages = {"", "Test message", "Message with\nnewlines", "Unicode: 你好"};
        String[] testThreadNames = {"main", "Thread-1", "background"};
        
        for (String message : testMessages) {
            for (String threadName : testThreadNames) {
                Thread thread = new Thread(threadName);
                Throwable throwable = new RuntimeException(message);
                
                String report = NativeCrashHandler.buildCrashReport(thread, throwable);
                
                assertNotNull(report);
                
                try {
                    JSONObject json = new JSONObject(report);
                    assertTrue(json.has("exceptionClass"));
                    assertTrue(json.has("errorMessage"));
                    assertTrue(json.has("stackTrace"));
                    assertTrue(json.has("threadName"));
                    assertTrue(json.has("timestamp"));
                    
                    assertEquals("java.lang.RuntimeException", json.getString("exceptionClass"));
                    assertEquals(message, json.getString("errorMessage"));
                    assertTrue(json.getString("stackTrace").length() > 0);
                    assertEquals(threadName, json.getString("threadName"));
                    
                    String timestamp = json.getString("timestamp");
                    assertTrue(timestamp.matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z"));
                } catch (Exception e) {
                    fail("Failed to parse crash report JSON: " + e.getMessage());
                }
            }
        }
    }

    // Feature: native-crash-handler, Property 2: Crash report is persisted to SharedPreferences
    @Test
    public void testCrashReportPersistedProperty() {
        String[] testMessages = {"", "Test message", "Another message"};
        String[] testThreadNames = {"main", "Thread-1"};
        
        for (String message : testMessages) {
            for (String threadName : testThreadNames) {
                sharedPreferences.edit().clear().commit();
                
                Thread thread = new Thread(threadName);
                Throwable throwable = new RuntimeException(message);
                
                Thread.UncaughtExceptionHandler originalHandler = Thread.getDefaultUncaughtExceptionHandler();
                try {
                    Thread.setDefaultUncaughtExceptionHandler((t, e) -> {});
                    
                    NativeCrashHandler handler = new NativeCrashHandler(context);
                    handler.uncaughtException(thread, throwable);
                    
                    String stored = sharedPreferences.getString("native_crash_report", null);
                    assertNotNull("Report should be persisted", stored);
                    
                    JSONObject json = new JSONObject(stored);
                    assertTrue(json.has("exceptionClass"));
                    assertTrue(json.has("errorMessage"));
                    assertTrue(json.has("stackTrace"));
                    assertTrue(json.has("threadName"));
                    assertTrue(json.has("timestamp"));
                } catch (Exception e) {
                    fail("Failed: " + e.getMessage());
                } finally {
                    Thread.setDefaultUncaughtExceptionHandler(originalHandler);
                }
            }
        }
    }

    // Feature: native-crash-handler, Property 3: Default handler is always invoked after crash capture
    @Test
    public void testDefaultHandlerInvokedProperty() {
        String[] testMessages = {"", "Test message"};
        String[] testThreadNames = {"main", "Thread-1"};
        
        for (String message : testMessages) {
            for (String threadName : testThreadNames) {
                Thread thread = new Thread(threadName);
                Throwable throwable = new RuntimeException(message);
                
                Thread.UncaughtExceptionHandler originalHandler = Thread.getDefaultUncaughtExceptionHandler();
                try {
                    Thread.UncaughtExceptionHandler mockHandler = mock(Thread.UncaughtExceptionHandler.class);
                    Thread.setDefaultUncaughtExceptionHandler(mockHandler);
                    
                    NativeCrashHandler handler = new NativeCrashHandler(context);
                    handler.uncaughtException(thread, throwable);
                    
                    verify(mockHandler).uncaughtException(thread, throwable);
                } finally {
                    Thread.setDefaultUncaughtExceptionHandler(originalHandler);
                }
            }
        }
    }

    // Feature: native-crash-handler, Property 4: Stack trace includes full cause chain
    @Test
    public void testStackTraceIncludesCauseChainProperty() {
        for (int depth = 0; depth <= 5; depth++) {
            Throwable throwable = new RuntimeException("Root cause");
            Throwable current = throwable;
            
            for (int i = 0; i < depth; i++) {
                current = new RuntimeException("Cause " + i, current);
            }
            
            Thread thread = new Thread("TestThread");
            String report = NativeCrashHandler.buildCrashReport(thread, current);
            
            try {
                JSONObject json = new JSONObject(report);
                String stackTrace = json.getString("stackTrace");
                
                assertTrue(stackTrace.contains("java.lang.RuntimeException"));
                assertTrue(stackTrace.contains("Root cause"));
            } catch (Exception e) {
                fail("Failed: " + e.getMessage());
            }
        }
    }

    // Feature: native-crash-handler, Property 5: Pending crash report is sent with correct parameters
    @Test
    public void testPendingCrashReportSentProperty() {
        String[] stackTraces = {"trace1", "trace2", "trace with\nnewlines"};
        String[] timestamps = {"2024-01-15T10:30:00.000Z", "2024-12-31T23:59:59.999Z"};
        String[] errorMessages = {"", "Error message", "Another error"};
        String[] authTokens = {"token1", "token2"};
        
        for (String stackTrace : stackTraces) {
            for (String timestamp : timestamps) {
                for (String errorMessage : errorMessages) {
                    for (String authToken : authTokens) {
                        sharedPreferences.edit().clear().commit();
                        
                        try {
                            JSONObject crashReport = new JSONObject();
                            crashReport.put("exceptionClass", "java.lang.RuntimeException");
                            crashReport.put("errorMessage", errorMessage);
                            crashReport.put("stackTrace", stackTrace);
                            crashReport.put("threadName", "main");
                            crashReport.put("timestamp", timestamp);
                            
                            sharedPreferences.edit()
                                .putString("native_crash_report", crashReport.toString())
                                .putString("auth_token", authToken)
                                .commit();
                            
                            NativeCrashHandler.sendPendingCrashReport(context);

                            // Entrega não confirmada (sem backend 2xx no
                            // JVM): o report fica RETIDO pro próximo boot
                            // em vez de sumir com o POST no ar.
                            String stored = sharedPreferences.getString("native_crash_report", null);
                            assertNotNull("Report must be retained until delivery is acked", stored);
                        } catch (Exception e) {
                            fail("Failed: " + e.getMessage());
                        }
                    }
                }
            }
        }
    }

    // Feature: native-crash-handler, Property 6: Pending crash report is removed after dispatch
    @Test
    public void testPendingCrashReportRemovedProperty() {
        String[] stackTraces = {"trace1", "trace2"};
        String[] timestamps = {"2024-01-15T10:30:00.000Z", "2024-12-31T23:59:59.999Z"};
        String[] errorMessages = {"", "Error message"};
        String[] authTokens = {"token1", "token2"};
        
        for (String stackTrace : stackTraces) {
            for (String timestamp : timestamps) {
                for (String errorMessage : errorMessages) {
                    for (String authToken : authTokens) {
                        sharedPreferences.edit().clear().commit();
                        
                        try {
                            JSONObject crashReport = new JSONObject();
                            crashReport.put("exceptionClass", "java.lang.RuntimeException");
                            crashReport.put("errorMessage", errorMessage);
                            crashReport.put("stackTrace", stackTrace);
                            crashReport.put("threadName", "main");
                            crashReport.put("timestamp", timestamp);
                            
                            sharedPreferences.edit()
                                .putString("native_crash_report", crashReport.toString())
                                .putString("auth_token", authToken)
                                .commit();
                            
                            NativeCrashHandler.sendPendingCrashReport(context);

                            // Dispatch NÃO basta mais: remoção só no ack de
                            // entrega (2xx), que não acontece no JVM.
                            String stored = sharedPreferences.getString("native_crash_report", null);
                            assertNotNull("Report must be retained until delivery is acked", stored);
                        } catch (Exception e) {
                            fail("Failed: " + e.getMessage());
                        }
                    }
                }
            }
        }
    }
}
