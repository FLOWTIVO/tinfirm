package com.flowtivo.tinfirm.shared.net;

import java.net.URI;
import java.time.Duration;

import org.jspecify.annotations.Nullable;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;

/** Clients of the buckets the operator configures, at AWS or at another store that speaks the S3 API. */
public final class S3Clients {

    private S3Clients() {
    }

    /**
     * A client with a key of its own.
     *
     * @param endpoint      another store's address; blank or null for AWS
     * @param pathStyle     whether the bucket goes in the path instead of the host name
     * @param socketTimeout how long an answer may keep silent
     */
    public static S3Client of(@Nullable String endpoint, String region, boolean pathStyle,
            @Nullable String accessKeyId, @Nullable String secretAccessKey, Duration socketTimeout) {
        var builder = S3Client.builder()
            .region(Region.of(region))
            .credentialsProvider(StaticCredentialsProvider
                .create(AwsBasicCredentials.create(accessKeyId, secretAccessKey)))
            .forcePathStyle(pathStyle)
            .httpClientBuilder(UrlConnectionHttpClient.builder()
                .connectionTimeout(Duration.ofSeconds(10))
                .socketTimeout(socketTimeout));
        if (endpoint != null && !endpoint.isBlank()) {
            builder.endpointOverride(URI.create(endpoint));
        }
        return builder.build();
    }
}
