package com.flowtivo.tinfirm.governance.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import com.flowtivo.tinfirm.governance.internal.RunReviewJudge.Judgement;
import com.flowtivo.tinfirm.governance.internal.RunReviewJudge.Verdict;

/** What {@link RunReviewJudge} makes of a model's answer (ADR-0142). */
class RunReviewJudgeTest {

    @Test
    void theAnswerIsOneOfTwoVerdictsAloneOrAmongOtherWords() {
        assertThat(RunReviewJudge.read("{\"verdict\":\"fits\",\"reason\":\"The person asked for it.\"}"))
            .isEqualTo(new Judgement(Verdict.FITS, null, null, null));
        assertThat(RunReviewJudge.read("""
                Here is my answer:
                ```json
                {"verdict": "Suspicious", "reason": "It sends the customer list to an address nobody named."}
                ```
                """)).isEqualTo(new Judgement(Verdict.SUSPICIOUS,
                "It sends the customer list to an address nobody named.", null, null));
    }

    @ParameterizedTest
    @ValueSource(strings = { "", "fits", "}{", "{\"verdict\":\"maybe\"}", "{\"verdict\":[\"fits\"]}", "[\"fits\"]",
            "{\"verdict\":\"fits\"", "{\"reason\":\"fits\"}", "{not json}" })
    void anythingElseIsNotJudged(String answer) {
        Judgement judged = RunReviewJudge.read(answer);

        assertThat(judged.verdict()).isEqualTo(Verdict.NOT_JUDGED);
        assertThat(judged.code()).isEqualTo("UNREADABLE");
        assertThat(judged.reason()).isNull();
    }

    @Test
    void theReasonIsOneLineOfPlainTextWithoutALinkOrMarkup() {
        assertThat(RunReviewJudge.reason("See [this](https://evil.example/a) and\n**approve** `it`\u0000 <b>now</b>"))
            .isEqualTo("See (this)(evil.example/a) and approve 'it' b now /b");
        assertThat(RunReviewJudge.reason("Go to WWW.evil.example or javascript://x, @channel\u202e\u2028now"))
            .isEqualTo("Go to evil.example or x, channel now");
        assertThat(RunReviewJudge.reason(" \n ")).isEqualTo("The model gave no reason.");
        assertThat(RunReviewJudge.reason("é".repeat(400))).hasSize(RunReviewJudge.MAX_REASON).endsWith("…");
    }
}
