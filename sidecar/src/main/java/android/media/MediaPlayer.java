package android.media;

/**
 * {@code android.media.MediaPlayer}: a type, not a player.
 *
 * <p>The allforu extensions' announcement popup (Latanime, Netcinez, OHLI24,
 * MovieBox; 2026-12-12) names this and twelve other types, and the verifier
 * loads them before the popup's class can run. Without them
 * {@code Plugin.load} threw {@code NoClassDefFoundError}, an {@code Error}
 * the extension's own {@code catch (Exception)} does not catch, and the
 * provider was never registered. Nothing on desktop shows the popup, so these
 * types carry no behaviour.
 */
public class MediaPlayer {

    public MediaPlayer() {
    }

    public interface OnPreparedListener {
        void onPrepared(MediaPlayer mp);
    }

    public interface OnErrorListener {
        boolean onError(MediaPlayer mp, int what, int extra);
    }

    public interface OnVideoSizeChangedListener {
        void onVideoSizeChanged(MediaPlayer mp, int width, int height);
    }
}
