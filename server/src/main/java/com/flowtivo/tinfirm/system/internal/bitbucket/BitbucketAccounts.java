package com.flowtivo.tinfirm.system.internal.bitbucket;

import java.net.URLDecoder;
import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.internal.bitbucket.BitbucketPullRequest.Person;
import com.flowtivo.tinfirm.system.internal.http.Json;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;

import tools.jackson.databind.JsonNode;

/**
 * Whose a Bitbucket credential is (ADR-0141). Cloud says it at {@code /user}, except for an access token of a
 * repository, a project or a workspace, which is no account's: such a token is refused, since Tinfirm could not tell
 * what its account wrote or whether it was mentioned. Data Center has no such endpoint, but names the account in the
 * headers of every answer ({@code X-AUSERNAME}, {@code X-AUSERID}).
 */
public final class BitbucketAccounts {

    /** Cloud's words for a token that is no account's; it uses them for a wrong token too. */
    private static final String NO_ACCOUNT = "not supported for this endpoint";

    private BitbucketAccounts() {
    }

    /**
     * An account.
     *
     * @param id    Cloud: the Atlassian account id; Data Center: the numeric id
     * @param login Cloud: the display name, for people to read; Data Center: the user name
     */
    public record Account(String id, @Nullable String login) {
    }

    public static CallResult<Account> of(OutboundHttp http, SystemKind kind, String baseUrl, String token) {
        boolean cloud = kind == SystemKind.BITBUCKET_CLOUD;
        HttpRequest request = http.request(cloud ? BitbucketCloud.api(baseUrl) + "/user"
                : baseUrl + "/rest/api/latest/application-properties")
            .header("Accept", "application/json")
            .header("Authorization", "Bearer " + token.strip())
            .GET()
            .build();
        CallResult<OutboundHttp.Response> sent = http.send(baseUrl, request);
        OutboundHttp.Response response = sent.value();
        if (response == null) {
            return sent.failedAs();
        }
        if (!response.success()) {
            String said = response.body().contains(NO_ACCOUNT) ? ": the token is wrong, or it is an access token of a "
                    + "repository, a project or a workspace, which is no account's; create an API token of the "
                    + "account instead" : "";
            return CallResult.failed(OutboundHttp.kindOf(response.status()), "Bitbucket answered " + response.status()
                    + " when asked whose the token is" + said);
        }
        return cloud ? cloud(Json.parse(response.body())) : dataCenter(response);
    }

    private static CallResult<Account> cloud(@Nullable JsonNode body) {
        Person person = BitbucketCloud.person(body);
        return person != null && person.id() != null ? CallResult.ok(new Account(person.id(), person.name()))
                : CallResult.failed(CallResult.Kind.INVALID, "Bitbucket named no account for the token");
    }

    private static CallResult<Account> dataCenter(OutboundHttp.Response response) {
        String login = response.header("X-AUSERNAME")
            .map(name -> URLDecoder.decode(name.strip(), StandardCharsets.UTF_8))
            .filter(name -> !name.isEmpty())
            .orElse(null);
        if (login == null) {
            // It answers this one to anyone: without the header, it did not take the token.
            return CallResult.failed(CallResult.Kind.UNAUTHORIZED, "Bitbucket did not take the token: it answered as "
                    + "to nobody signed in");
        }
        return CallResult.ok(new Account(response.header("X-AUSERID").map(String::strip)
            .filter(id -> id.matches("[0-9]{1,18}"))
            .orElse(login), login));
    }
}
