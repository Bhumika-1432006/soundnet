package soundnet;

import java.util.Arrays;

/**
 * One packet.
 *
 * <pre>
 * | type + sender | message id | packet no. | total | length | data 0..32 | CRC 2 bytes |
 * </pre>
 */
public record Frame(Type type, char from, int messageId, int seq, int total, byte[] data) {
    public static final int HEADER = 5;
    public static final int CRC = 2;
    public static final int MAX_DATA = 32;

    public enum Type { DATA, ACK, NAK }

    public byte[] encode() {
        byte[] out = new byte[HEADER + data.length + CRC];
        out[0] = (byte) ((type.ordinal() + 1) << 4 | (from == 'A' ? 1 : 2));
        out[1] = (byte) messageId;
        out[2] = (byte) seq;
        out[3] = (byte) total;
        out[4] = (byte) data.length;
        System.arraycopy(data, 0, out, HEADER, data.length);
        int crc = Crc16.of(out, out.length - CRC);
        out[out.length - 2] = (byte) (crc >> 8);
        out[out.length - 1] = (byte) crc;
        return out;
    }

    /** Could these first five bytes start a real packet? */
    public static boolean plausibleHeader(byte[] b) {
        int type = (b[0] & 0xFF) >> 4, from = b[0] & 0x0F;
        return type >= 1 && type <= 3 && (from == 1 || from == 2) && (b[4] & 0xFF) <= MAX_DATA;
    }

    public static int sentCrc(byte[] b) {
        return (b[b.length - 2] & 0xFF) << 8 | (b[b.length - 1] & 0xFF);
    }

    /** Returns the packet, or null when the CRC shows it was damaged. */
    public static Frame decode(byte[] b) {
        if (b.length < HEADER + CRC || !plausibleHeader(b)) return null;
        if ((b[4] & 0xFF) != b.length - HEADER - CRC) return null;
        if (Crc16.of(b, b.length - CRC) != sentCrc(b)) return null;
        return new Frame(Type.values()[((b[0] & 0xFF) >> 4) - 1], (b[0] & 0x0F) == 1 ? 'A' : 'B',
                b[1] & 0xFF, b[2] & 0xFF, b[3] & 0xFF, Arrays.copyOfRange(b, HEADER, b.length - CRC));
    }
}
