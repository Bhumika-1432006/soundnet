package soundnet;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.concurrent.CompletableFuture;

/** Sends the same message through a real TCP socket and a real UDP socket, both inside this computer. */
final class Sockets {
    /** {@code parts} has a null for every piece that never arrived. */
    record Trip(String[] parts, List<String> log, double millis) {}

    private static final InetAddress HERE = InetAddress.getLoopbackAddress();

    private Sockets() {}

    static Trip tcp(String text) throws Exception {
        List<String> log = new ArrayList<>();
        long began = System.nanoTime();
        try (ServerSocket server = new ServerSocket(0, 1, HERE)) {
            server.setSoTimeout(3000);
            log.add("Server: listening on port " + server.getLocalPort());
            CompletableFuture<String> received = CompletableFuture.supplyAsync(() -> {
                try (Socket client = server.accept()) {
                    client.setSoTimeout(3000);
                    return new String(client.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
                } catch (IOException e) {
                    throw new IllegalStateException(e);
                }
            });
            try (Socket socket = new Socket(HERE, server.getLocalPort())) {
                log.add("Client: connected from port " + socket.getLocalPort() + " (SYN, SYN-ACK, ACK)");
                byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
                socket.getOutputStream().write(bytes);
                log.add("Client: wrote " + bytes.length + " bytes, then closed the connection");
            }
            String got = received.get();
            log.add("Server: read " + got.getBytes(StandardCharsets.UTF_8).length + " bytes, complete and in order");
            return new Trip(new String[] {got}, log, (System.nanoTime() - began) / 1e6);
        }
    }

    /** @param lossPercent how many datagrams to throw away on purpose, because loopback never loses any itself */
    static Trip udp(String text, int size, int lossPercent, Random random) throws IOException {
        List<String> log = new ArrayList<>();
        List<byte[]> pieces = Station.split(text, size);
        String[] parts = new String[pieces.size()];
        long began = System.nanoTime();
        try (DatagramSocket server = new DatagramSocket(0, HERE); DatagramSocket client = new DatagramSocket(0, HERE)) {
            server.setSoTimeout(200);
            log.add("Server: waiting on port " + server.getLocalPort() + ", with no connection");
            int expected = 0;
            for (int i = 0; i < pieces.size(); i++) {
                if (random.nextInt(100) < lossPercent) {
                    log.add("Client: sent datagram " + (i + 1) + ", lost on the way");
                    continue;
                }
                ByteArrayOutputStream datagram = new ByteArrayOutputStream();
                datagram.write(i);                                  // our own number: UDP adds none
                datagram.writeBytes(pieces.get(i));
                client.send(new DatagramPacket(datagram.toByteArray(), datagram.size(), HERE, server.getLocalPort()));
                log.add("Client: sent datagram " + (i + 1));
                expected++;
            }
            byte[] buffer = new byte[512];
            try {
                for (; expected > 0; expected--) {
                    DatagramPacket p = new DatagramPacket(buffer, buffer.length);
                    server.receive(p);
                    parts[buffer[0] & 0xFF] = new String(buffer, 1, p.getLength() - 1, StandardCharsets.UTF_8);
                }
            } catch (SocketTimeoutException e) {
                log.add("Server: waited, but nothing more came");
            }
            long got = java.util.Arrays.stream(parts).filter(p -> p != null).count();
            log.add("Server: received " + got + " of " + parts.length + ". Nobody resends the rest");
            return new Trip(parts, log, (System.nanoTime() - began) / 1e6);
        }
    }
}
