package soundnet;

import java.util.Random;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;

/** Sends many packets through noise, using the real modem, and counts how many break. */
public final class Measure {
    private Measure() {}

    /** Percentage of packets that did not arrive intact. {@code noiseDb} is noise relative to signal. */
    public static double lossPercent(Modem.Speed speed, double noiseDb, int trials) {
        AtomicInteger good = new AtomicInteger();
        IntStream.range(0, trials).parallel().forEach(trial -> {
            if (arrives(speed, noiseDb, trial * 7919L + speed.ordinal() * 31L + Math.round(noiseDb * 10))) good.incrementAndGet();
        });
        return 100.0 * (trials - good.get()) / trials;
    }

    private static boolean arrives(Modem.Speed speed, double noiseDb, long seed) {
        Random random = new Random(seed);
        byte[] data = new byte[12];
        random.nextBytes(data);
        byte[] raw = new Frame(Frame.Type.DATA, 'A', 1, 0, 1, data).encode();
        float[] wave = Modem.modulate(raw, speed);
        int lead = 2000 + random.nextInt(6000);
        double rms = SimAir.SIGNAL_RMS * Math.pow(10, noiseDb / 20);
        float[] heard = new float[lead + wave.length + 12000];
        for (int i = 0; i < heard.length; i++) {
            double s = i >= lead && i < lead + wave.length ? wave[i - lead] : 0;
            heard[i] = (float) (s + rms * random.nextGaussian());
        }
        boolean[] ok = {false};
        Receiver receiver = new Receiver((start, end, bytes, frame) -> {
            if (frame != null && java.util.Arrays.equals(frame.data(), data)) ok[0] = true;
        });
        receiver.configure(speed, data.length);
        receiver.feed(heard);
        return ok[0];
    }
}
