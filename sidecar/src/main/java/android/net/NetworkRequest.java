package android.net;

/**
 * {@code android.net.NetworkRequest}: describes a network to wait for, which
 * only a {@link ConnectivityManager} would act on, and there is none.
 */
public class NetworkRequest {

    NetworkRequest() {
    }

    public static class Builder {

        public Builder() {
        }

        public Builder addCapability(int capability) {
            return this;
        }

        public NetworkRequest build() {
            return new NetworkRequest();
        }
    }
}
