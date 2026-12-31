package com.flowtivo.tinfirm.diagnostics.internal;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;

/**
 * A destination of error reports (ADR-0070) that speaks Sentry's protocol, served by the JDK on the loopback: unlike
 * {@code SentryStub}'s, it can stall its answer's body after the headers. TEST FIXTURE ONLY.
 */
final class ErrorDestination implements AutoCloseable {

    /** Released when the test ends: a stalled answer ends its body after it. */
    private final CountDownLatch resume = new CountDownLatch(1);

    private final AtomicInteger requests = new AtomicInteger();

    private final AtomicReference<HttpHandler> behaviour = new AtomicReference<>();

    private final HttpServer server;

    ErrorDestination() throws IOException {
        server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/api/42/envelope/", exchange -> {
            requests.incrementAndGet();
            behaviour.get().handle(exchange);
        });
        server.start();
    }

    Dsn dsn() {
        return Dsn.parse("http://0123456789abcdef0123456789abcdef@localhost:" + server.getAddress().getPort() + "/42");
    }

    /** The requests that reached it. */
    AtomicInteger requests() {
        return requests;
    }

    /** Answers from now on with the status and the body. */
    void answers(int status, byte[] body) {
        behaviour.set(exchange -> answer(exchange, status, body));
    }

    /** Answers from now on with the status, a {@code Retry-After} and no body. */
    void answersRetryAfter(int status, String retryAfter) {
        behaviour.set(exchange -> {
            exchange.getResponseHeaders().add("Retry-After", retryAfter);
            answer(exchange, status, new byte[0]);
        });
    }

    /** Answers from now on {@code 200} with 16 bytes of a body without a length, then nothing until it closes. */
    void stalls() {
        behaviour.set(this::stalled);
    }

    private static void answer(HttpExchange exchange, int status, byte[] body) throws IOException {
        try (exchange) {
            exchange.getRequestBody().readAllBytes();
            exchange.sendResponseHeaders(status, body.length == 0 ? -1 : body.length);
            exchange.getResponseBody().write(body);
        }
    }

    private void stalled(HttpExchange exchange) throws IOException {
        try (exchange) {
            exchange.getRequestBody().readAllBytes();
            exchange.sendResponseHeaders(200, 0);
            OutputStream out = exchange.getResponseBody();
            out.write("sixteen bytes...".getBytes(StandardCharsets.UTF_8));
            out.flush();
            resume.await(30, TimeUnit.SECONDS);
        }
        catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
        catch (IOException ex) {
            // The client closed the connection at its deadline: the end of this answer.
        }
    }

    @Override
    public void close() {
        resume.countDown();
        server.stop(0);
    }
}
