package com.flowtivo.tinfirm.conversation.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.conversation.BindingInfo;
import com.flowtivo.tinfirm.conversation.ConversationBindings;
import com.flowtivo.tinfirm.system.ToolCallResult;
import com.flowtivo.tinfirm.system.ToolOutcome;

/** When the checks of tool calls go on about a call after it (ADR-0142). */
class CheckedCallsTest {

    private final BindingInfo binding = mock(BindingInfo.class);

    private final AtomicInteger looked = new AtomicInteger();

    @Test
    void aCallThatRanOrMayHaveIsLookedAtAfterwards() {
        assertThat(looks(called(new ToolOutcome.Done(mock(ToolCallResult.class), null, null)))).isTrue();
        assertThat(looks(called(new ToolOutcome.Refused(ToolOutcome.Code.TOOL_FAILED, "No answer in time.")))).isTrue();
        assertThat(looks(called(new ToolOutcome.Refused(ToolOutcome.Code.RESULT_TOO_LARGE, "Too much.")))).isTrue();

        assertThatThrownBy(() -> CheckedCalls.running(() -> {
            throw new IllegalStateException("The connection broke");
        }, looked::incrementAndGet)).hasMessage("The connection broke");
        assertThat(looked).hasValue(4);
    }

    @Test
    void aCallThatNeverRanIsNot() {
        assertThat(looks(called(new ToolOutcome.Reconnect("Jira answered 401")))).isFalse();
        assertThat(looks(called(new ToolOutcome.Refused(ToolOutcome.Code.INVALID_REQUEST, "Name an issue.")))).isFalse();
        assertThat(looks(called(new ToolOutcome.Refused(ToolOutcome.Code.UNKNOWN_TOOL, "No such tool.")))).isFalse();
        assertThat(looks(new ToolRunner.Ran.Held(binding, "Jira is paused"))).isFalse();
        assertThat(looks(new ToolRunner.Ran.Failed(binding))).isFalse();
        assertThat(looks(new ToolRunner.Ran.Unavailable(binding))).isFalse();
        assertThat(looks(new ToolRunner.Ran.Proposed(binding))).isFalse();
    }

    @Test
    void whatGoesWrongAfterwardsLeavesTheCallAsItEnded() {
        ToolRunner.Ran ran = called(new ToolOutcome.Done(mock(ToolCallResult.class), null, null));
        assertThat(CheckedCalls.running(() -> ran, () -> {
            throw new IllegalStateException("No room");
        })).isSameAs(ran);
    }

    private ToolRunner.Ran called(ToolOutcome outcome) {
        return new ToolRunner.Ran.Called(new ConversationBindings.BindingUse.Open(binding), outcome);
    }

    private boolean looks(ToolRunner.Ran ran) {
        int before = looked.get();
        assertThat(CheckedCalls.running(() -> ran, looked::incrementAndGet)).isSameAs(ran);
        return looked.get() > before;
    }
}
