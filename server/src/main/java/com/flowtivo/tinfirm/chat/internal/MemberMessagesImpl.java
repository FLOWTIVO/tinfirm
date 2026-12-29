package com.flowtivo.tinfirm.chat.internal;

import java.time.Instant;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

import com.flowtivo.tinfirm.account.AccountInfo;
import com.flowtivo.tinfirm.account.Accounts;
import com.flowtivo.tinfirm.account.ChatAccounts;
import com.flowtivo.tinfirm.chat.MemberMessages;
import com.flowtivo.tinfirm.shared.tx.NoTransaction;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.ChatSystemInfo;
import com.flowtivo.tinfirm.system.ChatSystems;
import com.flowtivo.tinfirm.system.SystemKind;

/**
 * {@link MemberMessages}: the member's link names their chat user, and {@code chat_user} where that one's direct message
 * with the bot is. Slack opens it for any member of the workspace; Teams lets the bot write first only where the member
 * wrote to it before, in the conversation their message named. Who the chat user is, is asked again after an hour, as
 * for a message from them ({@link ChatAudience}, C6): only a member of the workspace is written to.
 */
@Service
class MemberMessagesImpl implements MemberMessages {

    private final ChatSystems chatSystems;

    private final ChatAccounts chatAccounts;

    private final Accounts accounts;

    private final ChatStore store;

    private final ChatBot bot;

    private final ChatAudience audience;

    private final ChatPoster poster;

    private final SystemTransactions transactions;

    MemberMessagesImpl(ChatSystems chatSystems, ChatAccounts chatAccounts, Accounts accounts, ChatStore store,
            ChatBot bot, ChatAudience audience, ChatPoster poster, SystemTransactions transactions) {
        this.chatSystems = chatSystems;
        this.chatAccounts = chatAccounts;
        this.accounts = accounts;
        this.store = store;
        this.bot = bot;
        this.audience = audience;
        this.poster = poster;
        this.transactions = transactions;
    }

    @Override
    public List<String> chats(UUID companyId, Platform platform) {
        return writing(companyId, platform).stream().map(ChatSystemInfo::name).toList();
    }

    /** The chats whose bot writes; one that waits for a new token is among them: what is sent then waits too. */
    private List<ChatSystemInfo> writing(UUID companyId, Platform platform) {
        return chatSystems.withBot(companyId, SystemKind.valueOf(platform.name()))
            .stream()
            .filter(system -> bot.state(system) != ChatBot.State.PAUSED)
            .toList();
    }

    /** A member's way in one chat. */
    private record Way(Recipient recipient, boolean usable, @Nullable Instant seen) {

        /** The better one: whose bot works, then where the member wrote last. */
        static final Comparator<Way> BEST = Comparator.comparing(Way::usable)
            .thenComparing(Way::seen, Comparator.nullsFirst(Comparator.naturalOrder()));
    }

    @Override
    public Map<UUID, Recipient> recipients(UUID companyId, Platform platform,
            @Nullable Collection<UUID> principalIds) {
        Map<UUID, Way> best = new HashMap<>();
        for (ChatSystemInfo system : writing(companyId, platform)) {
            boolean usable = bot.state(system) == ChatBot.State.USABLE;
            List<AccountInfo> linked = chatAccounts.ofMembers(companyId, system.id(), principalIds);
            Map<String, ChatStore.ChatUser> users = store.usersOfIdentities(system.id(),
                    linked.stream().map(AccountInfo::externalId).filter(Objects::nonNull).toList());
            for (AccountInfo account : linked) {
                ChatStore.ChatUser user = users.get(account.externalId());
                if (user == null ? !system.slack() : !reached(system, user)) {
                    continue;
                }
                UUID principalId = Objects.requireNonNull(account.principalId());
                String name = user != null && user.displayName() != null ? user.displayName()
                        : account.externalLogin();
                best.merge(principalId, new Way(new Recipient(companyId, system.id(), principalId, system.name(),
                        name), usable, user != null ? user.lastSeenAt() : null),
                        (one, other) -> Collections.max(List.of(one, other), Way.BEST));
            }
        }
        Map<UUID, Recipient> recipients = new LinkedHashMap<>();
        best.forEach((principalId, way) -> recipients.put(principalId, way.recipient()));
        return recipients;
    }

    /** Whether the bot may write to the chat user: a member as last asked, on Teams one whose chat it knows. */
    private static boolean reached(ChatSystemInfo system, ChatStore.ChatUser user) {
        return (user.audience() == null || ChatAudience.Audience.MEMBER.name().equals(user.audience()))
                && (system.slack() || ChatLinks.target(user.dmRef()) != null);
    }

    /** The member's chat user now, and their direct message with the bot where it is known. */
    private record To(ChatSystemInfo system, String userId, ChatPoster.@Nullable Target target) {
    }

    @Override
    public CallResult<Boolean> send(Recipient recipient, Message message) {
        NoTransaction.require("A message to a member's chat");
        UUID companyId = recipient.companyId();
        UUID systemId = recipient.systemId();
        To to = transactions.inCompany(companyId, () -> to(recipient));
        if (to == null) {
            return CallResult.failed(CallResult.Kind.NOT_FOUND, "The person's chat user is no longer linked");
        }
        ChatPoster.Target known = to.target();
        boolean member;
        try {
            member = audience.of(to.system(), to.userId(), known != null ? known.channelId() : null,
                    known != null ? known.serviceUrl() : null).member();
        }
        catch (IllegalStateException ex) {
            return CallResult.failed(CallResult.Kind.UNAVAILABLE, "The chat could not be asked who the person's chat "
                    + "user is");
        }
        if (!member) {
            return CallResult.failed(CallResult.Kind.FORBIDDEN, "The person's chat user is no member of the workspace "
                    + "any more");
        }
        ChatPoster.Target target = known;
        if (target == null) {
            ChatPoster.Sent<String> opened = poster.openDirect(companyId, systemId, to.userId(), null,
                    ChatPoster.Attempts.ONCE);
            if (!opened.ok()) {
                return failed(opened);
            }
            target = new ChatPoster.Target(Objects.requireNonNull(opened.value()), null, null);
        }
        ChatPoster.Sent<String> posted = poster.toMember(companyId, systemId, target, message);
        return posted.ok() ? CallResult.ok(true) : failed(posted);
    }

    /** In a transaction of the company: null once the link, the system or, on Teams, the known chat is gone. */
    private @Nullable To to(Recipient recipient) {
        UUID companyId = recipient.companyId();
        ChatSystemInfo system = chatSystems.find(companyId, recipient.systemId()).orElse(null);
        String identity = accounts.of(companyId, recipient.systemId(), recipient.principalId())
            .map(AccountInfo::externalId)
            .orElse(null);
        if (system == null || identity == null) {
            return null;
        }
        ChatStore.ChatUser user = store.usersOfIdentities(system.id(), Set.of(identity)).get(identity);
        ChatPoster.Target target = user != null ? ChatLinks.target(user.dmRef()) : null;
        if (system.slack()) {
            return new To(system, identity, target);
        }
        return user != null && target != null ? new To(system, user.externalId(), target) : null;
    }

    private static CallResult<Boolean> failed(ChatPoster.Sent<?> sent) {
        CallResult.Failure failure = sent.failure();
        return failure != null ? CallResult.failed(failure)
                : CallResult.failed(CallResult.Kind.UNAUTHORIZED, "The chat's bot cannot be used now: "
                        + Objects.requireNonNullElse(sent.noBot(), "it was refused"));
    }
}
