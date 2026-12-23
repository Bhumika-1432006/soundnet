package soundnet;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/** Connects the air, the receiver and the stations, and reports everything to the dashboard. */
public final class Engine {
    public enum Mode { SIM, LAPTOP, PAIR }

    private static final Path RESULTS = Path.of("results");
    static final Path TRANSFERS = RESULTS.resolve("transfers.csv");

    private final Consumer<String> out;
    private final Map<Character, Station> stations = new LinkedHashMap<>();
    private final AtomicBoolean measuring = new AtomicBoolean();
    private volatile Air air;
    private Receiver receiver;
    private Mode mode = Mode.SIM;
    private char me = 'A';
    private int noise = 25, echo = 15, distance = 60, dataSize = 12;
    private Modem.Speed speed = Modem.Speed.NORMAL;

    private Sonogram sonogram;

    public Engine(Consumer<String> out) { this.out = out; }

    public synchronized void open(Mode wanted, char station) throws Exception {
        if (air != null) air.close();
        stations.values().forEach(Station::close);
        stations.clear();
        mode = wanted;
        me = station;
        sonogram = new Sonogram(mode == Mode.SIM ? 34 : 8);
        air = mode == Mode.SIM ? new SimAir(1) : new RealAir(this::play);
        receiver = new Receiver(new Receiver.Listener() {
            @Override
            public void onByte(long position, int index, int value) {
                out.accept(Json.object("e", "byte", "i", position, "k", index, "v", value, "n", speed.symbol));
            }

            @Override
            public void onPacket(long start, long end, byte[] raw, Frame f) {
                out.accept(Json.object("e", "rx", "start", start, "end", end, "ok", f != null, "bytes", raw,
                        "from", f == null ? null : f.from(), "type", f == null ? null : f.type(),
                        "id", f == null ? null : f.messageId(), "seq", f == null ? null : f.seq(),
                        "total", f == null ? null : f.total(),
                        "text", f == null ? null : new String(f.data(), StandardCharsets.UTF_8),
                        "sentCrc", Frame.sentCrc(raw), "crc", Crc16.of(raw, raw.length - Frame.CRC)));
                stations.values().forEach(s -> s.hear(f, end - start));
            }
        });
        Station.Listener listener = new Station.Listener() {
            @Override
            public void sending(Frame f, byte[] raw, int attempt) {
                out.accept(Json.object("e", "tx", "from", f.from(), "type", f.type(), "id", f.messageId(),
                        "seq", f.seq(), "total", f.total(), "attempt", attempt, "bytes", raw,
                        "text", new String(f.data(), StandardCharsets.UTF_8)));
            }

            @Override
            public void progress(char at, char from, int id, String[] parts, boolean complete) {
                out.accept(Json.object("e", "message", "at", at, "from", from, "id", id, "parts", parts, "complete", complete));
            }

            @Override
            public void finished(char from, int id, Station.Report r) {
                out.accept(Json.object("e", "done", "from", from, "id", id, "ok", r.delivered(), "packets", r.packets(),
                        "sent", r.sent(), "naks", r.naks(), "timeouts", r.timeouts(), "bytes", r.bytes(), "seconds", r.seconds()));
                log(r);
            }
        };
        for (char name : mode == Mode.PAIR ? new char[] {me} : new char[] {'A', 'B'}) {
            stations.put(name, new Station(name, air, listener));
        }
        apply();
        air.start(this::hear);
        stations.values().forEach(Station::start);
        out.accept(state());
    }

    /** Asks the dashboard to play a wave on the speaker. */
    private void play(float[] wave) {
        byte[] wav = Recording.toWav(wave);
        out.accept(Json.object("e", "play", "pcm",
                Base64.getEncoder().encodeToString(Arrays.copyOfRange(wav, Recording.WAV_HEADER, wav.length))));
    }

    /** Sound the dashboard picked up with the microphone. */
    public void heard(float[] sound) { if (air instanceof RealAir real) real.heard(sound); }

    public void played() { if (air instanceof RealAir real) real.played(); }

    private void hear(float[] block) {
        receiver.feed(block);
        String column = sonogram.column(block);
        out.accept(Json.object("e", "air", "i", sonogram.position(), "s", column));
    }

    private void apply() {
        receiver.configure(speed, dataSize);
        stations.values().forEach(s -> s.configure(speed, dataSize));
        if (air instanceof SimAir sim) sim.configure(noise, echo, distance);
    }

    public synchronized void configure(Map<String, String> q) {
        noise = number(q, "noise", noise, 0, 100);
        echo = number(q, "echo", echo, 0, 100);
        distance = number(q, "distance", distance, 10, 500);
        dataSize = number(q, "size", dataSize, 4, Frame.MAX_DATA);
        if (q.containsKey("speed")) speed = Modem.Speed.valueOf(q.get("speed"));
        apply();
        out.accept(state());
    }

