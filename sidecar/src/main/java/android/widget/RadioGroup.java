package android.widget;

import android.content.Context;

/** {@code android.widget.RadioGroup}, for extension settings screens (FamilyPornHD, 2026-12-12). */
public class RadioGroup extends LinearLayout {

    private int checkedId = -1;
    private OnCheckedChangeListener listener;

    public interface OnCheckedChangeListener {
        void onCheckedChanged(RadioGroup group, int checkedId);
    }

    public RadioGroup(Context context) {
        super(context);
    }

    public void check(int id) {
        checkedId = id;
        if (listener != null) listener.onCheckedChanged(this, id);
    }

    public int getCheckedRadioButtonId() {
        return checkedId;
    }

    public void setOnCheckedChangeListener(OnCheckedChangeListener listener) {
        this.listener = listener;
    }
}
