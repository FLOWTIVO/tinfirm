package com.flowtivo.tinfirm.support;

import java.io.IOException;
import java.net.ServerSocket;
import java.util.concurrent.ThreadLocalRandom;

/**
 * A local port for a server that must know its own address before it starts. It lies below the range the system hands
 * out by itself (32768 and up on Linux, 49152 and up elsewhere): a port of that range, free when it is picked, may
 * go to a container or to an outgoing connection before the server binds it, a minute later.
 */
public final class TestPorts {

    private static final int FIRST = 20_000;

    private static final int END = 32_768;

    private static final int TRIES = 100;

    private TestPorts() {
    }

    public static int free() {
        IOException last = null;
        for (int i = 0; i < TRIES; i++) {
            int port = ThreadLocalRandom.current().nextInt(FIRST, END);
            // Only looks whether the port is free; no data goes over it.
            try (ServerSocket socket = new ServerSocket(port)) { // nosemgrep: java.lang.security.audit.crypto.unencrypted-socket.unencrypted-socket
                return socket.getLocalPort();
            }
            catch (IOException ex) {
                last = ex;
            }
        }
        throw new IllegalStateException("No free port from " + FIRST + " to " + END, last);
    }
}
