# Regras ProGuard/R8 do totem (T1.5). Release usa minify + shrinkResources.

# --- React Native + Hermes (mantidos pelo plugin, reforço defensivo) ---
-keep,allowobfuscation @interface com.facebook.proguard.annotations.DoNotStrip
-keep @com.facebook.proguard.annotations.DoNotStrip class * { *; }
-keepclassmembers class * {
    @com.facebook.proguard.annotations.DoNotStrip *;
    @com.facebook.react.bridge.ReactMethod <methods>;
}
-keep class com.facebook.react.bridge.** { *; }
-keep class com.facebook.jni.** { *; }

# --- Módulos nativos do totem — registro é DIRETO no MyAppPackage (não há
# reflexão por nome), mas os keeps seguram rename/strip de membros que o
# JS acessa via NativeModules; manter a lista = 1 módulo, 1 linha ---
-keep class com.takeat.FiservSitefModule { *; }
-keep class com.takeat.SunmiK2PrinterModule { *; }
-keep class com.takeat.ElginPrinterModule { *; }
-keep class com.takeat.LoggingModule { *; }
-keep class com.takeat.TotemConfigModule { *; }
-keep class com.takeat.KioskModule { *; }
-keep class com.takeat.KeyboardModule { *; }
-keep class com.takeat.MyAppPackage { *; }
-keep class com.takeat.TotemAdminReceiver { *; }
-keep class com.takeat.BootReceiver { *; }
-keep class com.takeat.AppUpdateModule { *; }
-keep class com.takeat.AppUpdateStatusReceiver { *; }
-keep class com.takeat.KeepAliveService { *; }
-keep class com.takeat.NativeCrashHandler { *; }

# --- AIDL da impressora Sunmi (task 2.5) ---
-keep class com.sunmi.extprinterservice.** { *; }
-dontwarn com.sunmi.extprinterservice.**

# --- CliSiTef / Software Express (task 3.3) ---
-keep class br.com.softwareexpress.** { *; }
-dontwarn br.com.softwareexpress.**

# --- SDK E1 da Elgin — impressora do MK15 (TP.3) ---
# 🔴 ESTE KEEP É OBRIGATÓRIO, NÃO É DEFENSIVO. O ElginPrinterModule chega
# na E1 por reflection (Class.forName + getMethod), de propósito, para que
# o SDK da Elgin não seja carregado num K2. O efeito colateral é que NADA
# referencia essas classes estaticamente — sem este keep, o R8 remove ou
# renomeia a Termica no build de release e a impressão do MK15 quebra
# SOMENTE em produção (o debug, sem minify, funcionaria). Ver a REGRA DE
# CONVIVÊNCIA no ElginPrinterModule.java.
-keep class com.elgin.e1.Impressora.** { *; }
-keep class com.elgin.e1.Comunicacao.** { *; }
-dontwarn com.elgin.**
# Referência à lib do Mini PDV M8, que NÃO empacotamos (só os 3 AARs da
# integração mínima). O caminho ConM8 nunca é exercitado no MK15.
-dontwarn com.elgin.minipdvm8.**
-dontwarn br.com.setis.**
