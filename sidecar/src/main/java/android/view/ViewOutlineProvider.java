package android.view;

/**
 * {@code android.view.ViewOutlineProvider}: a type only, for the reason in
 * {@link android.media.MediaPlayer}. Android's {@code getOutline(View, Outline)}
 * is left out, as {@link android.graphics.drawable.Drawable} leaves out
 * {@code draw(Canvas)}: an extension's own override declares it.
 */
public abstract class ViewOutlineProvider {

    public ViewOutlineProvider() {
    }
}
