package com.flowtivo.tinfirm.run.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** A session bundle store reached over plain http, off this machine, is warned about at start (the test report's O-6). */
class BundleObjectsConfigurationTest {

    @Test
    void plainHttpOffLoopbackIsWarnedAbout() {
        assertThat(BundleObjectsConfiguration.plainHttpOffLoopback("http://10.0.0.5:8333")).isTrue();
        assertThat(BundleObjectsConfiguration.plainHttpOffLoopback("HTTP://store.internal")).isTrue();

        assertThat(BundleObjectsConfiguration.plainHttpOffLoopback("https://s3.eu-central-1.amazonaws.com")).isFalse();
        assertThat(BundleObjectsConfiguration.plainHttpOffLoopback("http://127.0.0.1:9000")).isFalse();
        assertThat(BundleObjectsConfiguration.plainHttpOffLoopback("http://localhost:9000")).isFalse();
        assertThat(BundleObjectsConfiguration.plainHttpOffLoopback("http://[::1]:9000")).isFalse();
        assertThat(BundleObjectsConfiguration.plainHttpOffLoopback(null)).isFalse();
        assertThat(BundleObjectsConfiguration.plainHttpOffLoopback(" ")).isFalse();
    }
}
