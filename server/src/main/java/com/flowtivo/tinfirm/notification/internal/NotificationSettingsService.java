package com.flowtivo.tinfirm.notification.internal;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.chat.MemberMessages;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.ChatNotificationSettings;
import com.flowtivo.tinfirm.shared.api.model.EmailNotificationSettings;
import com.flowtivo.tinfirm.shared.api.model.NotificationFailure;
import com.flowtivo.tinfirm.shared.api.model.NotificationSettings;
import com.flowtivo.tinfirm.shared.api.model.NotificationSettingsRequest;
import com.flowtivo.tinfirm.shared.api.model.PushNotificationSettings;
import com.flowtivo.tinfirm.shared.api.model.TelegramNotificationSettings;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.TelegramCalls;
import com.flowtivo.tinfirm.vault.SecretWriter;

/**
 * The company's notification channels (ADR-0133), which OWNER and ADMIN choose ({@code MANAGE_NOTIFICATIONS}): email,
 * once the deployment names a mail server; push notifications, with a key pair of the company's own, made when they are
 * first switched on; the Tinfirm bots of its Slack and Teams, once one is set on the system (§15.16); and the company's
 * own Telegram bot, whose token is checked with Telegram. The key pair and that token are internal secrets of the
 * vault. Audited as {@code notification_settings.changed}.
 */
@Service
class NotificationSettingsService {

    static final String TARGET = "notification_settings";

    private static final String SECRET = "TELEGRAM_BOT_TOKEN";

    private static final String PUSH_SECRET = "NOTIFICATION_PUSH_KEY";

    private static final Duration FAILURES = Duration.ofDays(7);

    private final NotificationSettingsStore store;

    private final ChannelStore channels;

    private final DeviceStore devices;

    private final NotificationStore notifications;

    private final Audience audience;

    private final MemberMessages chats;

    private final MailProperties mail;

    private final TelegramCalls telegram;

    private final SecretWriter secrets;

    private final CompanyAccessGuard companyAccess;

    private final AuditLog auditLog;

    private final TransactionTemplate transactions;

    private final TimeSource time;

    NotificationSettingsService(NotificationSettingsStore store, ChannelStore channels, DeviceStore devices,
            NotificationStore notifications, Audience audience, MemberMessages chats, MailProperties mail,
            TelegramCalls telegram, SecretWriter secrets, CompanyAccessGuard companyAccess, AuditLog auditLog,
            PlatformTransactionManager transactionManager, TimeSource time) {
        this.store = store;
        this.channels = channels;
        this.devices = devices;
        this.notifications = notifications;
        this.audience = audience;
        this.chats = chats;
        this.mail = mail;
        this.telegram = telegram;
        this.secrets = secrets;
        this.companyAccess = companyAccess;
        this.auditLog = auditLog;
        this.transactions = new TransactionTemplate(transactionManager);
        this.time = time;
    }

