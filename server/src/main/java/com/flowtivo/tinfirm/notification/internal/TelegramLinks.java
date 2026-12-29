package com.flowtivo.tinfirm.notification.internal;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.company.CompanyDirectory;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.security.Sha256;
import com.flowtivo.tinfirm.shared.text.Texts;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.TelegramCalls;

import jakarta.annotation.PreDestroy;

/**
 * Connects members' Telegram accounts (ADR-0133). Telegram lets a bot write only to who started it, so a member opens
 * the bot with a code of their own ({@code https://t.me/<bot>?start=<code>}), and this reads the bot's messages for it:
 * only while a code waits, on one worker replica at a time (the lease on the company's row, V106), and only until none
 * does. A code works once, for 15 minutes; what else people write to the bot is not kept. The answer names whom the
 * chat now belongs to, so that a person who opened somebody else's link sees it.
 */
@Component
class TelegramLinks {

    private static final Logger log = LoggerFactory.getLogger(TelegramLinks.class);

    /** How long Telegram holds an answer back while nobody wrote: below the outbound client's timeout. */
    static final Duration WAIT = Duration.ofSeconds(8);

    /** How long one replica reads before another may. */
    private static final Duration LEASE = Duration.ofMinutes(1);

    /** The wait after a reading that failed. */
    private static final Duration PAUSE = Duration.ofSeconds(15);

    private static final Pattern START = Pattern.compile("^/start(?:@\\w+)?\\s+([A-Za-z0-9_-]{20,64})\\s*$");

    private final NotificationSettingsStore settings;

    private final ChannelStore channels;

    private final Audience audience;

    private final TelegramCalls telegram;

    private final Principals principals;

    private final CompanyDirectory companies;

    private final SystemTransactions transactions;

    private final AuditLog auditLog;

    private final TinfirmProperties properties;

    private final TimeSource time;

    private final ExecutorService readers = Executors
        .newThreadPerTaskExecutor(Thread.ofVirtual().name("telegram-links-", 0).factory());

    TelegramLinks(NotificationSettingsStore settings, ChannelStore channels, Audience audience, TelegramCalls telegram,
            Principals principals, CompanyDirectory companies, SystemTransactions transactions, AuditLog auditLog,
            TinfirmProperties properties, TimeSource time) {
        this.settings = settings;
        this.channels = channels;
        this.audience = audience;
        this.telegram = telegram;
        this.principals = principals;
        this.companies = companies;
        this.transactions = transactions;
        this.auditLog = auditLog;
        this.properties = properties;
        this.time = time;
    }

    @Scheduled(fixedDelayString = "${tinfirm.notification.link-tick:PT2S}",
            initialDelayString = "${tinfirm.notification.link-tick:PT2S}")
    void tick() {
        if (!properties.hasRole(TinfirmProperties.WORKER_ROLE)) {
            return;
        }
        try {
            for (UUID companyId : transactions.unscoped(() -> settings.waiting(time.now()))) {
                Reading reading = transactions.inCompany(companyId, () -> claim(companyId));
                if (reading != null) {
                    readers.execute(() -> read(companyId, reading));
                }
            }
        }
        catch (RuntimeException ex) {
            log.warn("Looking for members who connect Telegram failed", ex);
        }
    }

    @PreDestroy
    void stop() {
        readers.shutdownNow();
    }

    /** The bot this replica reads until {@code until}. */
    private record Reading(NotificationSettingsStore.Bot bot, String token, Instant until, long from) {

        @Override
        public String toString() {
            return "Reading[" + bot.username() + "]";
        }
    }

    private @Nullable Reading claim(UUID companyId) {
        Instant now = time.now();
        Instant until = now.plus(LEASE);
        if (!settings.claimReading(companyId, now, until)) {
            return null;
        }
        NotificationSettingsStore.Row row = settings.find(companyId);
        NotificationSettingsStore.Bot bot = row.bot();
        return bot == null ? null
                : new Reading(bot, audience.secret(companyId, bot.secretId(), "telegram_links"), until, row.nextUpdate());
    }

