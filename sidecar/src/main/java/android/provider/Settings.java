package android.provider;

import android.content.ContentResolver;

/** {@code android.provider.Settings}. */
public final class Settings {

    private Settings() {
    }

    public static final class Secure {

        public static final String ANDROID_ID = "android_id";

        private Secure() {
        }

        /**
         * {@code null}, Android's answer for a setting that is not there. A
         * desktop has no Android device id, and the shim does not make one up
         * (EasyPlay Live TV reads it when searching, 2026-12-12).
         */
        public static String getString(ContentResolver resolver, String name) {
            return null;
        }
    }
}
