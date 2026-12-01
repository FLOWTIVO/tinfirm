package com.flowtivo.tinfirm.run.internal;

import java.io.IOException;
import java.io.UncheckedIOException;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** The session bundle store that {@code tinfirm.session-bundles.store} names (ADR-0097). */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(SessionBundleProperties.class)
class BundleObjectsConfiguration {

    /** Whether an S3 endpoint is plain http to a host other than this machine's loopback (O-6). */
    static boolean plainHttpOffLoopback(@Nullable String endpoint) {
        if (endpoint == null || endpoint.isBlank()) {
            return false;
        }
        java.net.URI uri;
        try {
            uri = java.net.URI.create(endpoint.strip());
        }
        catch (IllegalArgumentException ex) {
            return false;
        }
        if (!"http".equalsIgnoreCase(uri.getScheme())) {
            return false;
        }
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(java.util.Locale.ROOT);
        return !(host.equals("localhost") || host.equals("::1") || host.equals("[::1]") || host.startsWith("127."));
    }

    private static final Logger log = LoggerFactory.getLogger(BundleObjectsConfiguration.class);

    @Bean
    BundleObjects bundleObjects(SessionBundleProperties properties) {
        return switch (properties.store()) {
            case NONE -> {
                log.info("Session bundles are off (tinfirm.session-bundles.store=none): runner hosts keep their "
                        + "session homes");
                yield BundleObjects.NONE;
            }
            case FILESYSTEM -> {
                try {
                    log.info("Session bundles are kept in the directory {}", properties.directory());
                    yield new FileSystemBundleObjects(properties.directory());
                }
                catch (IOException ex) {
                    throw new UncheckedIOException("Cannot use the session bundle directory "
                            + properties.directory(), ex);
                }
            }
            case S3 -> {
                log.info("Session bundles are kept in {}", properties.s3());
                if (plainHttpOffLoopback(properties.s3().endpoint())) {
                    log.warn("The session bundle store's endpoint {} is plain http: the bundles are sealed, but their "
                            + "names, sizes and the store's credentials' signatures cross the network in the clear. Use "
                            + "https, or a store on this machine", properties.s3().endpoint());
                }
                yield new S3BundleObjects(properties.s3());
            }
        };
    }
}
