package soundnet;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

/**
 * Messages kept as audio files.
 *
 * A recording is one-way: nobody can answer "send again". Saying the whole message
 * more than once is the only way to survive damage, the same choice UDP senders face.
 */
final class Recording {
    static final int MAX_SECONDS = 180, WAV_HEADER = 44;
    private static final int GAP = Modem.RATE / 4;

    /** One packet found in a recording. {@code frame} is null when the CRC did not match. */
    record Packet(long start, long end, byte[] raw, Frame frame) {}

    /** {@code parts} has a null for every packet that never arrived intact. */
    record Message(char from, int id, String[] parts) {
        boolean complete() { return !Arrays.asList(parts).contains(null); }
        String text() { return String.join("", parts); }
    }

    record Reading(Modem.Speed speed, List<Packet> packets, List<Message> messages) {}

    private Recording() {}

    /** Records a message in simulated air. Claps, if wanted, hit the first copy of the middle packet. */
    static float[] make(String text, char from, Modem.Speed speed, int size, int times, int noise, boolean clap) {
        SimAir air = new SimAir(1);
        air.configure(noise, 15, 60);
        List<byte[]> parts = Station.split(text, size);
        int id = new Random().nextInt(256), hit = parts.size() / 2;
        List<float[]> blocks = new ArrayList<>();
        quiet(air, blocks, GAP);
        for (int time = 0; time < times; time++) {
            for (int seq = 0; seq < parts.size(); seq++) {
                float[] wave = Modem.modulate(
                        new Frame(Frame.Type.DATA, from, id, seq, parts.size(), parts.get(seq)).encode(), speed);
                air.say(wave);
                if (clap && time == 0 && seq == hit) {
                    int third = wave.length / 3;             // two quick claps, so the packet almost always breaks
                    quiet(air, blocks, third);
                    air.clap();
                    quiet(air, blocks, third);
                    air.clap();
                    quiet(air, blocks, third + GAP);
                } else {
                    quiet(air, blocks, wave.length + GAP);
                }
            }
        }
        // Leave headroom, then clip whatever is still too loud, as a real microphone does.
        double noiseRms = noise == 0 ? 0 : SimAir.SIGNAL_RMS * Math.pow(10, SimAir.noiseDb(noise, 60) / 20);
        double scale = (clap ? 0.14 : 0.8) / (1 + 3 * noiseRms);
        float[] out = new float[blocks.size() * SimAir.BLOCK];
        int at = 0;
        for (float[] block : blocks) for (float s : block) out[at++] = (float) Math.max(-1, Math.min(1, s * scale));
        return out;
    }

    private static void quiet(SimAir air, List<float[]> blocks, int samples) {
        for (int done = 0; done < samples; done += SimAir.BLOCK) blocks.add(air.nextBlock());
    }

    /** Finds every packet. The speed is not stored in the sound, so all three are tried. */
    static Reading read(float[] sound) {
        Reading best = null;
        long most = -1;
        for (Modem.Speed speed : new Modem.Speed[] {Modem.Speed.NORMAL, Modem.Speed.CAREFUL, Modem.Speed.FAST}) {
            List<Packet> packets = new ArrayList<>();
            Receiver receiver = new Receiver((start, end, raw, frame) -> {
                if (start >= sound.length) return;
                Packet last = packets.isEmpty() ? null : packets.get(packets.size() - 1);
                if (last != null && last.end() > start) {       // the damaged one before this was read too far
                    packets.set(packets.size() - 1, new Packet(last.start(), start, last.raw(), last.frame()));
                }
                packets.add(new Packet(start, Math.min(end, sound.length), raw, frame));
            });
            receiver.searchInsideDamage();
            receiver.configure(speed, 12);
            receiver.feed(sound);
            // Silence at the end lets a packet that was cut off finish as a damaged one.
            receiver.feed(new float[(Frame.HEADER + Frame.MAX_DATA + Frame.CRC) * speed.symbol + 16_384]);
            long good = packets.stream().filter(p -> p.frame() != null).count();
            if (good > most) {
                most = good;
                best = new Reading(speed, packets, join(packets));
            }
        }
        return best;
    }

