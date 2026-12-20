package soundnet;

/** In-place radix-2 FFT. Used to find the start chirp and to draw the spectrogram. */
public final class Fft {
    private final int n;
    private final double[] cos, sin;

    public Fft(int n) {
        this.n = n;
        cos = new double[n / 2];
        sin = new double[n / 2];
        for (int i = 0; i < n / 2; i++) {
            cos[i] = Math.cos(2 * Math.PI * i / n);
            sin[i] = Math.sin(2 * Math.PI * i / n);
        }
    }

    public void forward(double[] re, double[] im) {
        for (int i = 1, j = 0; i < n; i++) {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                double t = re[i]; re[i] = re[j]; re[j] = t;
                t = im[i]; im[i] = im[j]; im[j] = t;
            }
        }
        for (int len = 2; len <= n; len <<= 1) {
            int half = len / 2, step = n / len;
            for (int s = 0; s < n; s += len) {
                for (int k = 0; k < half; k++) {
                    double c = cos[k * step], d = -sin[k * step];
                    int a = s + k, b = a + half;
                    double xr = re[b] * c - im[b] * d, xi = re[b] * d + im[b] * c;
                    re[b] = re[a] - xr; im[b] = im[a] - xi;
                    re[a] += xr; im[a] += xi;
                }
            }
        }
    }

    public void inverse(double[] re, double[] im) {
        forward(im, re);
        for (int i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
    }
}
