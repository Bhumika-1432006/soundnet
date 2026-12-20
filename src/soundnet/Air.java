package soundnet;

import java.util.function.Consumer;

/** The shared medium. Everything played into it is heard by everyone, including the sender. */
public interface Air extends AutoCloseable {
    /** Starts listening. The listener receives short blocks of samples in order. */
    void start(Consumer<float[]> listener) throws Exception;

    /** Plays a sound and returns once it has finished. */
    void transmit(float[] wave) throws InterruptedException;

    /** Clock in milliseconds that runs at the same pace as the sound. */
    long now();

    /** Extra delay between playing a sound and hearing it, in milliseconds. */
    int latency();

    @Override
    void close();
}
