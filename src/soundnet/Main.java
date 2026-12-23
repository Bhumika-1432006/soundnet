package soundnet;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.awt.Desktop;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** Starts the engine and serves the dashboard on this computer only. */
public final class Main {
    private static final List<BlockingQueue<String>> SCREENS = new CopyOnWriteArrayList<>();
    private static final Map<String, String> TYPES = Map.of(
            "html", "text/html; charset=utf-8", "css", "text/css; charset=utf-8",
            "js", "text/javascript; charset=utf-8", "svg", "image/svg+xml", "wav", "audio/wav");

    public static void main(String[] args) throws Exception {
        int port = args.length > 0 ? Integer.parseInt(args[0]) : 8095;
        Engine engine = new Engine(Main::broadcast);
        HttpServer server;
        try {
            server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), port), 0);
        } catch (IOException e) {
            System.err.println("Port " + port + " is busy. SoundNet may already be open at http://localhost:" + port);
            System.exit(1);
            return;
        }
        engine.open(Engine.Mode.SIM, 'A');
        server.createContext("/", Main::file);
        server.createContext("/events", x -> events(x, engine));
        server.createContext("/api/", x -> api(x, engine));
        server.setExecutor(Executors.newCachedThreadPool());
        server.start();
        String url = "http://localhost:" + port;
        System.out.println("SoundNet is running at " + url + "  (close this window to stop)");
        if (System.getProperty("soundnet.quiet") == null && Desktop.isDesktopSupported()) {
            Desktop.getDesktop().browse(URI.create(url));
        }
    }

    private static void broadcast(String event) {
        for (BlockingQueue<String> screen : SCREENS) {
            if (!screen.offer(event)) SCREENS.remove(screen);      // a frozen tab must not slow the sound down
        }
    }

    private static void file(HttpExchange x) throws IOException {
        String path = x.getRequestURI().getPath();
        if (path.equals("/")) path = "/index.html";
        try (x; InputStream in = path.contains("..") ? null : Main.class.getResourceAsStream("/web" + path)) {
            String type = TYPES.get(path.substring(path.lastIndexOf('.') + 1));
            if (in == null || type == null) {
                x.sendResponseHeaders(404, -1);
                return;
            }
            byte[] body = in.readAllBytes();
            x.getResponseHeaders().set("Content-Type", type);
            x.getResponseHeaders().set("Cache-Control", "no-cache");
            x.sendResponseHeaders(200, body.length);
            x.getResponseBody().write(body);
        }
    }

    private static void events(HttpExchange x, Engine engine) throws IOException {
        BlockingQueue<String> queue = new ArrayBlockingQueue<>(2000);
        x.getResponseHeaders().set("Content-Type", "text/event-stream; charset=utf-8");
        x.getResponseHeaders().set("Cache-Control", "no-store");
        x.sendResponseHeaders(200, 0);
        try (x; OutputStream body = x.getResponseBody()) {
            queue.add(engine.state());
            SCREENS.add(queue);
            while (SCREENS.contains(queue)) {
                String event = queue.poll(5, TimeUnit.SECONDS);
                body.write((event == null ? ":\n\n" : "data: " + event + "\n\n").getBytes(StandardCharsets.UTF_8));
                body.flush();
            }
        } catch (IOException | InterruptedException e) {
            // The tab was closed.
        } finally {
            SCREENS.remove(queue);
        }
    }

    private static void api(HttpExchange x, Engine engine) throws IOException {
        try (x) {
            // The custom header stops other websites from controlling the speaker and microphone.
            if (!x.getRequestMethod().equals("POST") || x.getRequestHeaders().getFirst("X-SoundNet") == null) {
                x.sendResponseHeaders(403, -1);
                return;
            }
            int status = 200;
            String reply = "{}", path = x.getRequestURI().getPath();
            byte[] sound = null;
            try {
                // Only sound is big. One extra byte lets the length check notice a file that is too long.
                boolean file = path.equals("/api/decode") || path.equals("/api/heard");
                byte[] sent = x.getRequestBody().readNBytes(file ? Recording.MAX_SECONDS * Modem.RATE * 2 + 1 : 10_000);
                Map<String, String> q = file ? Map.of() : form(new String(sent, StandardCharsets.UTF_8));
                switch (path) {
                    case "/api/mode" -> engine.open(Engine.Mode.valueOf(q.get("mode")), station(q.get("me")));
                    case "/api/settings" -> engine.configure(q);
                    case "/api/send" -> engine.send(station(q.get("from")), q.getOrDefault("text", ""));
                    case "/api/cancel" -> engine.cancel();
                    case "/api/disturb" -> engine.disturb(q.getOrDefault("what", "clap"));
                    case "/api/measure" -> engine.measure();
                    case "/api/record" -> sound = engine.record(q);
                    case "/api/decode" -> reply = Recording.describe(Recording.fromPcm(sent));
                    case "/api/crc" -> reply = Labs.crc(q);
                    case "/api/crctrial" -> reply = Labs.crcTrial(q);
                    case "/api/routes" -> reply = Labs.routes(q);
                    case "/api/bucket" -> reply = Labs.bucket(q);
                    case "/api/sockets" -> reply = Labs.sockets(q);
                    case "/api/history" -> reply = Labs.history(Engine.TRANSFERS);
                    case "/api/heard" -> engine.heard(Recording.fromPcm(sent));
                    case "/api/played" -> engine.played();
                    case "/api/cdma" -> reply = engine.cdma(q.getOrDefault("a", ""), q.getOrDefault("b", ""),
                            Math.max(0, Math.min(5, Double.parseDouble(q.getOrDefault("noise", "0")))));
                    default -> status = 404;
                }
            } catch (Exception e) {
                status = 400;
                reply = Json.object("error", e.getMessage() == null ? "That did not work." : e.getMessage());
            }
            byte[] body = sound != null ? sound : reply.getBytes(StandardCharsets.UTF_8);
            x.getResponseHeaders().set("Content-Type", sound != null ? "audio/wav" : "application/json; charset=utf-8");
            x.sendResponseHeaders(status, body.length);
            x.getResponseBody().write(body);
        }
    }

    private static char station(String s) { return "B".equals(s) ? 'B' : 'A'; }

    private static Map<String, String> form(String body) {
        Map<String, String> out = new TreeMap<>();
        for (String pair : body.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0) out.put(pair.substring(0, eq), URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8));
        }
        return out;
    }
}
