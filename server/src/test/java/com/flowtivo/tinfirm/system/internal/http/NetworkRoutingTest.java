package com.flowtivo.tinfirm.system.internal.http;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.shared.net.AddressGuard;
import com.flowtivo.tinfirm.system.CallResult;

/**
 * A company MCP server reached through one of the operator's networks (ADR-0122): every request goes to the network's
 * gateway, which resolves the host on the network, so the server never resolves it (the hosts here end in
 * {@code .invalid}, which no DNS answers); the gateway's own refusals are told apart from the server's answers; a
 * network the deployment does not declare, and a personal server, send nothing and never fall back to a direct
 * request. The gateway is a stub on loopback that answers each connection with a fixed answer and keeps the request
 * lines it read.
 */
class NetworkRoutingTest {

    private static final String HOST = "wiki.office.invalid";

    private final Gateway gateway = new Gateway();

    private final AtomicInteger sleeps = new AtomicInteger();

    @AfterEach
    void stop() throws IOException {
        gateway.close();
    }

    private OutboundHttp company(boolean allowHttp, String proxy) {
        NetworkProperties networks = new NetworkProperties(Map.of("office",
                new NetworkProperties.Declaration("Office (OpenVPN)", proxy, List.of(), allowHttp)));
        return new OutboundHttp(new OutboundProperties(false, false, Duration.ofSeconds(5), Duration.ofSeconds(10),
                Set.of(), Set.of()), duration -> sleeps.incrementAndGet(), Set.of(), HttpClient.Builder.NO_PROXY,
                networks);
    }

    private OutboundHttp office(boolean allowHttp) {
        OutboundHttp routed = company(allowHttp, gateway.proxy()).of(false, "office");
        assertThat(routed.network()).isEqualTo("office");
        return routed;
    }

    private static CallResult<OutboundHttp.Response> get(OutboundHttp client, String url) {
        return client.send(url, client.request(url).GET().build());
    }

    @Test
    void aRequestGoesToTheGatewayAndTheServerNeverResolvesTheHost() {
        gateway.answer("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\n"
                + "Connection: close\r\n\r\n{}");
        OutboundHttp office = office(true);

        CallResult<OutboundHttp.Response> sent = get(office, "http://" + HOST + "/mcp");

        assertThat(sent.failure()).isNull();
        assertThat(sent.value().status()).isEqualTo(200);
        assertThat(sent.value().body()).isEqualTo("{}");
        // The absolute form: the gateway, not the server, finds the host on the network.
        assertThat(gateway.requestLines()).containsExactly("GET http://" + HOST + "/mcp HTTP/1.1");
    }

