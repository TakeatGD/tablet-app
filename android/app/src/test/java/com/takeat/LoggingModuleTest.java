package com.takeat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import com.facebook.react.bridge.ReactApplicationContext;
import com.takeat.support.NativeReflect;

import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.runner.RunWith;
import org.mockito.MockedStatic;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Cobre a lógica JVM-testável do {@link LoggingModule} (plano-native-java item
 * 21): montagem/gating do log e a persistência/leitura do token — SEM o POST
 * HTTP real ({@code postLog}, T2, thread de rede para {@code backend-gm}).
 *
 * <p>Robolectric fornece {@link SharedPreferences} reais e o shadow de
 * {@code android.util.Log}. O caminho feliz de {@code sendLogStatic} (payload
 * válido → {@code postLog}) NÃO é exercitado aqui de propósito: dispararia uma
 * thread HTTP real. Asseveramos os dois ramos que NÃO chamam {@code postLog}
 * (token ausente, bundleData inválido).
 */
@RunWith(RobolectricTestRunner.class)
public class LoggingModuleTest {

  private Context appContext;
  private SharedPreferences prefs;

  @Before
  public void setUp() {
    appContext = RuntimeEnvironment.getApplication();
    prefs = appContext.getSharedPreferences("TakeAtApp", Context.MODE_PRIVATE);
    prefs.edit().clear().commit();
    // Isola o estado estático entre casos.
    NativeReflect.setStaticField(LoggingModule.class, "sAuthToken", null);
  }

  @After
  public void tearDown() {
    NativeReflect.setStaticField(LoggingModule.class, "sAuthToken", null);
  }

  private LoggingModule moduleWithPrefs(SharedPreferences backing) {
    ReactApplicationContext rac = mock(ReactApplicationContext.class);
    when(rac.getSharedPreferences("TakeAtApp", Context.MODE_PRIVATE))
        .thenReturn(backing);
    return new LoggingModule(rac);
  }

  @Test
  public void getName_ehLoggingModule() {
    assertEquals("LoggingModule", moduleWithPrefs(prefs).getName());
  }

  /** O BOOT_ID exposto ao JS é o MESMO que vai no payload do shell. */
  @Test
  public void getConstants_exponeOBootIdDoProcesso() {
    Object exposed = moduleWithPrefs(prefs).getConstants().get("BOOT_ID");
    Object processBootId = NativeReflect.getStaticField(LoggingModule.class, "BOOT_ID");
    assertEquals(processBootId, exposed);
    assertEquals(36, ((String) exposed).length());
  }

  /** setStaticAuthToken é o único caminho de escrita fora da bridge (boot). */
  @Test
  public void setStaticAuthToken_gravaCampoEstatico() {
    LoggingModule.setStaticAuthToken("boot-token");
    assertEquals(
        "boot-token", NativeReflect.getStaticField(LoggingModule.class, "sAuthToken"));
  }

  /** setAuthToken escreve o static E persiste no prefs (mesmo prefs do crash report). */
  @Test
  public void setAuthToken_escreveStaticEPersisteNoPrefs() {
    LoggingModule mod = moduleWithPrefs(prefs);

    mod.setAuthToken("tok-123");

    assertEquals("tok-123", NativeReflect.getStaticField(LoggingModule.class, "sAuthToken"));
    assertEquals("tok-123", prefs.getString("auth_token", null));
  }

  /**
   * Se a persistência lança, o static JÁ foi escrito antes do try e a exceção é
   * engolida (Log.e) — o token em memória não se perde por causa de I/O.
   */
  @Test
  public void setAuthToken_prefsLanca_engoleEmantemStatic() {
    SharedPreferences boom = mock(SharedPreferences.class);
    when(boom.edit()).thenThrow(new RuntimeException("prefs quebrou"));
    LoggingModule mod = moduleWithPrefs(boom);

    try (MockedStatic<Log> log = mockStatic(Log.class)) {
      mod.setAuthToken("tok-x");
      log.verify(() -> Log.e(eq("LoggingModule"), anyString(), any(Throwable.class)));
    }

    assertEquals("tok-x", NativeReflect.getStaticField(LoggingModule.class, "sAuthToken"));
  }

  /** Sem token o envio dá skip, mas o callback de entrega TEM que ouvir
   *  false — é o que segura o crash report retido em vez de órfão. */
  @Test
  public void sendLogStatic_semToken_callbackRecebeFalse() {
    final boolean[] result = {true};
    try (MockedStatic<Log> log = mockStatic(Log.class)) {
      LoggingModule.sendLogStatic(
          "crash_report", "{}", "erro", delivered -> result[0] = delivered);
    }
    assertFalse(result[0]);
  }

