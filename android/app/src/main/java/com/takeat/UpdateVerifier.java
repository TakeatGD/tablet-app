package com.takeat;

import android.content.pm.PackageInstaller;

import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Collection;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Conferências do APK baixado pelo {@link AppUpdateModule}, sem nada de
 * Android além de constantes — o módulo extrai os dados do PackageManager e
 * decide aqui. Cada recusa vira um {@link Failure} com o código que chega ao
 * JS e ao log remoto.
 */
final class UpdateVerifier {

  static final String SHA256_MISMATCH = "SHA256_MISMATCH";
  static final String INVALID_APK = "INVALID_APK";
  static final String PACKAGE_MISMATCH = "PACKAGE_MISMATCH";
  static final String VERSION_MISMATCH = "VERSION_MISMATCH";
  static final String NOT_NEWER = "NOT_NEWER";
  static final String SIGNATURE_MISMATCH = "SIGNATURE_MISMATCH";

  private UpdateVerifier() {}

  static final class Failure extends Exception {
    final String code;

    Failure(String code, String message) {
      super(message);
      this.code = code;
    }
  }

  static String toHex(byte[] bytes) {
    StringBuilder sb = new StringBuilder(bytes.length * 2);
    for (byte b : bytes) {
      sb.append(String.format(Locale.US, "%02x", b & 0xff));
    }
    return sb.toString();
  }

  static String sha256Hex(InputStream in) throws IOException {
    MessageDigest md = newSha256();
    byte[] buffer = new byte[64 * 1024];
    int read;
    while ((read = in.read(buffer)) != -1) {
      md.update(buffer, 0, read);
    }
    return toHex(md.digest());
  }

  static MessageDigest newSha256() {
    try {
      return MessageDigest.getInstance("SHA-256");
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 indisponível", e);
    }
  }

  static void checkSha256(String actualHex, String expectedHex) throws Failure {
    String expected = expectedHex == null ? "" : expectedHex.trim().toLowerCase(Locale.US);
    if (!expected.matches("[0-9a-f]{64}")) {
      throw new Failure(SHA256_MISMATCH, "sha256 esperado inválido");
    }
    if (!expected.equals(actualHex.toLowerCase(Locale.US))) {
      throw new Failure(SHA256_MISMATCH, "sha256 do arquivo não confere com o publicado");
    }
  }

  static void checkIdentity(
      String installedPackage,
      String archivePackage,
      long archiveVersionCode,
      long expectedVersionCode,
      long installedVersionCode)
      throws Failure {
    if (archivePackage == null || !archivePackage.equals(installedPackage)) {
      throw new Failure(
          PACKAGE_MISMATCH,
          "pacote do APK (" + archivePackage + ") difere do instalado (" + installedPackage + ")");
    }
    if (archiveVersionCode != expectedVersionCode) {
      throw new Failure(
          VERSION_MISMATCH,
          "versionCode do APK " + archiveVersionCode + " ≠ publicado " + expectedVersionCode);
    }
    if (archiveVersionCode <= installedVersionCode) {
      throw new Failure(
          NOT_NEWER,
          "versionCode " + archiveVersionCode + " não é maior que o instalado " + installedVersionCode);
    }
  }

  /** Mesmo conjunto de certificados, comparado pelo SHA-256 de cada um.
   *  Conjunto vazio de qualquer lado é recusa — "sem assinatura lida" nunca
   *  pode passar por "assinaturas iguais". */
  static void checkSigners(Collection<byte[]> installed, Collection<byte[]> incoming)
      throws Failure {
    Set<String> a = digests(installed);
    Set<String> b = digests(incoming);
    if (a.isEmpty() || b.isEmpty()) {
      throw new Failure(SIGNATURE_MISMATCH, "assinatura não lida do APK ou do app instalado");
    }
    if (!a.equals(b)) {
      throw new Failure(SIGNATURE_MISMATCH, "APK assinado com certificado diferente do instalado");
    }
  }

  private static Set<String> digests(Collection<byte[]> certs) {
    Set<String> out = new HashSet<>();
    if (certs == null) {
      return out;
    }
    for (byte[] cert : certs) {
      if (cert != null && cert.length > 0) {
        out.add(toHex(newSha256().digest(cert)));
      }
    }
    return out;
  }

  /** Status do PackageInstaller em código estável pro JS/log remoto. */
  static String statusCode(int status) {
    switch (status) {
      case PackageInstaller.STATUS_SUCCESS:
        return "SUCCESS";
      case PackageInstaller.STATUS_PENDING_USER_ACTION:
        return "PENDING_USER_ACTION";
      case PackageInstaller.STATUS_FAILURE_ABORTED:
        return "STATUS_FAILURE_ABORTED";
      case PackageInstaller.STATUS_FAILURE_BLOCKED:
        return "STATUS_FAILURE_BLOCKED";
      case PackageInstaller.STATUS_FAILURE_CONFLICT:
        return "STATUS_FAILURE_CONFLICT";
      case PackageInstaller.STATUS_FAILURE_INCOMPATIBLE:
        return "STATUS_FAILURE_INCOMPATIBLE";
      case PackageInstaller.STATUS_FAILURE_INVALID:
        return "STATUS_FAILURE_INVALID";
      case PackageInstaller.STATUS_FAILURE_STORAGE:
        return "STATUS_FAILURE_STORAGE";
      default:
        return "STATUS_FAILURE";
    }
  }
}
