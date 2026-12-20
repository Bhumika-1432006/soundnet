package soundnet;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;

/** Runs every check without any extra library: java soundnet.SelfTest */
public final class SelfTest {
    private interface Check { void run() throws Exception; }

    private static int failures;

    public static void main(String[] args) {
        check("CRC matches the published value for 123456789", () ->
                equal(0x29B1, Crc16.of("123456789".getBytes(), 9)));
        check("CRC notices every single flipped bit", SelfTest::flippedBits);
        check("packet survives encode and decode", () -> {
            Frame f = new Frame(Frame.Type.DATA, 'B', 200, 3, 9, "hello".getBytes());
            Frame g = Frame.decode(f.encode());
            equal("hello", new String(g.data()));
            equal("B 200 3 9", g.from() + " " + g.messageId() + " " + g.seq() + " " + g.total());
        });
        check("all 256 byte values survive as sound", SelfTest::everyByte);
        check("a packet is found wherever it starts", () -> {
            float[] wave = Modem.modulate(new Frame(Frame.Type.ACK, 'A', 1, 0, 1, new byte[0]).encode(), Modem.Speed.FAST);
            long found = IntStream.range(4050, 8250).parallel().filter(start -> {
                AtomicInteger good = new AtomicInteger();
                Receiver receiver = new Receiver((s, e, raw, f) -> { if (f != null) good.incrementAndGet(); });
                receiver.configure(Modem.Speed.FAST, 12);
                receiver.feed(new float[start]);
                receiver.feed(wave);
                receiver.feed(new float[9000]);
                return good.get() == 1;
            }).count();
            equal(4200L, found);
        });
        check("text splits without breaking characters", () -> {
            StringBuilder joined = new StringBuilder();
            for (byte[] p : Station.split("ನಮಸ್ಕಾರ hello 👋🏽", 8)) {
                if (p.length > 8) throw new AssertionError("part too long");
                joined.append(new String(p, StandardCharsets.UTF_8));
            }
            equal("ನಮಸ್ಕಾರ hello 👋🏽", joined.toString());
        });
        for (Modem.Speed speed : Modem.Speed.values()) {
            check("clean message, " + speed, () -> {
                Result r = exchange("Hello from SoundNet!", speed, 10, 0, 0, false);
                equal(r.report().packets(), r.report().sent());
            });
        }
        check("message survives echo", () -> exchange("Echo, echo, echo", Modem.Speed.NORMAL, 20, 60, 0, false));
        check("claps break packets and resending fixes them", () -> {
            Result r = exchange("Clap as loud as you like", Modem.Speed.NORMAL, 20, 0, 4, false);
            if (r.broken() == 0) throw new AssertionError("no packet was broken, so nothing was proved");
            if (r.report().sent() <= r.report().packets()) throw new AssertionError("nothing was resent");
        });
        check("two stations sending at once both get through", () ->
                exchange("First message", Modem.Speed.FAST, 10, 0, 0, true));
        check("hopeless noise ends in a clear failure", () -> {
            Result r = run("x", Modem.Speed.FAST, 100, 500, 0, 0, false);
            equal(false, r.report().delivered());
            equal(Station.MAX_TRIES, r.report().sent());
        });
        check("a station ignores its own damaged voice", SelfTest::ownVoice);
        check("pure noise produces no packets", () -> {
            AtomicInteger good = new AtomicInteger();
            Receiver receiver = new Receiver((s, e, raw, f) -> { if (f != null) good.incrementAndGet(); });
            java.util.Random random = new java.util.Random(5);
            float[] noise = new float[Modem.RATE * 20];
            for (int i = 0; i < noise.length; i++) noise[i] = (float) random.nextGaussian();
            receiver.feed(noise);
            equal(0, good.get());
        });
        for (Modem.Speed speed : Modem.Speed.values()) {
            check("recording is read back at the right speed, " + speed, () -> {
                Recording.Reading r = saveAndRead("Kept as a file, ನಮಸ್ಕಾರ", speed, 1, 25, false);
                equal(speed, r.speed());
                equal("Kept as a file, ನಮಸ್ಕಾರ", r.messages().get(0).text());
            });
        }
        check("a clap leaves a gap in a recording, and saying it twice fills the gap", () -> {
            IntStream.range(0, 20).parallel().forEach(i -> {
                Recording.Reading once = saveAndRead("Nobody can ask for this again", Modem.Speed.NORMAL, 1, 20, true);
                equal(false, once.messages().get(0).complete());
                Recording.Reading twice = saveAndRead("Nobody can ask for this again", Modem.Speed.NORMAL, 2, 20, true);
                equal("Nobody can ask for this again", twice.messages().get(0).text());
            });
        });
        check("a damaged short packet does not hide its repeat", () ->
                IntStream.range(0, 20).parallel().forEach(i ->
                        equal("Hi", saveAndRead("Hi", Modem.Speed.FAST, 2, 20, true).messages().get(0).text())));
        check("a recording cut off in the middle keeps the packets before the cut", () -> {
            float[] whole = Recording.make("First part, second part", 'A', Modem.Speed.NORMAL, 12, 1, 10, false);
            Recording.Reading r = Recording.read(Arrays.copyOf(whole, whole.length * 2 / 3));
            equal("First part, ", r.messages().get(0).parts()[0]);
            equal(false, r.messages().get(0).complete());
        });
        check("a silent recording has no messages", () ->
                equal(0, Recording.read(new float[Modem.RATE]).messages().size()));
        check("Bellman-Ford finds the same costs as trying every path", SelfTest::routes);
        check("Bellman-Ford refuses a negative loop", () -> {
            try {
                BellmanFord.run(2, List.of(new BellmanFord.Link(0, 1, -1)), 0);
            } catch (IllegalArgumentException e) {
                return;
            }
            throw new AssertionError("it was accepted");
        });
        check("leaky bucket matches a worked example and loses no bytes silently", () -> {
            List<LeakyBucket.Second> r = LeakyBucket.run(new int[] {40, 120, 0}, 100, 30);
            equal("[Second[arrived=40, dropped=0, sent=30, left=10], Second[arrived=120, dropped=30, sent=30, left=70], "
                    + "Second[arrived=0, dropped=0, sent=30, left=40], Second[arrived=0, dropped=0, sent=30, left=10], "
                    + "Second[arrived=0, dropped=0, sent=10, left=0]]", r.toString());
            equal(160, r.stream().mapToInt(s -> s.sent() + s.dropped()).sum());
        });
        check("TCP delivers everything; UDP delivers all or loses pieces", () -> {
            String text = "Same message, ನಮಸ್ಕಾರ, two sockets";
            equal(text, Sockets.tcp(text).parts()[0]);
            equal(text, String.join("", Sockets.udp(text, 12, 0, new java.util.Random(1)).parts()));
            equal(true, Arrays.stream(Sockets.udp(text, 12, 100, new java.util.Random(1)).parts()).allMatch(p -> p == null));
            equal(true, Arrays.asList(Sockets.udp(text, 12, 50, new java.util.Random(1)).parts()).contains(null));
        });
        check("CDMA separates two senders and rejects a wrong code", SelfTest::cdma);
        System.out.println(failures == 0 ? "\nAll checks passed" : "\n" + failures + " FAILED");
        System.exit(failures == 0 ? 0 : 1);
    }

