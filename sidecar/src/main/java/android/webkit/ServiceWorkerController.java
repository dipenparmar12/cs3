package android.webkit;

/**
 * {@code android.webkit.ServiceWorkerController}. The shim's {@link WebView}
 * runs no pages, so no service worker ever asks the client set here; NTV sets
 * one while configuring its web view (2026-12-12).
 */
public class ServiceWorkerController {

    private static final ServiceWorkerController INSTANCE = new ServiceWorkerController();

    ServiceWorkerController() {
    }

    public static ServiceWorkerController getInstance() {
        return INSTANCE;
    }

    public void setServiceWorkerClient(ServiceWorkerClient client) {
    }
}
