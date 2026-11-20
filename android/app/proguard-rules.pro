# Add project specific ProGuard rules here.
# For more details, see http://developer.android.com/guide/developing/tools/proguard.html

-keepattributes SourceFile,LineNumberTable,*Annotation*

# Keep Capacitor bridge, plugins, and JavaScript interfaces
-keep class com.getcapacitor.** { *; }
-keep class com.capacitorjs.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @android.webkit.JavascriptInterface <methods>;
}

# Keep app package classes
-keep class kart.cx.** { *; }

# Keep Lottie animation models & JSON parsers
-keep class com.airbnb.lottie.** { *; }

# Keep Firebase Cloud Messaging & Google Services classes
-keep class com.google.firebase.messaging.** { *; }
-keep class com.google.android.gms.** { *; }
