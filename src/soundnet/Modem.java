package soundnet;

/**
 * Turns bytes into sound.
 *
 * Every byte becomes two tones played together, like a phone keypad:
 * the first 4 bits pick one of 16 low tones, the last 4 bits pick one of 16 high tones.
 * A rising chirp in front of each packet tells the receiver exactly where it starts.
 */
public final class Modem {
    public static final int RATE = 48_000;
    public static final double LOW_BASE = 1500, HIGH_BASE = 3000, SPACING = 93.75;
    private static final double ECHO = 0.1;
    public static final int CHIRP = 4096;
    /** Start of every tone that the receiver skips, so echoes of the previous tone die out. */
    public static final int GUARD = 512;
    private static final int RAMP = 128;

    public enum Speed {
        CAREFUL(3072), NORMAL(2048), FAST(1536);

        public final int symbol;

        Speed(int symbol) { this.symbol = symbol; }
    }

    private static final float[] CHIRP_WAVE = makeChirp();

    private Modem() {}

    public static double lowTone(int nibble) { return LOW_BASE + SPACING * nibble; }

    public static double highTone(int nibble) { return HIGH_BASE + SPACING * nibble; }

    public static float[] chirp() { return CHIRP_WAVE; }

    private static float[] makeChirp() {
        float[] w = new float[CHIRP];
        double f0 = 1500, f1 = 4500, seconds = (double) CHIRP / RATE;
        for (int i = 0; i < CHIRP; i++) {
            double t = (double) i / RATE;
            double phase = 2 * Math.PI * (f0 * t + (f1 - f0) * t * t / (2 * seconds));
            w[i] = (float) (0.8 * Math.sin(phase) * edge(i, CHIRP));
        }
        return w;
    }

    /** Fades the first and last few samples so tones do not click. */
    private static double edge(int i, int length) {
        int d = Math.min(i, length - 1 - i);
        return d >= RAMP ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * d / RAMP);
    }

    public static float[] modulate(byte[] bytes, Speed speed) {
        int n = speed.symbol;
        float[] out = new float[CHIRP + bytes.length * n];
        System.arraycopy(CHIRP_WAVE, 0, out, 0, CHIRP);
        for (int k = 0; k < bytes.length; k++) {
            double low = 2 * Math.PI * lowTone((bytes[k] >> 4) & 0xF) / RATE;
            double high = 2 * Math.PI * highTone(bytes[k] & 0xF) / RATE;
            for (int i = 0; i < n; i++) {
                out[CHIRP + k * n + i] = (float) (0.4 * (Math.sin(low * i) + Math.sin(high * i)) * edge(i, n));
            }
        }
        return out;
    }

    /** Goertzel algorithm: how strong is one exact frequency in this slice of sound? */
    public static double strength(float[] x, int from, int length, double frequency) {
        double coefficient = 2 * Math.cos(2 * Math.PI * frequency / RATE), s1 = 0, s2 = 0;
        for (int i = from; i < from + length; i++) {
            double s = x[i] + coefficient * s1 - s2;
            s2 = s1;
            s1 = s;
        }
        return s1 * s1 + s2 * s2 - coefficient * s1 * s2;
    }

    /**
     * Reads one byte back: the loudest low tone and the loudest high tone win.
     * The last byte still echoes in the room, so a tenth of its strength is taken off first.
     * @param before strength of the 32 tones in the last byte; updated for the next one
     */
    public static int demodulate(float[] x, double[] before) {
        int low = 0, high = 0;
        double bestLow = Double.NEGATIVE_INFINITY, bestHigh = Double.NEGATIVE_INFINITY;
        for (int i = 0; i < 16; i++) {
            double l = strength(x, 0, x.length, lowTone(i)), h = strength(x, 0, x.length, highTone(i));
            double newLow = l - ECHO * before[i], newHigh = h - ECHO * before[16 + i];
            if (newLow > bestLow) { bestLow = newLow; low = i; }
            if (newHigh > bestHigh) { bestHigh = newHigh; high = i; }
            before[i] = l;
            before[16 + i] = h;
        }
        return low << 4 | high;
    }
}
