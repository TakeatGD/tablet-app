package com.takeat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;

import android.content.pm.PackageInstaller;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import org.junit.Test;

public class UpdateVerifierTest {

  private static final String PKG = "com.takeat.totem";
  // sha256("abc")
  private static final String SHA_ABC =
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

  private static void expectFailure(String code, ThrowingRunnable r) {
    try {
      r.run();
      fail("esperava " + code);
    } catch (UpdateVerifier.Failure f) {
      assertEquals(code, f.code);
    }
  }

  private interface ThrowingRunnable {
    void run() throws UpdateVerifier.Failure;
  }

  @Test
  public void sha256Hex_calculaDoStream() throws IOException {
    assertEquals(
        SHA_ABC,
        UpdateVerifier.sha256Hex(
            new ByteArrayInputStream("abc".getBytes(StandardCharsets.UTF_8))));
  }

  @Test
  public void checkSha256_aceitaIgualIgnorandoCaixaEEspaco() throws Exception {
    UpdateVerifier.checkSha256(SHA_ABC, "  " + SHA_ABC.toUpperCase() + "\n");
  }

  @Test
  public void checkSha256_recusaDiferenteOuMalformado() {
    String outro = SHA_ABC.substring(0, 63) + "0";
    expectFailure(UpdateVerifier.SHA256_MISMATCH, () -> UpdateVerifier.checkSha256(SHA_ABC, outro));
    expectFailure(UpdateVerifier.SHA256_MISMATCH, () -> UpdateVerifier.checkSha256(SHA_ABC, null));
    expectFailure(UpdateVerifier.SHA256_MISMATCH, () -> UpdateVerifier.checkSha256(SHA_ABC, "abc"));
  }

  @Test
  public void checkIdentity_aceitaMesmoPacoteVersaoEsperadaEMaior() throws Exception {
    UpdateVerifier.checkIdentity(PKG, PKG, 16999, 16999, 15999);
  }

  @Test
  public void checkIdentity_recusaPacoteDiferente() {
    expectFailure(
        UpdateVerifier.PACKAGE_MISMATCH,
        () -> UpdateVerifier.checkIdentity(PKG, "com.takeat.totem.dev", 16999, 16999, 15999));
    expectFailure(
        UpdateVerifier.PACKAGE_MISMATCH,
        () -> UpdateVerifier.checkIdentity(PKG, null, 16999, 16999, 15999));
  }

  @Test
  public void checkIdentity_recusaVersaoDiferenteDaPublicada() {
    expectFailure(
        UpdateVerifier.VERSION_MISMATCH,
        () -> UpdateVerifier.checkIdentity(PKG, PKG, 16003, 16999, 15999));
  }

  @Test
  public void checkIdentity_recusaIgualOuMenorQueOInstalado() {
    expectFailure(
        UpdateVerifier.NOT_NEWER,
        () -> UpdateVerifier.checkIdentity(PKG, PKG, 15999, 15999, 15999));
    expectFailure(
        UpdateVerifier.NOT_NEWER,
        () -> UpdateVerifier.checkIdentity(PKG, PKG, 14999, 14999, 15999));
  }

  private static byte[] cert(String s) {
    return s.getBytes(StandardCharsets.UTF_8);
  }

  @Test
  public void checkSigners_aceitaMesmoConjuntoEmQualquerOrdem() throws Exception {
    List<byte[]> installed = Arrays.asList(cert("A"), cert("B"));
    List<byte[]> incoming = Arrays.asList(cert("B"), cert("A"));
    UpdateVerifier.checkSigners(installed, incoming);
  }

  @Test
  public void checkSigners_recusaCertificadoDiferente() {
    expectFailure(
        UpdateVerifier.SIGNATURE_MISMATCH,
        () ->
            UpdateVerifier.checkSigners(
                Collections.singletonList(cert("release")),
                Collections.singletonList(cert("debug"))));
  }

  @Test
  public void checkSigners_recusaConjuntoParcial() {
    expectFailure(
        UpdateVerifier.SIGNATURE_MISMATCH,
        () ->
            UpdateVerifier.checkSigners(
                Arrays.asList(cert("A"), cert("B")), Collections.singletonList(cert("A"))));
  }

  @Test
  public void checkSigners_vazioNuncaPassaPorIgual() {
    expectFailure(
        UpdateVerifier.SIGNATURE_MISMATCH,
        () -> UpdateVerifier.checkSigners(Collections.emptyList(), Collections.emptyList()));
    expectFailure(
        UpdateVerifier.SIGNATURE_MISMATCH,
        () -> UpdateVerifier.checkSigners(null, Collections.singletonList(cert("A"))));
  }

  @Test
  public void statusCode_mapeiaOsStatusDoPackageInstaller() {
    assertEquals("SUCCESS", UpdateVerifier.statusCode(PackageInstaller.STATUS_SUCCESS));
    assertEquals(
        "PENDING_USER_ACTION",
        UpdateVerifier.statusCode(PackageInstaller.STATUS_PENDING_USER_ACTION));
    assertEquals(
        "STATUS_FAILURE_ABORTED",
        UpdateVerifier.statusCode(PackageInstaller.STATUS_FAILURE_ABORTED));
    assertEquals(
        "STATUS_FAILURE_CONFLICT",
        UpdateVerifier.statusCode(PackageInstaller.STATUS_FAILURE_CONFLICT));
    assertEquals("STATUS_FAILURE", UpdateVerifier.statusCode(12345));
  }
}
