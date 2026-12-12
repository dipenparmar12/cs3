package android.content;

/**
 * {@code android.content.ComponentName}: which app component an intent names.
 * CineVood builds one for a "restart the app" intent (2026-12-12); desktop has
 * no launch intent ({@code PackageManager.getLaunchIntentForPackage} answers
 * null), so nothing is ever started with it.
 */
public final class ComponentName {

    private final String packageName;
    private final String className;

    public ComponentName(String packageName, String className) {
        this.packageName = packageName;
        this.className = className;
    }

    public ComponentName(Context packageContext, String className) {
        this(packageContext.getPackageName(), className);
    }

    public ComponentName(Context packageContext, Class<?> cls) {
        this(packageContext.getPackageName(), cls.getName());
    }

    public String getPackageName() {
        return packageName;
    }

    public String getClassName() {
        return className;
    }
}