  @Test
  public void getAuthTokenFromPrefs_semToken_retornaNull() {
    assertNull(LoggingModule.getAuthTokenFromPrefs(appContext));
  }

  @Test
  public void getAuthTokenFromPrefs_comToken_retornaValor() {
    prefs.edit().putString("auth_token", "persisted").commit();
    assertEquals("persisted", LoggingModule.getAuthTokenFromPrefs(appContext));
  }

  @Test
  public void getAuthTokenFromPrefs_prefsLanca_retornaNull() {
    Context boom = mock(Context.class);
    when(boom.getSharedPreferences(anyString(), eq(Context.MODE_PRIVATE)))
        .thenThrow(new RuntimeException("prefs quebrou"));

    try (MockedStatic<Log> log = mockStatic(Log.class)) {
      assertNull(LoggingModule.getAuthTokenFromPrefs(boom));
      log.verify(() -> Log.e(eq("LoggingModule"), anyString(), any(Throwable.class)));
    }
  }

  /**
   * sAuthToken == null → o log é PULADO (nunca chega a montar payload / postLog).
   * Provamos via o Log.w de "skipping".
   */
  @Test
  public void sendLogStatic_semToken_pula() {
    NativeReflect.setStaticField(LoggingModule.class, "sAuthToken", null);

    try (MockedStatic<Log> log = mockStatic(Log.class)) {
      LoggingModule.sendLogStatic("boot", "{}", "");
      log.verify(() -> Log.w(eq("LoggingModule"), anyString()));
    }
  }

  /**
   * Com token setado mas bundleData que não é JSON válido, o {@code new
   * JSONObject(bundleData)} lança ANTES do postLog → catch + Log.e, sem thread
   * HTTP. Este é o ramo que garante que payload malformado não vira POST.
   */
  @Test
  public void sendLogStatic_bundleInvalido_caiNoCatchSemPostar() {
    NativeReflect.setStaticField(LoggingModule.class, "sAuthToken", "tok");

    try (MockedStatic<Log> log = mockStatic(Log.class)) {
      LoggingModule.sendLogStatic("erro", "isto-nao-e-json", "boom");
      log.verify(() -> Log.e(eq("LoggingModule"), eq("sendLogStatic failed"), any(Throwable.class)));
    }
  }

  @Rule public TemporaryFolder tmp = new TemporaryFolder();

  private static void write(File file, String content) throws IOException {
    file.getParentFile().mkdirs();
    Files.write(file.toPath(), content.getBytes(StandardCharsets.UTF_8));
  }

  private static List<File> traceFiles(File root) {
    List<File> found = new ArrayList<>();
    LoggingModule.collectTraceFiles(root, 4, found);
    return found;
  }

  @Test
  public void zipTraceFiles_levaSoOsDmpComOCaminhoRelativo() throws IOException {
    File root = tmp.newFolder("data");
    write(new File(root, "files/CliSiTef.dmp.0"), "zero");
    write(new File(root, "files/CliSiTef.dmp.1"), "um");
    write(new File(root, "files/CLSIT"), "config");
    write(new File(root, "shared_prefs/TakeAtApp.xml"), "<map/>");
    ByteArrayOutputStream out = new ByteArrayOutputStream();

    List<String> zipped = LoggingModule.zipTraceFiles(root, traceFiles(root), out);

    Map<String, String> entries = new HashMap<>();
    try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(out.toByteArray()))) {
      ZipEntry entry;
      while ((entry = zip.getNextEntry()) != null) {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        byte[] buffer = new byte[1024];
        int read;
        while ((read = zip.read(buffer)) != -1) {
          body.write(buffer, 0, read);
        }
        entries.put(entry.getName(), new String(body.toByteArray(), StandardCharsets.UTF_8));
      }
    }
    Collections.sort(zipped);
    assertEquals(Arrays.asList("files/CliSiTef.dmp.0", "files/CliSiTef.dmp.1"), zipped);
    assertEquals(2, entries.size());
    assertEquals("um", entries.get("files/CliSiTef.dmp.1"));
  }

  @Test
  public void collectTraceFiles_semTraceDevolveVazio() throws IOException {
    File root = tmp.newFolder("vazio");
    write(new File(root, "files/CLSIT"), "config");

    assertTrue(traceFiles(root).isEmpty());
  }
}