    /** B's ACK is damaged and read as a longer packet. B must not ask for a resend of its own words. */
    private static void ownVoice() throws Exception {
        SimAir air = new SimAir(15);
        AtomicInteger naks = new AtomicInteger(), acks = new AtomicInteger();
        Station b = new Station('B', air, new Station.Listener() {
            public void sending(Frame f, byte[] raw, int attempt) {
                (f.type() == Frame.Type.NAK ? naks : acks).incrementAndGet();
            }
            public void progress(char at, char from, int id, String[] parts, boolean complete) {}
            public void finished(char from, int id, Station.Report r) {}
        });
        b.start();
        air.start(block -> {});
        try {
            b.hear(new Frame(Frame.Type.DATA, 'A', 1, 0, 1, "x".getBytes()), 0);
            long limit = air.now() + 5000;
            while (acks.get() == 0 && air.now() < limit) Thread.sleep(1);
            long spoken = Modem.CHIRP + 7L * Modem.Speed.NORMAL.symbol, read = Modem.CHIRP + 19L * Modem.Speed.NORMAL.symbol;
            long until = air.now() + read * 1000 / Modem.RATE;
            while (air.now() < until) Thread.sleep(1);
            b.hear(null, read);
            until = air.now() + 600;
            while (air.now() < until) Thread.sleep(1);
            equal(0, naks.get());
            until = air.now() + 3000;
            while (air.now() < until) Thread.sleep(1);
            b.hear(null, spoken);                               // damage from someone else still gets a reply
            until = air.now() + 600;
            while (air.now() < until) Thread.sleep(1);
            equal(1, naks.get());
        } finally {
            b.close();
            air.close();
        }
    }

