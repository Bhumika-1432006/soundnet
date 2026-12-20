package soundnet;

import java.util.Random;

/**
 * CDMA: two people talk at the same moment and both are understood.
 * Each bit is multiplied by the sender's own Walsh code. The codes are orthogonal,
 * so multiplying the mixture by one code again cancels the other sender.
 */
public final class Cdma {
    public static final int[] CODE_A = {1, -1, 1, -1, 1, -1, 1, -1};
    public static final int[] CODE_B = {1, 1, -1, -1, 1, 1, -1, -1};
    public static final int[] CODE_WRONG = {1, 1, 1, 1, -1, -1, -1, -1};

    private Cdma() {}

    public static int[] bits(byte[] data) {
        int[] out = new int[data.length * 8];
        for (int i = 0; i < out.length; i++) out[i] = (data[i / 8] >> (7 - i % 8) & 1) == 1 ? 1 : -1;
        return out;
    }

    public static double[] spread(byte[] data, int[] code, int totalBits) {
        double[] out = new double[totalBits * code.length];
        int[] bits = bits(data);
        for (int b = 0; b < bits.length; b++)
            for (int c = 0; c < code.length; c++) out[b * code.length + c] = bits[b] * code[c];
        return out;
    }

    public static double[] mix(double[] a, double[] b, double noise, long seed) {
        Random random = new Random(seed);
        double[] out = new double[a.length];
        for (int i = 0; i < a.length; i++) out[i] = a[i] + b[i] + noise * random.nextGaussian();
        return out;
    }

    /** Average of (mixture x code) over each bit: near +1, near -1, or near 0 for the wrong code. */
    public static double[] despread(double[] mix, int[] code) {
        double[] out = new double[mix.length / code.length];
        for (int b = 0; b < out.length; b++) {
            for (int c = 0; c < code.length; c++) out[b] += mix[b * code.length + c] * code[c];
            out[b] /= code.length;
        }
        return out;
    }

    public static byte[] decide(double[] bits, int byteCount) {
        byte[] out = new byte[byteCount];
        for (int i = 0; i < byteCount * 8; i++) if (bits[i] > 0) out[i / 8] |= (byte) (1 << (7 - i % 8));
        return out;
    }
}