    private static List<Message> join(List<Packet> packets) {
        Map<String, Message> messages = new LinkedHashMap<>();
        for (Packet p : packets) {
            Frame f = p.frame();
            if (f == null || f.type() != Frame.Type.DATA || f.seq() >= f.total()) continue;
            Message m = messages.computeIfAbsent(f.from() + " " + f.messageId() + " " + f.total(),
                    k -> new Message(f.from(), f.messageId(), new String[f.total()]));
            m.parts()[f.seq()] = new String(f.data(), StandardCharsets.UTF_8);
        }
        return new ArrayList<>(messages.values());
    }

    /** Everything the Recordings page draws. */
    static String describe(float[] sound) {
        Reading r = read(sound);
        Sonogram sonogram = new Sonogram(-10);
        Object[] columns = new Object[sound.length / SimAir.BLOCK];
        for (int pass = 0; pass < 2; pass++) {               // the first pass only learns how loud the sound is
            sonogram.rewind();
            for (int i = 0; i < columns.length; i++) {
                columns[i] = sonogram.column(Arrays.copyOfRange(sound, i * SimAir.BLOCK, (i + 1) * SimAir.BLOCK));
            }
        }
        Object[] packets = r.packets().stream().map(p -> {
            Frame f = p.frame();
            return (Object) new Json.Raw(Json.object("start", p.start(), "end", p.end(), "ok", f != null,
                    "bytes", p.raw(), "from", f == null ? null : f.from(), "type", f == null ? null : f.type(),
                    "id", f == null ? null : f.messageId(), "seq", f == null ? null : f.seq(),
                    "total", f == null ? null : f.total(),
                    "text", f == null ? null : new String(f.data(), StandardCharsets.UTF_8),
                    "sentCrc", Frame.sentCrc(p.raw()), "crc", Crc16.of(p.raw(), p.raw().length - Frame.CRC)));
        }).toArray();
        Object[] messages = r.messages().stream().map(m -> (Object) new Json.Raw(Json.object(
                "from", m.from(), "id", m.id(), "parts", m.parts(), "complete", m.complete()))).toArray();
        return Json.object("speed", r.speed(), "symbol", r.speed().symbol, "samples", sound.length,
                "block", SimAir.BLOCK, "first", SimAir.BLOCK - Sonogram.WINDOW / 2,
                "columns", columns, "packets", packets, "messages", messages);
    }

    /** 16-bit mono samples, as the browser sends them. */
    static float[] fromPcm(byte[] pcm) {
        if (pcm.length < 2) throw new IllegalArgumentException("That recording is empty.");
        if (pcm.length > MAX_SECONDS * Modem.RATE * 2) {
            throw new IllegalArgumentException("Keep recordings under " + MAX_SECONDS / 60 + " minutes.");
        }
        ByteBuffer in = ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN);
        float[] out = new float[pcm.length / 2];
        for (int i = 0; i < out.length; i++) out[i] = in.getShort() / 32768f;
        return out;
    }

    /** A standard .wav file: 48 kHz, 16-bit, mono. */
    static byte[] toWav(float[] sound) {
        int size = sound.length * 2;
        ByteBuffer out = ByteBuffer.allocate(WAV_HEADER + size).order(ByteOrder.LITTLE_ENDIAN);
        out.put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt(36 + size);
        out.put("WAVEfmt ".getBytes(StandardCharsets.US_ASCII)).putInt(16);
        out.putShort((short) 1).putShort((short) 1).putInt(Modem.RATE).putInt(Modem.RATE * 2);
        out.putShort((short) 2).putShort((short) 16);
        out.put("data".getBytes(StandardCharsets.US_ASCII)).putInt(size);
        for (float s : sound) out.putShort((short) Math.round(s * 32767));
        return out.array();
    }
}
