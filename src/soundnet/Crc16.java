package soundnet;

/**
 * CRC-CCITT (16 bit), written as the long division taught in class.
 * Generator: x^16 + x^12 + x^5 + 1 = 0x1021. Starting value: 0xFFFF.
 */
public final class Crc16 {
    private static final int GENERATOR = 0x1021;

    private Crc16() {}

    public static int of(byte[] data, int length) {
        int remainder = 0xFFFF;
        for (int i = 0; i < length; i++) {
            remainder ^= (data[i] & 0xFF) << 8;            // bring down the next 8 bits
            for (int bit = 0; bit < 8; bit++) {
                boolean topBitSet = (remainder & 0x8000) != 0;
                remainder <<= 1;
                if (topBitSet) remainder ^= GENERATOR;     // "subtract" using XOR
                remainder &= 0xFFFF;
            }
        }
        return remainder;
    }
}
