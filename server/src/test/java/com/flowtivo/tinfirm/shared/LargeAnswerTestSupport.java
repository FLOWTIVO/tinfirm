package com.flowtivo.tinfirm.shared;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.IntegrationTest;

/**
 * A member and an agent whose answer is larger than the response's buffer, so that the server commits the response
 * while it still writes the body: what Spring Session does at that commit and after it is what the tests break.
 */
abstract class LargeAnswerTestSupport extends IntegrationTest {

    /** Instructions larger than the response's buffer (8 KiB), with a mark to look for in a body. */
    static final String MARK = "instructions-mark-";

    record Setup(TestCompany company, ApiClient member, String name, String instructions) {
    }

    Setup setup() {
        TestCompany company = companyWithRoles();
        ApiClient member = loginAs(company.email("MEMBER"));
        String instructions = (MARK + UUID.randomUUID() + " ").repeat(1_500);
        return new Setup(company, member, unique("Helper"), instructions);
    }

    ApiResponse createAgent(Setup setup) {
        return setup.member().post(setup.company().path("/agents"), agent(setup));
    }

    static Map<String, Object> agent(Setup setup) {
        return Map.of("name", setup.name(), "runtimes", List.of("CLAUDE_CODE"), "instructions",
                setup.instructions(), "systems", List.of(), "repositories", List.of(), "shareGroupIds", List.of());
    }

    static String abbreviated(ApiResponse response) {
        String body = response.body();
        return response.status() + " " + (body.length() > 400 ? body.substring(0, 400) + "…" : body);
    }
}
