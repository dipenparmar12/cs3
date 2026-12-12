package android.media;

/**
 * {@code android.media.MediaCodecInfo}: a type, never an instance, because
 * {@link MediaCodecList} lists no codecs.
 */
public final class MediaCodecInfo {

    private MediaCodecInfo() {
    }

    public static final class CodecCapabilities {

        private CodecCapabilities() {
        }
    }

    public static final class VideoCapabilities {

        private VideoCapabilities() {
        }
    }

    public static final class CodecProfileLevel {

        public CodecProfileLevel() {
        }
    }
}
