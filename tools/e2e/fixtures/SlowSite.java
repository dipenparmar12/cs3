// One extension for search-during-update.mjs: one source, which asks the test
// server and answers with five titles and two links. The capitals are replaced before compiling.
// WAIT is how long its load() takes: some real ones ask a site there, for 2 to 4 s.
package bench;

import com.lagradost.cloudstream3.MainAPI;
import com.lagradost.cloudstream3.LoadResponse;
import com.lagradost.cloudstream3.MovieLoadResponse;
import com.lagradost.cloudstream3.MovieSearchResponse;
import com.lagradost.cloudstream3.SearchResponse;
import com.lagradost.cloudstream3.SubtitleFile;
import com.lagradost.cloudstream3.TvType;
import com.lagradost.cloudstream3.plugins.BasePlugin;
import com.lagradost.cloudstream3.plugins.CloudstreamPlugin;
import com.lagradost.cloudstream3.utils.ExtractorLink;
import com.lagradost.cloudstream3.utils.ExtractorLinkType;
import java.net.Proxy;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import kotlin.Unit;
import kotlin.coroutines.Continuation;
import kotlin.jvm.functions.Function1;

@CloudstreamPlugin
public class SlowSite extends BasePlugin {
    static final String HOST = "http://127.0.0.1:PORT";

    @Override public void load() {
        if (WAIT > 0) ask("wait", "");
        registerMainAPI(new Site());
    }

    static String ask(String what, String query) {
        try (var in = URI.create(HOST + "/" + what + "?site=" + encode("NAME") + "&v=VERSION&ms=WAIT&q=" + encode(query))
                .toURL().openConnection(Proxy.NO_PROXY).getInputStream()) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (java.io.IOException e) {
            throw new RuntimeException(e);
        }
    }

    static String encode(String text) { return URLEncoder.encode(text, StandardCharsets.UTF_8); }

    public static class Site extends MainAPI {
        @Override public String getName() { return "NAME"; }
        @Override public String getMainUrl() { return HOST; }
        @Override public String getLang() { return "en"; }
        @Override public Set<TvType> getSupportedTypes() { return Set.of(TvType.Movie); }

        @Override public Object search(String query, Continuation<? super List<? extends SearchResponse>> done) {
            ask("search", query);
            List<SearchResponse> out = new ArrayList<>();
            for (int i = 0; i < 5; i++) {
                String title = i == 0 ? query : query + " part " + (i + 1);
                out.add(new MovieSearchResponse(title, HOST + "/t/" + encode(title), "NAME", TvType.Movie, null, 2024, null, null, Map.of()));
            }
            return out;
        }

        @Override public Object load(String url, Continuation<? super LoadResponse> done) {
            String title = java.net.URLDecoder.decode(url.substring(url.lastIndexOf('/') + 1), StandardCharsets.UTF_8);
            ask("load", title);
            return new MovieLoadResponse(title, url, "NAME", TvType.Movie, url, null, 2024, null, null, null, null,
                    new ArrayList<>(), null, null, false, new java.util.HashMap<>(), new java.util.HashMap<>(), null, null, "", null);
        }

        @Override public Object loadLinks(String data, boolean casting, Function1<? super SubtitleFile, Unit> subtitle,
                Function1<? super ExtractorLink, Unit> link, Continuation<? super Boolean> done) {
            ask("links", data);
            // The one a title is opened from has nothing, which is when everybody is asked.
            if ("NAME".equals("Bench 01")) return false;
            for (int quality : new int[] {1080, 720}) {
                link.invoke(new ExtractorLink("NAME", "NAME " + quality + "p", HOST + "/video/" + encode("NAME") + "-" + quality + ".mp4",
                        HOST, quality, ExtractorLinkType.VIDEO, Map.of(), null));
            }
            return true;
        }
    }
}
