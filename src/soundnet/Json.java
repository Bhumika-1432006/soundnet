package soundnet;

import java.util.Locale;

/** Just enough JSON writing for the dashboard. */
final class Json {
    /** Text that is JSON already. */
    record Raw(String json) {}

    private Json() {}

    static String object(Object... pairs) {
        StringBuilder out = new StringBuilder("{");
        for (int i = 0; i < pairs.length; i += 2) {
            if (i > 0) out.append(',');
            out.append(value(pairs[i])).append(':').append(value(pairs[i + 1]));
        }
        return out.append('}').toString();
    }

    private static String value(Object v) {
        if (v == null) return "null";
        if (v instanceof Raw raw) return raw.json();
        if (v instanceof Double d) return Double.isFinite(d) ? String.format(Locale.ROOT, "%.3f", d) : "null";
        if (v instanceof Number || v instanceof Boolean) return v.toString();
        if (v instanceof byte[] bytes) {
            StringBuilder out = new StringBuilder("[");
            for (int i = 0; i < bytes.length; i++) out.append(i > 0 ? "," : "").append(bytes[i] & 0xFF);
            return out.append(']').toString();
        }
        if (v instanceof double[] numbers) {
            StringBuilder out = new StringBuilder("[");
            for (int i = 0; i < numbers.length; i++) out.append(i > 0 ? "," : "").append(value(numbers[i]));
            return out.append(']').toString();
        }
        if (v instanceof Object[] items) {
            StringBuilder out = new StringBuilder("[");
            for (int i = 0; i < items.length; i++) out.append(i > 0 ? "," : "").append(value(items[i]));
            return out.append(']').toString();
        }
        StringBuilder out = new StringBuilder("\"");
        for (char c : v.toString().toCharArray()) {
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c < 0x20 || c == 0x2028 || c == 0x2029 || Character.isSurrogate(c)) out.append(String.format("\\u%04x", (int) c));
            else out.append(c);
        }
        return out.append('"').toString();
    }
}
