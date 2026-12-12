package android.media;

/**
 * {@code android.media.MediaCodecList}: no codecs. A desktop exposes none of
 * Android's, and playback is decided by the app, not the extension. AnimeON
 * and Film4K list codecs to choose a quality (2026-12-12); an empty list is
 * the answer of a device with no hardware decoders.
 */
public final class MediaCodecList {

    public static final int REGULAR_CODECS = 0;
    public static final int ALL_CODECS = 1;

    public MediaCodecList(int kind) {
    }

    public MediaCodecInfo[] getCodecInfos() {
        return new MediaCodecInfo[0];
    }
}
