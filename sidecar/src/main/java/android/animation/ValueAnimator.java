package android.animation;

/** {@code android.animation.ValueAnimator}: a type only, for the reason in {@link android.media.MediaPlayer}. */
public class ValueAnimator {

    public ValueAnimator() {
    }

    public interface AnimatorUpdateListener {
        void onAnimationUpdate(ValueAnimator animation);
    }
}
