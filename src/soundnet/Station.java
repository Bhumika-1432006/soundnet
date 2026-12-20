package soundnet;

import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Queue;
import java.util.Random;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * One end of the conversation. Uses stop-and-wait: send one packet, then wait for "got it"
 * (ACK) or "send again" (NAK). Silence for too long also means send again.
 */
public final class Station {
    public static final int MAX_TRIES = 10;
    private static final int TURNAROUND = 180;

    /** Result of sending one message. */
    public record Report(boolean delivered, int packets, int sent, int naks, int timeouts, int bytes, double seconds) {}

    public interface Listener {
        void sending(Frame frame, byte[] raw, int attempt);

        void progress(char at, char from, int messageId, String[] parts, boolean complete);

        void finished(char from, int messageId, Report report);
    }

    private sealed interface Event {}
    private record Heard(Frame frame) implements Event {}
    private record Broken() implements Event {}
    private record Send(String text) implements Event {}

    private final char name;
    private final Air air;
    private final Listener listener;
    private final BlockingQueue<Event> inbox = new LinkedBlockingQueue<>();
    private final Queue<String> outbox = new ArrayDeque<>();
    private final Random random = new Random();
    private final Thread thread;
    private volatile Modem.Speed speed = Modem.Speed.NORMAL;
    private volatile int dataSize = 12;
    private volatile long deafUntil = Long.MIN_VALUE;
    private volatile boolean cancelled;
    private int nextId = random.nextInt(256);

    // The message currently arriving here.
    private int arrivingId = -1;
    private String[] arriving = {};

    public Station(char name, Air air, Listener listener) {
        this.name = name;
        this.air = air;
        this.listener = listener;
        thread = new Thread(this::run, "station-" + name);
        thread.setDaemon(true);
    }

    public void start() { thread.start(); }

    public void close() { thread.interrupt(); }

    public void configure(Modem.Speed speed, int dataSize) {
        this.speed = speed;
        this.dataSize = dataSize;
    }

    public void send(String text) {
        cancelled = false;
        inbox.add(new Send(text));
    }

    public void cancel() { cancelled = true; }

    /**
     * Called for every packet heard in the air. Our own voice is ignored: a damaged packet
     * counts as ours if it started while we were still talking.
     */
    public void hear(Frame frame, long samples) {
        if (frame != null) {
            if (frame.from() != name) inbox.add(new Heard(frame));
        } else if (air.now() - samples * 1000 / Modem.RATE > deafUntil) {
            inbox.add(new Broken());
        }
    }

    private void run() {
        try {
            while (true) {
                if (!outbox.isEmpty()) {
                    deliver(outbox.remove());
                    continue;
                }
                switch (inbox.take()) {
                    case Send s -> deliver(s.text());
                    case Heard h when h.frame().type() == Frame.Type.DATA -> accept(h.frame());
                    case Broken b -> say(new Frame(Frame.Type.NAK, name, 0, 0, 0, new byte[0]), 1);
                    default -> { }
                }
            }
        } catch (InterruptedException e) {
            // The engine switched modes; this station is done.
        }
    }

    private void deliver(String text) throws InterruptedException {
        List<byte[]> parts = split(text, dataSize);
        int id = nextId = (nextId + 1) & 0xFF;
        int sent = 0, naks = 0, timeouts = 0;
        long began = air.now();
        boolean ok = true;
        for (int seq = 0; seq < parts.size() && ok; seq++) {
            Frame frame = new Frame(Frame.Type.DATA, name, id, seq, parts.size(), parts.get(seq));
            ok = false;
            for (int attempt = 1; attempt <= MAX_TRIES && !ok && !cancelled; attempt++) {
                say(frame, attempt);
                sent++;
                Frame.Type answer = waitForAnswer(id, seq, backoff(attempt));
                if (answer == Frame.Type.ACK) ok = true;
                else if (answer == Frame.Type.NAK) naks++;
                else timeouts++;
            }
        }
        double seconds = (air.now() - began) / 1000.0;
        int bytes = text.getBytes(StandardCharsets.UTF_8).length;
        listener.finished(name, id, new Report(ok, parts.size(), sent, naks, timeouts, bytes, seconds));
    }

    /**
     * Extra random wait in milliseconds before trying again, like Ethernet. The range doubles after every
     * failed try, up to 2 seconds, so two stations that collided soon stop overlapping.
     */
    private int backoff(int attempt) { return random.nextInt(250 << Math.min(attempt - 1, 3)); }

    /** ACK, NAK, or null when nobody answered in time. Keeps listening during the extra wait. */
    private Frame.Type waitForAnswer(int id, int seq, int extra) throws InterruptedException {
        long deadline = air.now() + answerTime() + extra;
        while (air.now() < deadline) {
            Event event = inbox.poll(2, TimeUnit.MILLISECONDS);
            if (event instanceof Send s) {
                outbox.add(s.text());
            } else if (event instanceof Heard h) {
                Frame f = h.frame();
                if (f.type() == Frame.Type.NAK) return Frame.Type.NAK;
                if (f.type() == Frame.Type.ACK && f.messageId() == id && f.seq() == seq) return Frame.Type.ACK;
                if (f.type() == Frame.Type.DATA) {
                    accept(f);                               // the other side is talking too: answer it
                    deadline = air.now() + answerTime() + extra;
                }
            }
        }
        return null;
    }

    private long answerTime() {
        long answer = 1000L * (Modem.CHIRP + (Frame.HEADER + Frame.CRC) * speed.symbol) / Modem.RATE;
        return TURNAROUND + answer + 2L * air.latency() + 400;
    }

    private void accept(Frame f) throws InterruptedException {
        if (f.total() == 0 || f.seq() >= f.total()) return;
        if (f.messageId() != arrivingId || f.total() != arriving.length) {
            arrivingId = f.messageId();
            arriving = new String[f.total()];
        }
        boolean isNew = arriving[f.seq()] == null;
        arriving[f.seq()] = new String(f.data(), StandardCharsets.UTF_8);
        if (isNew) {
            boolean complete = true;
            for (String part : arriving) complete &= part != null;
            listener.progress(name, f.from(), arrivingId, arriving.clone(), complete);
        }
        // A repeat means our ACK was lost, so acknowledge it again.
        say(new Frame(Frame.Type.ACK, name, f.messageId(), f.seq(), f.total(), new byte[0]), 1);
    }

    private void say(Frame frame, int attempt) throws InterruptedException {
        pause(TURNAROUND);
        byte[] raw = frame.encode();
        deafUntil = Long.MAX_VALUE;
        listener.sending(frame, raw, attempt);
        air.transmit(Modem.modulate(raw, speed));
        deafUntil = air.now() + air.latency() + 150;
    }

    private void pause(long ms) throws InterruptedException {
        long until = air.now() + ms;
        while (air.now() < until) Thread.sleep(1);
    }

    /** Cuts text into packets without splitting a character in half. */
    static List<byte[]> split(String text, int size) {
        List<byte[]> parts = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        int used = 0;
        for (int cp : text.codePoints().toArray()) {
            String c = Character.toString(cp);
            int length = c.getBytes(StandardCharsets.UTF_8).length;
            if (used + length > size) {
                parts.add(current.toString().getBytes(StandardCharsets.UTF_8));
                current.setLength(0);
                used = 0;
            }
            current.append(c);
            used += length;
        }
        parts.add(current.toString().getBytes(StandardCharsets.UTF_8));
        return parts;
    }
}
