package soundnet;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Random;
import java.util.function.Consumer;

/** Virtual air: adds distance, echo, background noise, claps and whistles to the real waveform. */
public final class SimAir implements Air {
    public static final int BLOCK = 1024;
    /** Loudness (RMS) of the data tones before they travel. */
    public static final double SIGNAL_RMS = 0.4;

    private static final class Voice {
        final float[] wave;
        int at;

        Voice(float[] wave) { this.wave = wave; }
    }

    private final double pace;
    private final Random random = new Random();
    private final List<Voice> voices = new ArrayList<>();
    private final float[] history = new float[8192];
    private long position;
    private volatile double noiseRms, echo, gain = 1;
    private double clap, whistlePhase;
    private int whistleLeft;
    private volatile boolean running;

    /** @param pace 1 for real time, higher to run tests faster */
    public SimAir(double pace) { this.pace = pace; }

    /** @param noise 0..100, @param echo 0..100, @param distanceCm 10..500 */
    public void configure(int noise, int echo, int distanceCm) {
        noiseRms = noise == 0 ? 0 : SIGNAL_RMS * Math.pow(10, noise / 100.0 * 3 - 2);
        this.echo = echo / 100.0;
        gain = Math.min(1, 60.0 / distanceCm);
    }

    /** How much louder the noise is than the signal where the listener sits, in decibels. */
    public static double noiseDb(int noise, int distanceCm) {
        return 20 * (noise / 100.0 * 3 - 2) - 20 * Math.log10(Math.min(1, 60.0 / distanceCm));
    }

    public synchronized void clap() { clap = 14; }

    public synchronized void whistle() { whistleLeft = Modem.RATE * 9 / 10; }

    @Override
    public void start(Consumer<float[]> listener) {
        running = true;
        Thread thread = new Thread(() -> {
            long began = System.nanoTime();
            for (long blocks = 0; running; blocks++) {
                listener.accept(nextBlock());
                long due = began + (long) ((blocks + 1) * BLOCK * 1e9 / Modem.RATE / pace);
                long wait = due - System.nanoTime();
                if (wait > 0) {
                    try {
                        Thread.sleep(wait / 1_000_000, (int) (wait % 1_000_000));
                    } catch (InterruptedException e) {
                        return;
                    }
                }
            }
        }, "virtual-air");
        thread.setDaemon(true);
        thread.start();
    }

    synchronized float[] nextBlock() {
        float[] out = new float[BLOCK];
        for (int i = 0; i < BLOCK; i++) {
            double s = 0;
            for (Voice v : voices) if (v.at < v.wave.length) s += v.wave[v.at++];
            s *= gain;
            history[(int) (position & 8191)] = (float) s;
            s += echo * (0.5 * past(390) + 0.35 * past(1100) + 0.2 * past(2250));
            s += noiseRms * random.nextGaussian();
            if (clap > 0.01) {
                s += clap * random.nextGaussian();
                clap *= 0.9997;                                   // fades in roughly 70 ms
            }
            if (whistleLeft > 0) {
                whistleLeft--;
                whistlePhase += 2 * Math.PI * (2300 + 500 * Math.sin(whistleLeft / 9000.0)) / Modem.RATE;
                s += 1.5 * Math.sin(whistlePhase);
            }
            out[i] = (float) s;
            position++;
        }
        for (Iterator<Voice> it = voices.iterator(); it.hasNext(); ) {
            Voice v = it.next();
            if (v.at >= v.wave.length) it.remove();
        }
        notifyAll();
        return out;
    }

    private float past(int samples) { return history[(int) ((position - samples) & 8191)]; }

    /** Starts a sound without waiting for it to finish. */
    synchronized void say(float[] wave) { voices.add(new Voice(wave)); }

    @Override
    public synchronized void transmit(float[] wave) throws InterruptedException {
        Voice voice = new Voice(wave);
        voices.add(voice);
        while (running && voices.contains(voice)) wait(200);
    }

    @Override
    public synchronized long now() { return position * 1000 / Modem.RATE; }

    @Override
    public int latency() { return 30; }

    @Override
    public synchronized void close() {
        running = false;
        notifyAll();
    }
}