    @Transactional(readOnly = true)
    public NotificationSettings get(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.MANAGE_NOTIFICATIONS);
        return view(companyId);
    }

    @Transactional
    public NotificationSettings put(UUID companyId, NotificationSettingsRequest request) {
        companyAccess.require(companyId, CompanyPermission.MANAGE_NOTIFICATIONS);
        Instant now = time.now();
        NotificationSettingsStore.Row before = store.lock(companyId, now);
        boolean email = Objects.requireNonNullElse(request.getEmailEnabled(), before.emailEnabled());
        boolean push = Objects.requireNonNullElse(request.getPushEnabled(), before.pushEnabled());
        if (email && !before.emailEnabled() && !mail.configured()) {
            throw ApiException.conflict(ProblemCode.MAIL_NOT_CONFIGURED, "This Tinfirm has no mail server: its operator "
                    + "names one with TINFIRM_MAIL_HOST");
        }
        List<String> changed = new ArrayList<>();
        if (email != before.emailEnabled()) {
            store.saveEmail(companyId, email, now, CurrentActor.requireUser().id());
            changed.add("emailEnabled");
        }
        if (push != before.pushEnabled()) {
            NotificationSettingsStore.PushKey key = before.pushKey() != null ? before.pushKey() : newKey(companyId);
            store.savePush(companyId, push, key, now, CurrentActor.requireUser().id());
            changed.add("pushEnabled");
        }
        chat(companyId, before, MemberMessages.Platform.SLACK, request.getSlackEnabled(), now)
            .ifPresent(changed::add);
        chat(companyId, before, MemberMessages.Platform.TEAMS, request.getTeamsEnabled(), now)
            .ifPresent(changed::add);
        if (!changed.isEmpty()) {
            audit(companyId, changed);
        }
        return view(companyId);
    }

    /** Switches a chat's channel, if that changes it: the name of what changed. */
    private Optional<String> chat(UUID companyId, NotificationSettingsStore.Row before, MemberMessages.Platform chat,
            @Nullable Boolean enabled, Instant now) {
        if (enabled == null || enabled == before.enabled(chat)) {
            return Optional.empty();
        }
        boolean slack = chat == MemberMessages.Platform.SLACK;
        if (enabled && chats.chats(companyId, chat).isEmpty()) {
            throw ApiException.conflict(ProblemCode.BOT_NOT_SET, "No " + (slack ? "Slack" : "Teams") + " with a Tinfirm "
                    + "bot is connected, or its system is paused: set one up under Systems first");
        }
        store.saveChat(companyId, chat, enabled, now, CurrentActor.requireUser().id());
        return Optional.of(slack ? "slackEnabled" : "teamsEnabled");
    }

    /** The key pair the members' browsers subscribe with, made once: another one would end every subscription. */
    private NotificationSettingsStore.PushKey newKey(UUID companyId) {
        PushKeys keys = PushKeys.generate();
        return new NotificationSettingsStore.PushKey(secrets.createInternal(companyId, PUSH_SECRET,
                "The key pair of the company's push notifications", keys.serialized()), keys.publicKey());
    }

    /** Checks the token with Telegram, outside any transaction, and stores it. */
    NotificationSettings connectBot(UUID companyId, String given) {
        String token = given.strip();
        transactions.executeWithoutResult(status -> companyAccess.require(companyId,
                CompanyPermission.MANAGE_NOTIFICATIONS));
        if (!TelegramCalls.isToken(token)) {
            throw ApiException.badRequest(ProblemCode.TELEGRAM_TOKEN_REFUSED, "This is not a Telegram bot's token: copy "
                    + "it from @BotFather as it is, such as 123456789:AA…");
        }
        CallResult<TelegramCalls.Bot> checked = telegram.bot(token);
        CallResult.Failure failure = checked.failure();
        if (failure != null) {
            throw failure.kind() == CallResult.Kind.UNAUTHORIZED
                    ? ApiException.badRequest(ProblemCode.TELEGRAM_TOKEN_REFUSED, failure.message())
                    : new ApiException(HttpStatus.BAD_GATEWAY, ProblemCode.GATEWAY_UNREACHABLE, failure.message());
        }
        TelegramCalls.Bot bot = Objects.requireNonNull(checked.value());
        if (bot.webhook()) {
            throw ApiException.conflict(ProblemCode.TELEGRAM_BOT_BUSY, "@" + bot.username() + " delivers its messages to "
                    + "another program, so Tinfirm could not read who connects to it. Make a bot of Tinfirm's own with "
                    + "@BotFather");
        }
        return Objects.requireNonNull(transactions.execute(status -> {
            companyAccess.require(companyId, CompanyPermission.MANAGE_NOTIFICATIONS);
            Instant now = time.now();
            NotificationSettingsStore.Bot before = store.lock(companyId, now).bot();
            boolean same = before != null && before.id() == bot.id();
            UUID secretId = secrets.createInternal(companyId, SECRET, "The token of the company's Telegram bot @"
                    + bot.username() + " for the agents' notifications", token);
            NotificationSettingsStore.Bot after = new NotificationSettingsStore.Bot(secretId, bot.id(), bot.username());
            store.saveBot(companyId, after, same, now, CurrentActor.requireUser().id());
            forget(companyId, before, same);
            audit(companyId, List.of(same ? "telegramToken" : "telegramBot"));
            return view(companyId);
        }));
    }

    @Transactional
    public void disconnectBot(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.MANAGE_NOTIFICATIONS);
        Instant now = time.now();
        NotificationSettingsStore.Row before = store.lock(companyId, now);
        if (before.bot() == null) {
            return;
        }
        store.saveBot(companyId, null, false, now, CurrentActor.requireUser().id());
        forget(companyId, before.bot(), false);
        audit(companyId, List.of("telegramBot"));
    }

    /** The token of the bot before goes; with another bot, or none, so do the members' links to it. */
    private void forget(UUID companyId, NotificationSettingsStore.@Nullable Bot before, boolean same) {
        if (!same) {
            channels.deleteAllTelegram(companyId);
            channels.deleteLinks(companyId);
        }
        if (before != null) {
            secrets.deleteInternal(companyId, before.secretId());
        }
    }

    private void audit(UUID companyId, List<String> changed) {
        NotificationSettingsStore.Row saved = store.find(companyId);
        NotificationSettingsStore.Bot bot = saved.bot();
        auditLog.record(AuditRecord.company(companyId, AuditAction.NOTIFICATION_SETTINGS_CHANGED, CurrentActor.actor())
            .target(TARGET, companyId)
            .detail("changed", changed)
            .detail("emailEnabled", saved.emailEnabled())
            .detail("pushEnabled", saved.pushEnabled())
            .detail("slackEnabled", saved.slackEnabled())
            .detail("teamsEnabled", saved.teamsEnabled())
            .detail("telegramBot", bot != null ? bot.username() : null)
            .build());
    }

    private NotificationSettings view(UUID companyId) {
        NotificationSettingsStore.Row row = store.find(companyId);
        NotificationSettingsStore.Bot bot = row.bot();
        return new NotificationSettings(
                new EmailNotificationSettings(mail.configured(), row.emailEnabled(),
                        audience.emailOffered(row) ? channels.membersByEmail(companyId) : 0)
                    .from(mail.fromAddress())
                    .lastFailure(failure(companyId, ChannelKind.EMAIL)),
                new PushNotificationSettings(row.pushEnabled(), row.pushEnabled() ? devices.members(companyId) : 0)
                    .lastFailure(failure(companyId, ChannelKind.PUSH)),
                chat(companyId, row, ChannelKind.SLACK), chat(companyId, row, ChannelKind.TEAMS),
                new TelegramNotificationSettings(bot != null, channels.membersByTelegram(companyId))
                    .botUsername(bot != null ? bot.username() : null)
                    .lastFailure(failure(companyId, ChannelKind.TELEGRAM)),
                store.agents(companyId));
    }

    private ChatNotificationSettings chat(UUID companyId, NotificationSettingsStore.Row row, ChannelKind kind) {
        MemberMessages.Platform platform = Objects.requireNonNull(kind.chat());
        List<String> names = chats.chats(companyId, platform);
        boolean enabled = row.enabled(platform);
        return new ChatNotificationSettings(names, enabled, enabled ? audience.membersByChat(companyId, kind) : 0)
            .lastFailure(failure(companyId, kind));
    }

    private @Nullable NotificationFailure failure(UUID companyId, ChannelKind channel) {
        return notifications.lastFailure(companyId, channel, time.now().minus(FAILURES))
            .map(failure -> new NotificationFailure(failure.at().atOffset(ZoneOffset.UTC), failure.reason()))
            .orElse(null);
    }
}
