package soundnet;

import java.util.Arrays;

/** Listens to a continuous stream of sound and pulls packets out of it. */
public final class Receiver {
    public interface Listener {
        /** One byte was read. {@code position} is the sample where its tone began. */
        default void onByte(long position, int index, int value) {}

        /** A whole packet was read. {@code frame} is null when the CRC did not match. */
        void onPacket(long start, long end, byte[] raw, Frame frame);
    }

    private static final int BLOCK = 8192;
    private static final int LAGS = BLOCK - Modem.CHIRP;
    private static final int CAPACITY = 1 << 17;
    private static final double THRESHOLD = 0.17, QUARTER_THRESHOLD = 0.08;

    private final Listener listener;
    private final Fft fft = new Fft(BLOCK);
    private final double[] chirpRe = new double[BLOCK], chirpIm = new double[BLOCK];
    private final double chirpNorm;
    private final float[] ring = new float[CAPACITY];
    private final double[] z = new double[4];           // memory of the rumble filter
    private long written, search;
    private volatile Modem.Speed speed = Modem.Speed.NORMAL;
    private volatile int usualData = 12;
    private boolean searchInsideDamage;

    // State while a packet is being read; dataStart < 0 means still searching.
    private long dataStart = -1;
    private Modem.Speed lockedSpeed;
    private double[] before;
    private byte[] bytes = new byte[0];
    private int count, expected;

    public Receiver(Listener listener) {
        this.listener = listener;
        double energy = 0;
        for (int i = 0; i < Modem.CHIRP; i++) {
            chirpRe[i] = Modem.chirp()[i];
            energy += chirpRe[i] * chirpRe[i];
        }
        chirpNorm = Math.sqrt(energy);
        fft.forward(chirpRe, chirpIm);
    }

    public void configure(Modem.Speed speed, int usualData) {
        this.speed = speed;
        this.usualData = usualData;
    }

    /**
     * A damaged length makes us read too far, over the packet that follows. With this on, the search
     * goes back to just after the damaged packet's chirp. Meant for recordings, where time does not matter.
     */
    void searchInsideDamage() { searchInsideDamage = true; }

    public void feed(float[] block) {
        for (int from = 0; from < block.length; from += BLOCK) {          // never outrun the ring buffer
            for (int i = from; i < Math.min(block.length, from + BLOCK); i++) {
                ring[(int) (written++ & (CAPACITY - 1))] = (float) highPass(highPass(block[i], 0), 2);
            }
            boolean progress = true;
            while (progress) progress = dataStart < 0 ? findChirp() : readByte();
        }
    }

    // One-pole high-pass at about 900 Hz, used twice: removes fan and traffic rumble.
    private double highPass(double x, int at) {
        double y = 0.888 * (z[at + 1] + x - z[at]);
        z[at] = x;
        z[at + 1] = y;
        return y;
    }

    private float[] slice(long from, int length) {
        float[] out = new float[length];
        for (int i = 0; i < length; i++) out[i] = ring[(int) ((from + i) & (CAPACITY - 1))];
        return out;
    }

    /** Slides the known chirp over the sound and looks for a strong match. */
    private boolean findChirp() {
        if (written - search < BLOCK) return false;
        float[] x = slice(search, BLOCK);
        double[] re = new double[BLOCK], im = new double[BLOCK];
        for (int i = 0; i < BLOCK; i++) re[i] = x[i];
        fft.forward(re, im);
        for (int i = 0; i < BLOCK; i++) {
            double r = re[i] * chirpRe[i] + im[i] * chirpIm[i];
            im[i] = im[i] * chirpRe[i] - re[i] * chirpIm[i];
            re[i] = r;
        }
        fft.inverse(re, im);

        double energy = 1e-6, best = 0;
        int at = -1;
        for (int i = 0; i < Modem.CHIRP; i++) energy += x[i] * x[i];
        for (int lag = 0; lag < LAGS; lag++) {
            double match = Math.abs(re[lag]) / (chirpNorm * Math.sqrt(Math.max(energy, 1e-6)));
            if (match > best) { best = match; at = lag; }
            energy += x[lag + Modem.CHIRP] * x[lag + Modem.CHIRP] - x[lag] * x[lag];
        }
        if (best < THRESHOLD) {
            search += LAGS;
        } else if (at > LAGS - 1024) {
            search += at - 512;                          // the real peak may lie past the edge: look again, centred
        } else if (!sweepsAllTheWay(x, at)) {
            search += at + 256;                          // speech or a whistle, not our chirp
        } else {
            dataStart = search + at + Modem.CHIRP;
            lockedSpeed = speed;
            before = new double[32];
            expected = Frame.HEADER + usualData + Frame.CRC;
            bytes = new byte[Frame.HEADER + Frame.MAX_DATA + Frame.CRC];
            count = 0;
        }
        return true;
    }

    /** Speech can match part of the chirp by accident. A real chirp matches in every quarter. */
    private static boolean sweepsAllTheWay(float[] x, int at) {
        int quarter = Modem.CHIRP / 4, matching = 0;
        for (int q = 0; q < 4; q++) {
            double match = 0, energy = 1e-9, own = 0;
            for (int i = q * quarter; i < (q + 1) * quarter; i++) {
                double c = Modem.chirp()[i];
                match += c * x[at + i];
                energy += x[at + i] * x[at + i];
                own += c * c;
            }
            if (Math.abs(match) / Math.sqrt(energy * own) > QUARTER_THRESHOLD) matching++;
        }
        return matching == 4;
    }

    private boolean readByte() {
        int n = lockedSpeed.symbol;
        long at = dataStart + (long) count * n;
        if (written < at + n) return false;
        int value = Modem.demodulate(slice(at + Modem.GUARD - 128, n - Modem.GUARD), before);
        bytes[count] = (byte) value;
        listener.onByte(at, count, value);
        count++;
        if (count == Frame.HEADER && Frame.plausibleHeader(bytes)) {
            expected = Frame.HEADER + (bytes[4] & 0xFF) + Frame.CRC;
        }
        if (count == expected) {
            byte[] raw = Arrays.copyOf(bytes, count);
            long start = dataStart - Modem.CHIRP, end = dataStart + (long) count * n;
            Frame frame = Frame.decode(raw);
            search = frame == null && searchInsideDamage ? dataStart : end - 256;
            dataStart = -1;
            listener.onPacket(start, end, raw, frame);
        }
        return true;
    }
}
