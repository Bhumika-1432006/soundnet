package soundnet;

import java.util.Arrays;
import java.util.Base64;

/** Turns a stream of sound into picture columns: how loud each pitch is, from low to high. */
final class Sonogram {
    static final int BANDS = 96, WINDOW = 2048;
    private static final double LOWEST = 1200, HIGHEST = 7900;

    private final Fft fft = new Fft(WINDOW);
    private final float[] window = new float[WINDOW];
    private final double floor;
    private double loudest = -20;
    private long heard;

    /** @param floor sounds quieter than this many decibels never fill the picture, so a quiet room looks quiet */
    Sonogram(double floor) { this.floor = floor; }

    /** Starts again from the first sample, already used to how loud this sound is. */
    void rewind() {
        heard = 0;
        Arrays.fill(window, 0);
    }

    /** The sample in the middle of the newest column. */
    long position() { return heard - WINDOW / 2; }

    /** Adds the next block of sound and returns one column, one byte per band, as Base64. */
    String column(float[] block) {
        int n = Math.min(block.length, WINDOW);
        System.arraycopy(window, n, window, 0, WINDOW - n);
        System.arraycopy(block, block.length - n, window, WINDOW - n, n);
        heard += block.length;
        double[] re = new double[WINDOW], im = new double[WINDOW];
        for (int i = 0; i < WINDOW; i++) re[i] = window[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW));
        fft.forward(re, im);
        double[] db = new double[BANDS];
        double peak = -200;
        for (int b = 0; b < BANDS; b++) {
            int from = (int) Math.round((LOWEST + (HIGHEST - LOWEST) * b / BANDS) * WINDOW / Modem.RATE);
            int to = (int) Math.round((LOWEST + (HIGHEST - LOWEST) * (b + 1) / BANDS) * WINDOW / Modem.RATE);
            double power = 1e-12;
            for (int k = from; k < Math.max(to, from + 1); k++) power = Math.max(power, re[k] * re[k] + im[k] * im[k]);
            db[b] = 10 * Math.log10(power);
            peak = Math.max(peak, db[b]);
        }
        loudest += (peak > loudest ? 0.25 : 0.004) * (peak - loudest);
        double top = Math.max(loudest, floor);
        byte[] column = new byte[BANDS];
        for (int b = 0; b < BANDS; b++) column[b] = (byte) Math.max(0, Math.min(255, (db[b] - top + 38) / 38 * 255));
        return Base64.getEncoder().encodeToString(column);
    }
}