    @Test
    void anHttpsServerIsReachedThroughATunnelTheGatewayMayRefuse() {
        gateway.answer("HTTP/1.1 403 Forbidden\r\n" + OutboundHttp.GATEWAY_HEADER
                + ": the host is not on the allowlist\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        OutboundHttp office = office(false);

        CallResult<OutboundHttp.Response> sent = get(office, "https://" + HOST + "/mcp");

        assertThat(sent.failure()).isNotNull();
        assertThat(sent.failure().kind()).isEqualTo(CallResult.Kind.UNAVAILABLE);
        assertThat(sent.failureMessage()).isEqualTo("The gateway of the network office refused to open a connection "
                + "to " + HOST + " (403): the host is not on the network's allowlist, cannot be resolved there, or "
                + "does not answer");
        // A refusal is the gateway's answer, not a dropped connection: a read is not tried again.
        assertThat(gateway.requestLines()).containsExactly("CONNECT " + HOST + ":443 HTTP/1.1");
        assertThat(sleeps).hasValue(0);
    }

    @Test
    void theGatewaysOwnAnswerIsNeverTakenForTheServers() {
        // A 403 the gateway made itself would otherwise read as the server refusing the account's token.
        gateway.answer("HTTP/1.1 403 Forbidden\r\n" + OutboundHttp.GATEWAY_HEADER
                + ": plain http is not allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        CallResult<OutboundHttp.Response> refused = get(office(true), "http://" + HOST + "/mcp");
        assertThat(refused.failure()).isNotNull();
        assertThat(refused.failure().kind()).isEqualTo(CallResult.Kind.UNAVAILABLE);
        assertThat(refused.failureMessage())
            .isEqualTo("The gateway of the network office answered 403 for " + HOST + ": plain http is not allowed");

        // The server's own 403 passes through the gateway, which strips the header from servers' answers.
        gateway.answer("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        CallResult<OutboundHttp.Response> answered = get(office(true), "http://" + HOST + "/mcp");
        assertThat(answered.failure()).isNull();
        assertThat(answered.value().status()).isEqualTo(403);
    }

    @Test
    void aGatewayThatDoesNotAnswerIsNamed() throws IOException {
        int closed;
        // Only reserves a free local port and closes it, so that nothing answers there: no data goes over it.
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) { // nosemgrep: java.lang.security.audit.crypto.unencrypted-socket.unencrypted-socket
            closed = socket.getLocalPort();
        }
        OutboundHttp office = company(false, "http://127.0.0.1:" + closed).of(false, "office");

        CallResult<OutboundHttp.Response> sent = office.send("https://" + HOST,
                office.request("https://" + HOST + "/mcp").POST(HttpRequest.BodyPublishers.noBody()).build());

        assertThat(sent.failure()).isNotNull();
        assertThat(sent.failure().kind()).isEqualTo(CallResult.Kind.UNAVAILABLE);
        assertThat(sent.failureMessage()).startsWith(HOST + " could not be reached through the network office (")
            .endsWith("): its gateway did not answer, or closed the connection");
    }

    @Test
    void aNetworkTheDeploymentDoesNotDeclareSendsNothing() {
        OutboundHttp company = company(true, gateway.proxy());

        for (OutboundHttp unusable : List.of(company.of(false, "lab"), company.unusable("office"))) {
            String network = unusable.network();
            assertThat(unusable.urlProblem("https://" + HOST + "/mcp")).as(network)
                .isEqualTo("the network " + network + " is not one the deployment declares for this server's "
                        + "company (TINFIRM_NETWORKS_" + network.toUpperCase(java.util.Locale.ROOT) + "_*)");
            CallResult<OutboundHttp.Response> sent = get(unusable, "https://" + HOST + "/mcp");
            assertThat(sent.failure()).isNotNull();
            assertThat(sent.failure().kind()).isEqualTo(CallResult.Kind.INVALID);
            assertThat(sent.failureMessage()).startsWith("The request was not sent: the network " + network);
        }
        assertThat(gateway.requestLines()).isEmpty();
    }

    @Test
    void aPersonalServerNeverGoesThroughANetwork() {
        OutboundHttp personal = company(true, gateway.proxy()).of(true, "office");

        assertThat(personal.urlProblem("https://" + HOST + "/mcp")).startsWith("the network office is not one");
        assertThat(get(personal, "https://" + HOST + "/mcp").failureMessage())
            .startsWith("The request was not sent");
        assertThat(gateway.requestLines()).isEmpty();
        // Without a network, a personal server keeps its own client.
        assertThat(company(true, gateway.proxy()).of(true, null).network()).isNull();
    }

    @Test
    void anEndpointThroughANetworkIsCheckedAsTheGatewayReachesIt() {
        OutboundHttp office = office(false);

        // The gateway resolves the host: the server neither resolves it nor checks its addresses.
        assertThat(office.reach(HOST)).isEqualTo(AddressGuard.Reach.GATEWAY);
        assertThat(office.reach("10.8.0.12")).isEqualTo(AddressGuard.Reach.GATEWAY);
        assertThat(office.urlProblem("https://" + HOST + "/mcp")).isNull();
        assertThat(office.urlProblem("https://10.8.0.12/mcp")).isNull();
        // Plain http only where the network allows it, and never credentials, a query or a fragment.
        assertThat(office.urlProblem("http://" + HOST + "/mcp")).contains("TINFIRM_NETWORKS_OFFICE_ALLOW_HTTP");
        assertThat(office(true).urlProblem("http://" + HOST + "/mcp")).isNull();
        assertThat(office.urlProblem("https://user:secret@" + HOST + "/mcp")).contains("credentials");
        assertThat(office.urlProblem("https://" + HOST + "/mcp?token=1")).isNotNull();
        // The direct client is unchanged: the host does not resolve.
        assertThat(company(false, gateway.proxy()).urlProblem("https://" + HOST + "/mcp")).isNotNull();
    }

    @Test
    void aWebSocketNeverGoesThroughANetwork() {
        CallResult<java.net.http.WebSocket> socket = office(false).webSocket("wss://" + HOST + "/socket",
                host -> true, new java.net.http.WebSocket.Listener() {
                });
        assertThat(socket.failure()).isNotNull();
        assertThat(gateway.requestLines()).isEmpty();
    }

    @Test
    void aMalformedGatewayRefusesToStart() {
        assertThatThrownBy(() -> company(false, "socks5://127.0.0.1:1080"))
            .isInstanceOf(IllegalStateException.class)
            .hasMessageStartingWith("TINFIRM_NETWORKS_OFFICE_PROXY names a network's gateway as http://host:port");
    }

    @Test
    void theStatusOfARefusedTunnelIsReadFromTheJdksMessage() {
        assertThat(OutboundHttp.tunnelStatus(new IOException("Tunnel failed, got: 403"))).isEqualTo(403);
        assertThat(OutboundHttp.tunnelStatus(new IOException("Tunnel failed, got: 502 "))).isEqualTo(502);
        assertThat(OutboundHttp.tunnelStatus(new IOException("Connection reset"))).isNull();
        assertThat(OutboundHttp.tunnelStatus(new IOException("Tunnel failed, got: nope"))).isNull();
        assertThat(OutboundHttp.tunnelStatus(new IOException((String) null))).isNull();
    }

    /** A gateway on loopback: each connection gets the answer set last, and its request line is kept. */
    private static final class Gateway implements AutoCloseable {

        private final ServerSocket socket;

        private final List<String> lines = new CopyOnWriteArrayList<>();

        private volatile String answer = "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\n\r\n";

        Gateway() {
            try {
                // A stand-in gateway on the loopback address: an HTTP proxy speaks plain HTTP, as the real one does.
                socket = new ServerSocket(0, 50, InetAddress.getLoopbackAddress()); // nosemgrep: java.lang.security.audit.crypto.unencrypted-socket.unencrypted-socket
            }
            catch (IOException ex) {
                throw new IllegalStateException(ex);
            }
            Thread.ofVirtual().start(this::serve);
        }

        String proxy() {
            return "http://127.0.0.1:" + socket.getLocalPort();
        }

        void answer(String answer) {
            this.answer = answer;
        }

        List<String> requestLines() {
            return List.copyOf(lines);
        }

        private void serve() {
            while (!socket.isClosed()) {
                try (Socket connection = socket.accept()) {
                    BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream(),
                            StandardCharsets.ISO_8859_1));
                    String first = reader.readLine();
                    if (first == null) {
                        continue;
                    }
                    lines.add(first);
                    for (String line = reader.readLine(); line != null && !line.isEmpty(); line = reader.readLine()) {
                        // The headers are not checked.
                    }
                    OutputStream out = connection.getOutputStream();
                    out.write(answer.getBytes(StandardCharsets.ISO_8859_1));
                    out.flush();
                }
                catch (IOException ex) {
                    // Closed by the test, or a connection the client dropped.
                }
            }
        }

        @Override
        public void close() throws IOException {
            socket.close();
        }
    }
}