    private static void flippedBits() {
        byte[] raw = new Frame(Frame.Type.DATA, 'A', 1, 0, 1, "network".getBytes()).encode();
        for (int bit = 0; bit < raw.length * 8; bit++) {
            byte[] damaged = raw.clone();
            damaged[bit / 8] ^= (byte) (1 << bit % 8);
            if (Frame.decode(damaged) != null) throw new AssertionError("missed bit " + bit);
        }
    }

    private static void everyByte() {
        for (int start = 0; start < 256; start += 32) {
            byte[] data = new byte[32];
            for (int i = 0; i < 32; i++) data[i] = (byte) (start + i);
            List<Frame> got = new ArrayList<>();
            Receiver receiver = new Receiver((s, e, raw, f) -> got.add(f));
            float[] wave = Modem.modulate(new Frame(Frame.Type.DATA, 'A', 1, 0, 1, data).encode(), Modem.Speed.NORMAL);
            receiver.feed(new float[3333]);
            receiver.feed(wave);
            receiver.feed(new float[9000]);
            equal(1, got.size());
            if (got.get(0) == null || !Arrays.equals(data, got.get(0).data())) throw new AssertionError("bytes changed");
        }
    }

    private static void routes() {
        java.util.Random random = new java.util.Random(3);
        for (int test = 0; test < 200; test++) {
            List<BellmanFord.Link> links = new ArrayList<>();
            for (int a = 0; a < 6; a++) for (int b = a + 1; b < 6; b++) {
                if (random.nextInt(100) < 45) links.add(new BellmanFord.Link(a, b, 1 + random.nextInt(20)));
            }
            List<BellmanFord.Round> rounds = BellmanFord.run(6, links, 0);
            BellmanFord.Round last = rounds.get(rounds.size() - 1);
            for (int to = 0; to < 6; to++) equal(cheapest(links, 0, to, 1), last.cost()[to]);
        }
    }

    private static double cheapest(List<BellmanFord.Link> links, int at, int to, int visited) {
        if (at == to) return 0;
        double best = Double.POSITIVE_INFINITY;
        for (BellmanFord.Link l : links) {
            int next = l.a() == at ? l.b() : l.b() == at ? l.a() : -1;
            if (next < 0 || (visited & 1 << next) != 0) continue;
            best = Math.min(best, l.cost() + cheapest(links, next, to, visited | 1 << next));
        }
        return best;
    }

