package soundnet;

import java.util.function.Consumer;

/**
 * Real air. The dashboard page works as the sound card: it plays our waves on the speaker and
 * sends back what the microphone hears. Java alone only gets the microphone after Windows has
 * cleaned it up for speech, and that clean-up removes steady tones. A browser can turn it off.
 */
public final class RealAir implements Air {
    private final Consumer<float[]> play;
    private Consumer<float[]> listener = block -> { };
    private boolean running, playing;

    /** @param play asks the page to play a wave; the page calls {@link #played} when it has finished */
    public RealAir(Consumer<float[]> play) { this.play = play; }

    @Override
    public synchronized void start(Consumer<float[]> listener) {
        this.listener = listener;
        running = true;
    }

    /** Sound from the microphone, in order. */
    public synchronized void heard(float[] sound) {
        for (int at = 0; running && at < sound.length; at += SimAir.BLOCK) {
            listener.accept(java.util.Arrays.copyOfRange(sound, at, Math.min(sound.length, at + SimAir.BLOCK)));
        }
    }

    public synchronized void played() {
        playing = false;
        notifyAll();
    }

    @Override
    public synchronized void transmit(float[] wave) throws InterruptedException {
        playing = true;
        play.accept(wave);
        long limit = now() + wave.length * 1000L / Modem.RATE + 2000;      // in case the page was closed
        while (running && playing && now() < limit) wait(100);
    }

    @Override
    public long now() { return System.nanoTime() / 1_000_000; }

    @Override
    public int latency() { return 350; }

    @Override
    public synchronized void close() {
        running = false;
        notifyAll();
    }
}
