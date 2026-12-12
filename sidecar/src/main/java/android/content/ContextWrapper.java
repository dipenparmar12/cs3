package android.content;

/**
 * {@code android.content.ContextWrapper}; 26 installed extensions name it
 * (Ultima in {@code load()}, 2026-12-12).
 *
 * <p>Deliberately not inserted above {@link android.app.Activity}, which
 * extends {@link Context} directly here. Extensions use it in Android's unwrap
 * loop, {@code while (c is ContextWrapper) c = c.baseContext}; with the host's
 * context not a wrapper, the loop stops at once on the activity it was given,
 * and can never spin. A wrapper an extension builds shares the wrapped
 * context's plugin, storage and preferences.
 */
public class ContextWrapper extends Context {

    private final Context base;

    public ContextWrapper(Context base) {
        super(base);
        this.base = base;
    }

    public Context getBaseContext() {
        return base;
    }
}
