package soundnet;

import java.util.ArrayList;
import java.util.List;

/** Smooths bursts: traffic enters a bucket at any rate and leaves at a fixed rate. Overflow is lost. */
final class LeakyBucket {
    /** One second of traffic, in bytes. {@code left} is what still waits in the bucket afterwards. */
    record Second(int arrived, int dropped, int sent, int left) {}

    private LeakyBucket() {}

    static List<Second> run(int[] arrivals, int size, int rate) {
        if (rate < 1) throw new IllegalArgumentException("The bucket must leak at least 1 byte a second.");
        List<Second> out = new ArrayList<>();
        int level = 0;
        for (int t = 0; t < arrivals.length || level > 0; t++) {        // keep going until the bucket is empty
            int arrived = t < arrivals.length ? arrivals[t] : 0;
            int dropped = Math.max(0, level + arrived - size);
            level += arrived - dropped;
            int sent = Math.min(level, rate);
            level -= sent;
            out.add(new Second(arrived, dropped, sent, level));
        }
        return out;
    }
}
