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

# --- Módulos nativos do app — registro é DIRETO no MyAppPackage (não há
# reflexão por nome), mas os keeps seguram rename/strip de membros que o
# JS acessa via NativeModules; manter a lista = 1 módulo, 1 linha ---
-keep class com.takeat.LoggingModule { *; }
-keep class com.takeat.TotemConfigModule { *; }
-keep class com.takeat.KioskModule { *; }
-keep class com.takeat.MyAppPackage { *; }
-keep class com.takeat.TotemAdminReceiver { *; }
-keep class com.takeat.BootReceiver { *; }
-keep class com.takeat.AppUpdateModule { *; }
-keep class com.takeat.AppUpdateStatusReceiver { *; }
-keep class com.takeat.KeepAliveService { *; }
-keep class com.takeat.NativeCrashHandler { *; }
