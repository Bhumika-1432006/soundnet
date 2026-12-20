package soundnet;

import java.util.function.Consumer;
import javax.sound.sampled.AudioFormat;
import javax.sound.sampled.AudioSystem;
import javax.sound.sampled.SourceDataLine;
import javax.sound.sampled.TargetDataLine;

/** Real air: this laptop's speaker and microphone. */
public final class RealAir implements Air {
    private static final AudioFormat FORMAT = new AudioFormat(Modem.RATE, 16, 1, true, false);

    private final Consumer<String> onError;
    private TargetDataLine microphone;
    private SourceDataLine speaker;
    private volatile boolean running;

    public RealAir(Consumer<String> onError) { this.onError = onError; }

    @Override
    public void start(Consumer<float[]> listener) throws Exception {
        microphone = AudioSystem.getTargetDataLine(FORMAT);
        microphone.open(FORMAT, Modem.RATE);
        try {
            speaker = AudioSystem.getSourceDataLine(FORMAT);
            speaker.open(FORMAT, 16384);
        } catch (Exception e) {
            microphone.close();
            throw e;
        }
        running = true;
        microphone.start();
        speaker.start();
        Thread thread = new Thread(() -> {
            byte[] raw = new byte[SimAir.BLOCK * 2];
            while (running) {
                int got = microphone.read(raw, 0, raw.length);
                if (got <= 0) {
                    if (running) onError.accept("The microphone stopped. Check that it is plugged in, then pick the mode again.");
                    return;
                }
                float[] block = new float[got / 2];
                for (int i = 0; i < block.length; i++) {
                    block[i] = (short) ((raw[2 * i + 1] << 8) | (raw[2 * i] & 0xFF)) / 32768f;
                }
                listener.accept(block);
            }
        }, "microphone");
        thread.setDaemon(true);
        thread.start();
    }

    @Override
    public synchronized void transmit(float[] wave) {
        byte[] raw = new byte[wave.length * 2];
        for (int i = 0; i < wave.length; i++) {
            int s = Math.round(Math.max(-1, Math.min(1, wave[i])) * 32767);
            raw[2 * i] = (byte) s;
            raw[2 * i + 1] = (byte) (s >> 8);
        }
        speaker.write(raw, 0, raw.length);
        speaker.drain();
    }

    @Override
    public long now() { return System.nanoTime() / 1_000_000; }

    @Override
    public int latency() { return 350; }

    @Override
    public void close() {
        running = false;
        if (microphone != null) microphone.close();
        if (speaker != null) speaker.close();
    }
}
