package com.flowtivo.tinfirm.notification.internal;

import java.time.Instant;
import java.util.Collection;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.chat.MemberMessages;
import com.flowtivo.tinfirm.identity.UserDirectory;
import com.flowtivo.tinfirm.identity.UserSummary;
import com.flowtivo.tinfirm.principal.PrincipalInfo;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.vault.RevealedSecret;
import com.flowtivo.tinfirm.vault.VaultService;

/**
 * Who can be reached, and where (ADR-0133): the members who act in the company now, and for each the channels that the
 * company and they switched on. Asked when a notification is written and again before each try of its delivery, so that
 * a channel switched off meanwhile carries nothing more. Runs in the caller's transaction and tenant context.
 */
@Component
class Audience {

    private final NotificationSettingsStore settings;

    private final ChannelStore channels;

    private final DeviceStore devices;

    private final MailProperties mail;

    private final Principals principals;

    private final UserDirectory users;

    private final VaultService vault;

    private final MemberMessages chats;

    Audience(NotificationSettingsStore settings, ChannelStore channels, DeviceStore devices, MailProperties mail,
            Principals principals, UserDirectory users, VaultService vault, MemberMessages chats) {
        this.settings = settings;
        this.channels = channels;
        this.devices = devices;
        this.mail = mail;
        this.principals = principals;
        this.users = users;
        this.vault = vault;
        this.chats = chats;
    }

    /** The members among the principals who act in the company now, each with their account. */
    Map<UUID, UserSummary> members(UUID companyId, Collection<UUID> principalIds) {
        Map<UUID, PrincipalInfo> active = principals.findAll(companyId, principalIds)
            .values()
            .stream()
            .filter(principal -> principal.active() && principal.member() && principal.userId() != null)
            .collect(Collectors.toMap(PrincipalInfo::id, principal -> principal));
        Map<UUID, UserSummary> accounts = users.findAllById(active.values().stream().map(PrincipalInfo::userId).toList());
        return active.values()
            .stream()
            .filter(principal -> Optional.ofNullable(accounts.get(principal.userId()))
                .filter(UserSummary::active)
                .isPresent())
            .collect(Collectors.toMap(PrincipalInfo::id,
                    principal -> Objects.requireNonNull(accounts.get(principal.userId()))));
    }

    Set<UUID> active(UUID companyId, Collection<UUID> principalIds) {
        return new LinkedHashSet<>(members(companyId, principalIds).keySet());
    }

    /** Whether the company sends notifications by email: an admin switched it on, and there is a mail server. */
    boolean emailOffered(NotificationSettingsStore.Row row) {
        return row.emailEnabled() && mail.configured();
    }

    /** Whether the company sends notifications by the chat: an admin switched it on, and a bot of it writes. */
    boolean chatOffered(UUID companyId, NotificationSettingsStore.Row row, MemberMessages.Platform chat) {
        return row.enabled(chat) && !chats.chats(companyId, chat).isEmpty();
    }

    /** The members who act in the company now, whom the chat reaches and who did not switch it off. */
    int membersByChat(UUID companyId, ChannelKind kind) {
        Set<UUID> linked = chats.recipients(companyId, Objects.requireNonNull(kind.chat()), null).keySet();
        Map<UUID, List<ChannelStore.Row>> own = channels.ofAll(companyId, linked);
        return (int) active(companyId, linked).stream().filter(id -> enabled(row(own, id, kind))).count();
    }

    /** The channels each of the members is reached on now. */
    Map<UUID, Set<ChannelKind>> channels(UUID companyId, Collection<UUID> principalIds) {
        NotificationSettingsStore.Row company = settings.find(companyId);
        Map<UUID, List<ChannelStore.Row>> own = channels.ofAll(companyId, principalIds);
        Map<ChannelKind, Set<UUID>> reached = new EnumMap<>(ChannelKind.class);
        for (ChannelKind kind : ChannelKind.values()) {
            reached.put(kind, reached(companyId, company, kind, principalIds, own));
        }
        return principalIds.stream().collect(Collectors.toMap(id -> id, id -> {
            Set<ChannelKind> on = EnumSet.noneOf(ChannelKind.class);
            reached.forEach((kind, members) -> {
                if (members.contains(id)) {
                    on.add(kind);
                }
            });
            return on;
        }));
    }

