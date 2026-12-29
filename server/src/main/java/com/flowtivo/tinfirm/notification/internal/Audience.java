package com.flowtivo.tinfirm.notification.internal;

import java.time.Instant;
import java.util.Collection;
import java.util.EnumSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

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

    Audience(NotificationSettingsStore settings, ChannelStore channels, DeviceStore devices, MailProperties mail,
            Principals principals, UserDirectory users, VaultService vault) {
        this.settings = settings;
        this.channels = channels;
        this.devices = devices;
        this.mail = mail;
        this.principals = principals;
        this.users = users;
        this.vault = vault;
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

    /** The channels each of the members is reached on now. */
    Map<UUID, Set<ChannelKind>> channels(UUID companyId, Collection<UUID> principalIds) {
        NotificationSettingsStore.Row company = settings.find(companyId);
        Map<UUID, List<ChannelStore.Row>> own = channels.ofAll(companyId, principalIds);
        Set<UUID> push = company.pushEnabled() ? devices.members(companyId, principalIds) : Set.of();
        return principalIds.stream().collect(Collectors.toMap(id -> id, id -> {
            Set<ChannelKind> on = EnumSet.noneOf(ChannelKind.class);
            for (ChannelKind kind : ChannelKind.values()) {
                if (on(company, kind, own.getOrDefault(id, List.of())
                    .stream()
                    .filter(channel -> channel.kind() == kind)
                    .findFirst()
                    .orElse(null), push.contains(id))) {
                    on.add(kind);
                }
            }
            return on;
        }));
    }

    private boolean on(NotificationSettingsStore.Row company, ChannelKind kind, ChannelStore.@Nullable Row own,
            boolean device) {
        return switch (kind) {
            case EMAIL -> emailOffered(company) && (own == null || own.enabled());
            case PUSH -> company.pushEnabled() && device;
            case TELEGRAM -> company.bot() != null && own != null && own.enabled() && own.brokenReason() == null;
        };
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
        ChannelStore.Row own = channels.find(companyId, principalId, kind).orElse(null);
        List<DeviceStore.Row> browsers = kind == ChannelKind.PUSH ? devices.of(companyId, principalId) : List.of();
        if (!on(company, kind, own, !browsers.isEmpty())) {
            return List.of();
        }
        return switch (kind) {
            case EMAIL -> List.of(new Channel.Target(member.email(), null));
            case PUSH -> {
                String key = secret(companyId, Objects.requireNonNull(company.pushKey()).secretId(), purpose);
                yield browsers.stream().map(browser -> new Channel.Target(browser.endpoint(), key, browser)).toList();
            }
            case TELEGRAM -> List.of(new Channel.Target(
                    Objects.requireNonNull(Objects.requireNonNull(own).address()),
                    secret(companyId, Objects.requireNonNull(company.bot()).secretId(), purpose)));
        };
    }

    /** Nothing arrives at the target any more: the browser is forgotten, another channel says so to its member. */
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
