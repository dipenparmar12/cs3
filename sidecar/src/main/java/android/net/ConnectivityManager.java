package android.net;

/**
 * {@code android.net.ConnectivityManager}: a type, never an instance.
 *
 * <p>{@code Context.getSystemService("connectivity")} answers {@code null}, as
 * for every service the desktop has no honest answer for, so an extension's
 * {@code cm is ConnectivityManager} check is false and nothing here is reached.
 * Ultima names the type, and subclasses {@link NetworkCallback}, in
 * {@code load()} (2026-12-12).
 */
public class ConnectivityManager {

    ConnectivityManager() {
    }

    public static class NetworkCallback {

        public NetworkCallback() {
        }

        public void onAvailable(Network network) {
        }

        public void onLost(Network network) {
        }
    }
}
