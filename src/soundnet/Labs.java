package soundnet;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.stream.IntStream;

/** Runs the algorithms behind the practice pages and describes the results to the dashboard. */
final class Labs {
    private static final int TRIALS = 1_000_000;

    private Labs() {}

    /** Text plus its CRC, with the chosen bits flipped, and the receiver's working for every byte. */
    static String crc(Map<String, String> q) {
        byte[] data = text(q, 16);
        byte[] sent = Arrays.copyOf(data, data.length + 2);
        int crc = Crc16.of(data, data.length);
        sent[data.length] = (byte) (crc >> 8);
        sent[data.length + 1] = (byte) crc;
        byte[] heard = sent.clone();
        for (int bit : numbers(q.getOrDefault("flips", ""), sent.length * 8, sent.length * 8 - 1)) {
            heard[bit / 8] ^= (byte) (0x80 >> bit % 8);
        }
        double[] working = new double[data.length];
        for (int i = 0; i < data.length; i++) working[i] = Crc16.of(heard, i + 1);
        return Json.object("sent", sent, "heard", heard, "working", working,
                "crc", Crc16.of(heard, data.length), "sentCrc", Frame.sentCrc(heard));
    }

    /** Damages a packet at random a million times and counts how often the CRC fails to notice. */
    static String crcTrial(Map<String, String> q) {
        byte[] data = text(q, 16);
        long missed = IntStream.range(0, 16).parallel().mapToLong(part -> {
            Random random = new Random();
            byte[] packet = new byte[data.length + 2], original = Arrays.copyOf(data, data.length + 2);
            int crc = Crc16.of(data, data.length);
            original[data.length] = (byte) (crc >> 8);
            original[data.length + 1] = (byte) crc;
            long count = 0;
            for (int i = 0; i < TRIALS / 16; i++) {
                random.nextBytes(packet);
                if (Crc16.of(packet, data.length) == Frame.sentCrc(packet) && !Arrays.equals(packet, original)) count++;
            }
            return count;
        }).sum();
        return Json.object("trials", TRIALS, "missed", missed);
    }

    /** {@code links} looks like "0-1-25,1-2-9": two nodes and a cost. */
    static String routes(Map<String, String> q) {
        int nodes = Integer.parseInt(q.getOrDefault("nodes", "0")), source = Integer.parseInt(q.getOrDefault("source", "0"));
        if (nodes < 1 || nodes > 12 || source < 0 || source >= nodes) throw new IllegalArgumentException("Use 1 to 12 laptops.");
        List<BellmanFord.Link> links = new ArrayList<>();
        for (String link : q.getOrDefault("links", "").split(",")) {
            if (link.isBlank()) continue;
            String[] p = link.split("-");
            int a = Integer.parseInt(p[0]), b = Integer.parseInt(p[1]);
            if (a < 0 || b < 0 || a >= nodes || b >= nodes) throw new IllegalArgumentException("That link goes nowhere.");
            links.add(new BellmanFord.Link(a, b, Double.parseDouble(p[2])));
        }
        return Json.object("rounds", BellmanFord.run(nodes, links, source).stream().map(r -> (Object) new Json.Raw(
                Json.object("cost", r.cost(), "from", Arrays.stream(r.from()).asDoubleStream().toArray()))).toArray());
    }

    static String bucket(Map<String, String> q) {
        int[] arrivals = numbers(q.getOrDefault("arrivals", ""), 20, 1000);
        if (arrivals.length == 0) throw new IllegalArgumentException("Type how many bytes arrive each second, such as 40, 0, 120.");
        int size = number(q, "size", 10, 1000), rate = number(q, "rate", 5, 500);
        return Json.object("seconds", LeakyBucket.run(arrivals, size, rate).stream().map(s -> (Object) new Json.Raw(
                Json.object("arrived", s.arrived(), "dropped", s.dropped(), "sent", s.sent(), "left", s.left()))).toArray());
    }

    static String sockets(Map<String, String> q) throws Exception {
        String text = new String(text(q, 120), StandardCharsets.UTF_8);
        return Json.object("tcp", trip(Sockets.tcp(text)),
                "udp", trip(Sockets.udp(text, 12, number(q, "loss", 0, 100), new Random())));
    }

    private static Json.Raw trip(Sockets.Trip t) {
        return new Json.Raw(Json.object("parts", t.parts(), "log", t.log().toArray(), "millis", t.millis()));
    }

    /** Every transfer saved so far, as the CSV file itself. */
    static String history(Path file) throws IOException {
        return Json.object("csv", Files.exists(file) ? Files.readString(file) : "", "path", file.toAbsolutePath().toString());
    }

    private static byte[] text(Map<String, String> q, int most) {
        byte[] data = q.getOrDefault("text", "").getBytes(StandardCharsets.UTF_8);
        if (data.length == 0) throw new IllegalArgumentException("Type a message first.");
        if (data.length > most) throw new IllegalArgumentException("Use " + most + " characters or fewer.");
        return data;
    }

    private static int number(Map<String, String> q, String key, int low, int high) {
        return Math.max(low, Math.min(high, Integer.parseInt(q.getOrDefault(key, "" + low))));
    }

    private static int[] numbers(String list, int mostItems, int highest) {
        int[] out;
        try {
            out = Arrays.stream(list.split("[,\\s]+")).filter(s -> !s.isEmpty()).mapToInt(Integer::parseInt).toArray();
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("Use whole numbers with commas between them.");
        }
        if (out.length > mostItems) throw new IllegalArgumentException("Use " + mostItems + " numbers or fewer.");
        for (int n : out) if (n < 0 || n > highest) throw new IllegalArgumentException("Use numbers from 0 to " + highest + ".");
        return out;
    }
}