    /** Which of the members the channel reaches: the company and they switched it on, and it knows where to. */
    private Set<UUID> reached(UUID companyId, NotificationSettingsStore.Row company, ChannelKind kind,
            Collection<UUID> principalIds, Map<UUID, List<ChannelStore.Row>> own) {
        return switch (kind) {
            case EMAIL -> emailOffered(company) ? those(principalIds, id -> enabled(row(own, id, kind))) : Set.of();
            case PUSH -> company.pushEnabled() ? devices.members(companyId, principalIds) : Set.of();
            case SLACK, TEAMS -> {
                MemberMessages.Platform chat = Objects.requireNonNull(kind.chat());
                yield company.enabled(chat) ? those(chats.recipients(companyId, chat, principalIds).keySet(),
                        id -> enabled(row(own, id, kind))) : Set.of();
            }
            case TELEGRAM -> company.bot() != null ? those(principalIds, id -> {
                ChannelStore.Row account = row(own, id, kind);
                return account != null && account.enabled() && account.brokenReason() == null;
            }) : Set.of();
        };
    }

    private static Set<UUID> those(Collection<UUID> principalIds, Predicate<UUID> test) {
        return principalIds.stream().filter(test).collect(Collectors.toSet());
    }

    private static ChannelStore.@Nullable Row row(Map<UUID, List<ChannelStore.Row>> own, UUID principalId,
            ChannelKind kind) {
        return own.getOrDefault(principalId, List.of())
            .stream()
            .filter(channel -> channel.kind() == kind)
            .findFirst()
            .orElse(null);
    }

    /** Email, Slack and Teams are on until the member switches them off. */
    private static boolean enabled(ChannelStore.@Nullable Row own) {
        return own == null || own.enabled();
    }

    /**
     * Where the channel reaches the member now, each of their browsers for push; empty when the member no longer acts in
     * the company, or the company or they switched the channel off.
     *
     * @param purpose why the bot's token or the push key is read, for the audit
     */
    List<Channel.Target> targets(UUID companyId, UUID principalId, ChannelKind kind, String purpose) {
        UserSummary member = members(companyId, List.of(principalId)).get(principalId);
        if (member == null) {
            return List.of();
        }
        NotificationSettingsStore.Row company = settings.find(companyId);
        Map<UUID, List<ChannelStore.Row>> own = channels.ofAll(companyId, List.of(principalId));
        if (!reached(companyId, company, kind, List.of(principalId), own).contains(principalId)) {
            return List.of();
        }
        return switch (kind) {
            case EMAIL -> List.of(new Channel.Target(member.email(), null));
            case PUSH -> {
                String key = secret(companyId, Objects.requireNonNull(company.pushKey()).secretId(), purpose);
                yield devices.of(companyId, principalId)
                    .stream()
                    .map(browser -> new Channel.Target(browser, key))
                    .toList();
            }
            case SLACK, TEAMS -> chats
                .recipients(companyId, Objects.requireNonNull(kind.chat()), List.of(principalId))
                .values()
                .stream()
                .map(Channel.Target::new)
                .toList();
            case TELEGRAM -> List.of(new Channel.Target(
                    Objects.requireNonNull(Objects.requireNonNull(row(own, principalId, kind)).address()),
                    secret(companyId, Objects.requireNonNull(company.bot()).secretId(), purpose)));
        };
    }

    /** Nothing arrives at the target any more: the browser is forgotten, a Telegram account says so to its member. */
    void gone(UUID companyId, UUID principalId, ChannelKind kind, Channel.Target target, String problem, Instant at) {
        if (target.device() != null) {
            devices.deleteEndpoint(companyId, target.device().id(), target.address());
        }
        else {
            channels.broken(companyId, principalId, kind, target.address(), problem, at);
        }
    }

    String secret(UUID companyId, UUID secretId, String purpose) {
        try (RevealedSecret token = vault.reveal(companyId, secretId, purpose)) {
            return token.asString();
        }
    }
}
