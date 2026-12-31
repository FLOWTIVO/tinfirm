package com.flowtivo.tinfirm.skill;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;

import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.IntegrationTest.TestCompany;

/** The skills and agents that the tests of their locks create through the API. */
final class TestSkills {

    private TestSkills() {
    }

    /** A skill the person uploads. */
    static UUID skill(ApiClient actor, TestCompany company) {
        String name = "write-story-" + UUID.randomUUID().toString().substring(0, 8);
        ApiResponse created = actor.upload(company.path("/skills"), SkillIntegrationTest.skillMd(name,
                "Writes stories"));
        assertThat(created.status()).as("skill: %s", created).isEqualTo(201);
        return UUID.fromString(created.json().get("id").asString());
    }
}