    private static int number(Map<String, String> q, String key, int now, int low, int high) {
        return q.containsKey(key) ? Math.max(low, Math.min(high, Integer.parseInt(q.get(key)))) : now;
    }

    public synchronized String state() {
        return Json.object("e", "state", "mode", mode, "me", me, "noise", noise, "echo", echo, "distance", distance,
                "size", dataSize, "speed", speed, "noiseDb", SimAir.noiseDb(noise, distance));
    }

    public synchronized void send(char from, String text) {
        Station station = stations.get(from);
        if (station == null) throw new IllegalArgumentException("Station " + from + " is on the other laptop.");
        checkText(text);
        station.send(text);
    }

    private static void checkText(String text) {
        if (text.isBlank()) throw new IllegalArgumentException("Type a message first.");
        if (text.getBytes(StandardCharsets.UTF_8).length > 240) {
            throw new IllegalArgumentException("Keep the message under 240 characters. Sound is slow.");
        }
    }

    public synchronized void cancel() { stations.values().forEach(Station::cancel); }

    public synchronized void disturb(String what) {
        if (!(air instanceof SimAir sim)) throw new IllegalArgumentException("This is real air. Make the noise yourself.");
        if (what.equals("clap")) sim.clap(); else sim.whistle();
    }

    public String cdma(String a, String b, double noise) {
        byte[] dataA = a.getBytes(StandardCharsets.UTF_8), dataB = b.getBytes(StandardCharsets.UTF_8);
        if (dataA.length > 24 || dataB.length > 24) throw new IllegalArgumentException("Use 24 characters or fewer.");
        int bits = 8 * Math.max(1, Math.max(dataA.length, dataB.length));
        double[] chipsA = Cdma.spread(dataA, Cdma.CODE_A, bits), chipsB = Cdma.spread(dataB, Cdma.CODE_B, bits);
        double[] mix = Cdma.mix(chipsA, chipsB, noise, System.nanoTime());
        double[] outA = Cdma.despread(mix, Cdma.CODE_A), outB = Cdma.despread(mix, Cdma.CODE_B);
        return Json.object("a", chipsA, "b", chipsB, "mix", mix, "outA", outA, "outB", outB,
                "outWrong", Cdma.despread(mix, Cdma.CODE_WRONG),
                "textA", new String(Cdma.decide(outA, dataA.length), StandardCharsets.UTF_8),
                "textB", new String(Cdma.decide(outB, dataB.length), StandardCharsets.UTF_8));
    }

    /** Turns a message into a .wav file. */
    public byte[] record(Map<String, String> q) {
        String text = q.getOrDefault("text", "");
        checkText(text);
        return Recording.toWav(Recording.make(text, 'A', Modem.Speed.valueOf(q.getOrDefault("speed", "NORMAL")), 12,
                number(q, "times", 1, 1, 3), number(q, "noise", 0, 0, 100), "true".equals(q.get("clap"))));
    }

    /** Runs the noise experiment in the background and streams each point to the dashboard. */
    public void measure() {
        if (!measuring.compareAndSet(false, true)) throw new IllegalArgumentException("A measurement is already running.");
        Thread thread = new Thread(() -> {
            StringBuilder csv = new StringBuilder("speed,noise_db_relative_to_signal,packets_sent,packets_lost_percent\n");
            try {
                for (int db = 4; db <= 24; db += 2) {
                    for (Modem.Speed s : Modem.Speed.values()) {
                        double loss = Measure.lossPercent(s, db, 200);
                        csv.append(String.format(Locale.ROOT, "%s,%d,200,%.1f%n", s, db, loss));
                        out.accept(Json.object("e", "measure", "speed", s, "db", db, "loss", loss, "finished", false));
                    }
                }
                Files.createDirectories(RESULTS);
                Files.writeString(RESULTS.resolve("noise-experiment.csv"), csv);
            } catch (IOException e) {
                error("Could not save results/noise-experiment.csv: " + e.getMessage());
            } finally {
                measuring.set(false);
                out.accept(Json.object("e", "measure", "finished", true));
            }
        }, "measure");
        thread.setDaemon(true);
        thread.start();
    }

    private synchronized void log(Station.Report r) {
        try {
            Files.createDirectories(RESULTS);
            Path file = TRANSFERS;
            String header = Files.exists(file) ? "" :
                    "time,mode,speed,distance_cm,packet_bytes,message_bytes,packets,packets_sent,asked_again,no_reply,seconds,delivered\n";
            Files.writeString(file, header + String.format(Locale.ROOT, "%s,%s,%s,%d,%d,%d,%d,%d,%d,%d,%.2f,%s%n",
                    LocalDateTime.now().truncatedTo(ChronoUnit.SECONDS), mode, speed, distance, dataSize, r.bytes(),
                    r.packets(), r.sent(), r.naks(), r.timeouts(), r.seconds(), r.delivered()),
                    StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException e) {
            error("Could not save results/transfers.csv: " + e.getMessage());
        }
    }

    private void error(String text) { out.accept(Json.object("e", "error", "text", text)); }
}
