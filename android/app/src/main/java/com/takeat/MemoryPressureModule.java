package com.takeat;

import android.app.ActivityManager;
import android.content.ComponentCallbacks2;
import android.content.Context;
import android.os.SystemClock;
import android.util.Log;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;

/**
 * Pressão de memória do sistema, vista pelo {@code onTrimMemory}.
 *
 * <p><b>Por que existe.</b> Quando o renderer do WebView morre, o
 * {@code onRenderProcessGone} entrega um {@code didCrash} e só. {@code false}
 * ali significa "o SISTEMA matou o renderer" — quase sempre para recuperar
 * memória —, mas é INFERÊNCIA: o mesmo {@code false} cobre outras causas, e
 * ninguém nunca soube dizer quanta memória havia no momento. O MK15 tem
 * <b>1,9 GB</b> rodando WebView 122 e é o suspeito principal dos
 * "travamentos" relatados em campo (D4); sem isto, a próxima ocorrência
 * chegaria pela metade de novo.
 *
 * <p><b>O que isto acrescenta:</b> o nível do último aperto, HÁ QUANTO TEMPO
 * ele foi, e quanta memória o sistema tinha naquele instante. Com isso,
 * "renderer morreu, didCrash=false" vira "renderer morreu 8s depois de
 * RUNNING_CRITICAL com 118 MB livres" — ou, igualmente útil, "sem nenhum
 * aperto desde o boot", que é argumento CONTRA a hipótese de memória.
 *
 * <p><b>Ausência de notícia é notícia</b>, e por isso o estado começa vazio
 * em vez de otimista: nunca ter recebido um trim é um fato sobre o aparelho,
 * não um valor faltando.
 */
public class MemoryPressureModule extends ReactContextBaseJavaModule {

  private static final String TAG = "MemoryPressure";
  static final String EVENT = "TotemMemoryEvent";

  /** Silêncio entre avisos do MESMO nível. O Android chama o
   *  {@code onTrimMemory} em rajada quando o aparelho aperta, e repetir a
   *  mesma linha de 2 em 2 segundos afogaria o log justamente na hora em que
   *  ele importa. Mudança de nível fura o silêncio — é informação nova. */
  static final long REPEAT_QUIET_MS = 60_000L;

  // Estado estático: o onTrimMemory chega na Application, que vive fora do
  // ciclo do módulo RN (reload do bundle destrói o módulo, não o processo).
  private static volatile int sLevel = -1;
  private static volatile long sAtElapsed = 0L;
  private static volatile long sAvailBytes = 0L;
  private static volatile long sTotalBytes = 0L;
  private static volatile boolean sLowMemory = false;
  private static volatile int sTrimCount = 0;
  private static volatile long sLastEmitElapsed = 0L;
  private static volatile int sLastEmitLevel = -1;

  private static volatile MemoryPressureModule sInstance;

  MemoryPressureModule(ReactApplicationContext context) {
    super(context);
    sInstance = this;
  }

  @Override
  public String getName() {
    return "TotemMemory";
  }

  @Override
  public void invalidate() {
    if (sInstance == this) {
      sInstance = null;
    }
    super.invalidate();
  }

  /** Rótulo do nível. Os {@code RUNNING_*} são aperto com o app NA FRENTE —
   *  os únicos que o totem deveria ver, já que ele não sai do foreground. Os
   *  demais significam que algo cobriu a tela, o que num quiosque é sintoma
   *  por si só. */
  static String label(int level) {
    switch (level) {
      case ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE:
        return "RUNNING_MODERATE";
      case ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW:
        return "RUNNING_LOW";
      case ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL:
        return "RUNNING_CRITICAL";
      case ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN:
        return "UI_HIDDEN";
      case ComponentCallbacks2.TRIM_MEMORY_BACKGROUND:
        return "BACKGROUND";
      case ComponentCallbacks2.TRIM_MEMORY_MODERATE:
        return "MODERATE";
      case ComponentCallbacks2.TRIM_MEMORY_COMPLETE:
        return "COMPLETE";
      default:
        return "NIVEL_" + level;
    }
  }

  /**
   * Ponto de entrada estático, chamado pela {@link MainApplication}. Grava o
   * aperto e avisa o JS — com o silêncio de {@link #REPEAT_QUIET_MS} para o
   * mesmo nível.
   */
  static void noteTrim(Context context, int level) {
    sLevel = level;
    sAtElapsed = SystemClock.elapsedRealtime();
    sTrimCount++;
    readMemoryInto(context);

    boolean nivelMudou = level != sLastEmitLevel;
    boolean passouOSilencio =
        sAtElapsed - sLastEmitElapsed >= REPEAT_QUIET_MS;
    if (!nivelMudou && !passouOSilencio) {
      return;
    }
    sLastEmitLevel = level;
    sLastEmitElapsed = sAtElapsed;

    Log.w(
        TAG,
        "onTrimMemory "
            + label(level)
            + " — livre "
            + mb(sAvailBytes)
            + "MB de "
            + mb(sTotalBytes)
            + "MB, lowMemory="
            + sLowMemory);

    MemoryPressureModule instancia = sInstance;
    if (instancia != null) {
      RnEvents.emit(
          instancia.getReactApplicationContext(), EVENT, snapshotMap());
    }
  }

  private static void readMemoryInto(Context context) {
    try {
      ActivityManager am =
          (ActivityManager)
              context
                  .getApplicationContext()
                  .getSystemService(Context.ACTIVITY_SERVICE);
      if (am == null) {
        return;
      }
      ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
      am.getMemoryInfo(info);
      sAvailBytes = info.availMem;
      sTotalBytes = info.totalMem;
      sLowMemory = info.lowMemory;
    } catch (Throwable t) {
      // Diagnóstico não pode derrubar o app: um getMemoryInfo que falha vira
      // um snapshot sem os números, não uma exceção subindo pelo onTrimMemory.
      Log.w(TAG, "getMemoryInfo falhou: " + t);
    }
  }

  private static long mb(long bytes) {
    return bytes / (1024L * 1024L);
  }

  private static WritableMap snapshotMap() {
    WritableMap map = Arguments.createMap();
    boolean houve = sLevel >= 0;
    map.putBoolean("houveAperto", houve);
    map.putInt("level", sLevel);
    map.putString("label", houve ? label(sLevel) : "");
    map.putDouble(
        "ageMs", houve ? SystemClock.elapsedRealtime() - sAtElapsed : -1);
    map.putDouble("availMb", mb(sAvailBytes));
    map.putDouble("totalMb", mb(sTotalBytes));
    map.putBoolean("lowMemory", sLowMemory);
    map.putInt("trimCount", sTrimCount);
    return map;
  }

  /**
   * Leitura sob demanda. Diferente do evento, ela relê a memória AGORA — é o
   * que a tela oculta mostra e o que responde "quanto sobra neste instante",
   * mesmo num aparelho que nunca recebeu um trim.
   */
  @ReactMethod
  public void getMemoryPressure(Promise promise) {
    readMemoryInto(getReactApplicationContext());
    promise.resolve(snapshotMap());
  }
}