    /** Reads the bot's messages while a code waits, and at most as long as the lease. */
    private void read(UUID companyId, Reading reading) {
        UUID secretId = reading.bot().secretId();
        long next = reading.from();
        try {
            // The last answer comes before the lease ends.
            Instant last = reading.until().minus(WAIT.multipliedBy(3));
            while (time.now().isBefore(last)) {
                CallResult<TelegramCalls.Updates> read = telegram.updates(reading.token(), next, WAIT);
                CallResult.Failure failure = read.failure();
                if (failure != null) {
                    long from = next;
                    transactions.runInCompany(companyId, () -> settings.read(companyId, secretId, from,
                            Texts.cut(failure.message(), 500), time.now().plus(PAUSE)));
                    return;
                }
                TelegramCalls.Updates updates = Objects.requireNonNull(read.value());
                for (TelegramCalls.Message message : updates.messages()) {
                    answer(companyId, reading, message);
                }
                next = updates.next();
                long read1 = next;
                boolean waits = transactions.inCompany(companyId, () -> {
                    settings.read(companyId, secretId, read1, null, reading.until());
                    return channels.linkWaits(companyId, time.now());
                });
                if (!waits) {
                    break;
                }
                if (updates.messages().isEmpty()) {
                    // Telegram held the answer back already; a server that did not is not asked again at once.
                    Thread.sleep(500);
                }
            }
            long done = next;
            transactions.runInCompany(companyId, () -> settings.read(companyId, secretId, done, null, null));
        }
        catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
        catch (RuntimeException ex) {
            log.warn("Reading the Telegram bot's messages failed", ex);
        }
    }

    private void answer(UUID companyId, Reading reading, TelegramCalls.Message message) {
        Matcher start = START.matcher(message.text());
        if (!start.matches()) {
            return;
        }
        Connected connected = transactions.inCompany(companyId, () -> connect(companyId, message, start.group(1)));
        CallResult<Boolean> sent = telegram.send(reading.token(), message.chatId(), connected != null
                ? "Connected. The AI agents of " + connected.company() + " in Tinfirm can now notify "
                        + connected.person() + " here.\nNot you, or changed your mind? Disconnect this chat: "
                        + properties.notificationsUrl(companyId)
                : "This link has ended or was used already. Open a new one in Tinfirm: "
                        + properties.notificationsUrl(companyId));
        if (sent.failure() != null) {
            log.info("The Telegram bot could not answer a member who connected: {}", sent.failure().message());
        }
    }

    private record Connected(String company, String person) {
    }

    private @Nullable Connected connect(UUID companyId, TelegramCalls.Message message, String code) {
        Instant now = time.now();
        Optional<UUID> principalId = channels.takeLink(companyId, Sha256.hex(code), now)
            .filter(id -> !audience.active(companyId, Set.of(id)).isEmpty());
        if (principalId.isEmpty()) {
            return null;
        }
        channels.connectTelegram(companyId, principalId.get(), message.chatId(), account(message), now);
        auditLog.record(AuditRecord.company(companyId, AuditAction.NOTIFICATION_CHANNEL_CONNECTED, CurrentActor.actor())
            .target("principal", principalId.get())
            .detail("principalId", principalId.get().toString())
            .detail("channel", ChannelKind.TELEGRAM.name())
            .build());
        return new Connected(companies.find(companyId).map(CompanyDirectory.CompanySummary::name).orElse("your company"),
                principals.displayNames(companyId, Set.of(principalId.get())).getOrDefault(principalId.get(), "you"));
    }

    /** The account as Telegram names it, on one line. */
    private static @Nullable String account(TelegramCalls.Message message) {
        String name = message.username() != null ? "@" + message.username() : message.firstName();
        return name == null ? null : Texts.stripToNull(Texts.cutCharacters(EmailChannel.oneLine(name), 200));
    }
}