    private static void cdma() {
        byte[] a = "Hi from A".getBytes(), b = "B here".getBytes();
        int bits = 8 * 9;
        double[] mix = Cdma.mix(Cdma.spread(a, Cdma.CODE_A, bits), Cdma.spread(b, Cdma.CODE_B, bits), 0.4, 1);
        equal("Hi from A", new String(Cdma.decide(Cdma.despread(mix, Cdma.CODE_A), a.length)));
        equal("B here", new String(Cdma.decide(Cdma.despread(mix, Cdma.CODE_B), b.length)));
        for (double v : Cdma.despread(Cdma.mix(Cdma.spread(a, Cdma.CODE_A, bits), Cdma.spread(b, Cdma.CODE_B, bits), 0, 1),
                Cdma.CODE_WRONG)) if (Math.abs(v) > 1e-9) throw new AssertionError("wrong code heard something");
    }

    private static Recording.Reading saveAndRead(String text, Modem.Speed speed, int times, int noise, boolean clap) {
        byte[] wav = Recording.toWav(Recording.make(text, 'A', speed, 12, times, noise, clap));
        return Recording.read(Recording.fromPcm(Arrays.copyOfRange(wav, 44, wav.length)));
    }

    private record Result(Station.Report report, int broken) {}

    private static Result exchange(String text, Modem.Speed speed, int noise, int echo, int claps, boolean both)
            throws Exception {
        Result r = run(text, speed, noise, 60, echo, claps, both);
        equal(true, r.report().delivered());
        return r;
    }

    private static Result run(String text, Modem.Speed speed, int noise, int distance, int echo, int claps, boolean both)
            throws Exception {
        SimAir air = new SimAir(15);
        air.configure(noise, echo, distance);
        CompletableFuture<Station.Report> doneA = new CompletableFuture<>(), doneB = new CompletableFuture<>();
        CompletableFuture<String> atB = new CompletableFuture<>(), atA = new CompletableFuture<>();
        AtomicInteger broken = new AtomicInteger(), clapsLeft = new AtomicInteger(claps);
        Station.Listener listener = new Station.Listener() {
            public void sending(Frame f, byte[] raw, int attempt) {
                if (f.type() == Frame.Type.DATA && attempt == 1 && clapsLeft.getAndDecrement() > 0) {
                    long at = air.now() + 400;
                    Thread.startVirtualThread(() -> {
                        while (air.now() < at) Thread.onSpinWait();
                        air.clap();
                    });
                }
            }
            public void progress(char at, char from, int id, String[] parts, boolean complete) {
                if (complete) (at == 'B' ? atB : atA).complete(String.join("", parts));
            }
            public void finished(char from, int id, Station.Report r) { (from == 'A' ? doneA : doneB).complete(r); }
        };
        Station a = new Station('A', air, listener), b = new Station('B', air, listener);
        a.configure(speed, 12);
        b.configure(speed, 12);
        Receiver receiver = new Receiver((s, e, raw, f) -> {
            if (f == null) broken.incrementAndGet();
            a.hear(f, e - s);
            b.hear(f, e - s);
        });
        receiver.configure(speed, 12);
        a.start();
        b.start();
        air.start(receiver::feed);
        try {
            a.send(text);
            if (both) b.send("Reply at the same time");
            Station.Report report = doneA.get(40, TimeUnit.SECONDS);
            if (report.delivered()) equal(text, atB.get(5, TimeUnit.SECONDS));
            if (both) {
                equal(true, doneB.get(40, TimeUnit.SECONDS).delivered());
                equal("Reply at the same time", atA.get(5, TimeUnit.SECONDS));
            }
            return new Result(report, broken.get());
        } finally {
            a.close();
            b.close();
            air.close();
        }
    }

    private static void equal(Object want, Object got) {
        if (!want.equals(got)) throw new AssertionError("expected " + want + " but got " + got);
    }

    private static void check(String name, Check check) {
        long t = System.nanoTime();
        try {
            check.run();
            System.out.printf("ok    %s (%d ms)%n", name, (System.nanoTime() - t) / 1_000_000);
        } catch (Throwable e) {
            failures++;
            System.out.printf("FAIL  %s: %s%n", name, e);
        }
    }
}
