package com.flowtivo.tinfirm.notification.internal;

import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.chat.MemberMessages;
import com.flowtivo.tinfirm.principal.PrincipalInfo;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.MyChatNotifications;
import com.flowtivo.tinfirm.shared.api.model.MyEmailNotifications;
import com.flowtivo.tinfirm.shared.api.model.MyNotifications;
import com.flowtivo.tinfirm.shared.api.model.MyPushNotifications;
import com.flowtivo.tinfirm.shared.api.model.MyTelegramNotifications;
import com.flowtivo.tinfirm.shared.api.model.NotificationTestResult;
import com.flowtivo.tinfirm.shared.api.model.PushDevice;
import com.flowtivo.tinfirm.shared.api.model.PushDeviceRequest;
import com.flowtivo.tinfirm.shared.api.model.TelegramLink;
import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.id.Ids;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.security.RandomTokens;
import com.flowtivo.tinfirm.shared.security.Sha256;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;
import com.flowtivo.tinfirm.system.PushCalls;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;

import io.github.bucket4j.Bucket;
import io.github.bucket4j.ConsumptionProbe;

/**
 * A member's own channels (ADR-0133): email, Slack and Teams switched off or on, the browsers that take push
 * notifications, their Telegram account connected and disconnected, and a test of each. The chat user that Slack and
 * Teams write to is the one they linked under Accounts (§15.16). Every member's, for themselves alone; an instance
 * admin who is not a member has none.
 */
@Service
class MyNotificationsService {

    /** How long a link to the bot works. */
    static final Duration LINK = Duration.ofMinutes(15);

    private static final int TESTS_PER_MINUTE = 5;

    private final NotificationSettingsStore settings;

    private final ChannelStore channels;

    private final DeviceStore devices;

    private final PushCalls push;

    private final Audience audience;

    private final MemberMessages chats;

    private final Deliveries deliveries;

    private final Map<ChannelKind, Channel> senders;

    private final Principals principals;

    private final CompanyAccessGuard companyAccess;

    private final AuditLog auditLog;

    private final TransactionTemplate transactions;

    private final TinfirmProperties properties;

    private final TimeSource time;

    /** The tests each member sent, in memory and per replica. */
    private final Cache<UUID, Bucket> tests = Caffeine.newBuilder()
        .maximumSize(10_000)
        .expireAfterAccess(Duration.ofMinutes(1))
        .build();

    MyNotificationsService(NotificationSettingsStore settings, ChannelStore channels, DeviceStore devices,
            PushCalls push, Audience audience, MemberMessages chats, Deliveries deliveries, List<Channel> senders,
            Principals principals, CompanyAccessGuard companyAccess, AuditLog auditLog,
            PlatformTransactionManager transactionManager, TinfirmProperties properties, TimeSource time) {
        this.settings = settings;
        this.channels = channels;
        this.devices = devices;
        this.push = push;
        this.audience = audience;
        this.chats = chats;
        this.deliveries = deliveries;
        this.senders = senders.stream().collect(Collectors.toMap(Channel::kind, Function.identity()));
        this.principals = principals;
        this.companyAccess = companyAccess;
        this.auditLog = auditLog;
        this.transactions = new TransactionTemplate(transactionManager);
        this.properties = properties;
        this.time = time;
    }

    @Transactional(readOnly = true)
    public MyNotifications get(UUID companyId) {
        return view(companyId, me(companyId));
    }

    /** Email, Slack or Teams, off or on for the caller. */
    @Transactional
    public MyNotifications set(UUID companyId, ChannelKind kind, boolean enabled) {
        UUID me = me(companyId);
        channels.set(companyId, me, kind, enabled, time.now());
        return view(companyId, me);
    }

    /** A new link to the company's bot, with a code only this answer holds. */
    @Transactional
    public TelegramLink startTelegram(UUID companyId) {
        UUID me = me(companyId);
        NotificationSettingsStore.Bot bot = settings.find(companyId).bot();
        if (bot == null) {
            throw off("The company has not connected a Telegram bot");
        }
        String code = RandomTokens.next();
        Instant now = time.now();
        Instant ends = now.plus(LINK);
        channels.startLink(companyId, me, Sha256.hex(code), now, ends);
        return new TelegramLink(URI.create("https://t.me/" + bot.username() + "?start=" + code),
                ends.atOffset(ZoneOffset.UTC));
    }

    @Transactional
    public void disconnectTelegram(UUID companyId) {
        UUID me = me(companyId);
        channels.deleteLink(companyId, me);
        if (channels.delete(companyId, me, ChannelKind.TELEGRAM)) {
            auditLog.record(AuditRecord
                .company(companyId, AuditAction.NOTIFICATION_CHANNEL_DISCONNECTED, CurrentActor.actor())
                .target("principal", me)
                .detail("principalId", me.toString())
                .detail("channel", ChannelKind.TELEGRAM.name())
                .build());
        }
    }

    /** The browser the request comes from takes push notifications from now on. */
    @Transactional
    public MyNotifications addDevice(UUID companyId, PushDeviceRequest request) {
        UUID me = me(companyId);
        if (!settings.find(companyId).pushEnabled()) {
            throw off("Push notifications are off for the company");
        }
        if (!push.knows(request.getEndpoint())) {
            throw ApiException.badRequest(ProblemCode.PUSH_SERVICE_UNKNOWN,
                    "This browser's push service is not one Tinfirm sends to: use Chrome, Edge, Firefox or Safari");
        }
        if (!PushEncryption.isPublicKey(request.getP256dh())) {
            throw ApiException.badRequest(ProblemCode.VALIDATION_FAILED,
                    "p256dh is not the key of a push subscription");
        }
        devices.save(companyId, new DeviceStore.Row(Ids.newId(), me, request.getEndpoint(), request.getP256dh(),
                request.getAuth(), EmailChannel.oneLine(request.getLabel()), time.now()));
        return view(companyId, me);
    }

    @Transactional
    public void deleteDevice(UUID companyId, UUID deviceId) {
        devices.delete(companyId, me(companyId), deviceId);
    }

    /** A test, sent at once, outside any transaction. */
    NotificationTestResult test(UUID companyId, ChannelKind kind) {
        UUID me = Objects.requireNonNull(transactions.execute(status -> me(companyId)));
        ConsumptionProbe probe = tests.get(me, id -> Bucket.builder()
            .addLimit(limit -> limit.capacity(TESTS_PER_MINUTE).refillGreedy(TESTS_PER_MINUTE, Duration.ofMinutes(1)))
            .build()).tryConsumeAndReturnRemaining(1);
        if (!probe.isConsumed()) {
            throw ApiException.rateLimited(Duration.ofNanos(probe.getNanosToWaitForRefill()));
        }
        record Ready(List<Channel.Target> targets, Outgoing outgoing) {
        }
        Ready ready = Objects.requireNonNull(transactions.execute(status -> {
            me(companyId);
            List<Channel.Target> targets = audience.targets(companyId, me, kind, "notification_test");
            if (targets.isEmpty()) {
                throw off("Notifications by " + kind.label() + " are off for the company or for you"
                        + (kind.chat() != null ? ", or you linked no " + kind.label() + " user" : ""));
            }
            return new Ready(targets, new Outgoing(Ids.newId(), "Tinfirm", deliveries.companyName(companyId), null, null,
                    "this is a test", "Agents can notify you here. Nothing else to do.", null,
                    properties.notificationsUrl(companyId), properties.notificationsUrl(companyId),
                    time.now().plus(LINK)));
        }));
        Channel channel = Objects.requireNonNull(senders.get(kind));
        List<Channel.Sent> all = ready.targets().stream().map(to -> channel.send(to, ready.outgoing())).toList();
        for (int i = 0; i < all.size(); i++) {
            Channel.Target target = ready.targets().get(i);
            String problem = Deliveries.problem(all.get(i));
            if (all.get(i).result() == Channel.Result.GONE) {
                transactions.executeWithoutResult(status -> {
                    me(companyId);
                    audience.gone(companyId, me, kind, target, problem, time.now());
                });
            }
        }
        Channel.Sent sent = Channel.Sent.of(all);
        return new NotificationTestResult(sent.ok()).problem(sent.problem());
    }

    /** The caller's own principal in the company; a member's only. */
    private UUID me(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.VIEW_COMPANY);
        return principals.ofMember(companyId, CurrentActor.requireUser().id())
            .map(PrincipalInfo::id)
            .orElseThrow(() -> ApiException.notFound("You are not a member of this company"));
    }

    private static ApiException off(String detail) {
        return ApiException.conflict(ProblemCode.NOTIFICATION_CHANNEL_OFF, detail);
    }

    private MyNotifications view(UUID companyId, UUID me) {
        NotificationSettingsStore.Row company = settings.find(companyId);
        ChannelStore.@Nullable Row telegram = channels.find(companyId, me, ChannelKind.TELEGRAM).orElse(null);
        Instant linkEnds = channels.linkEnds(companyId, me, time.now()).orElse(null);
        NotificationSettingsStore.Bot bot = company.bot();
        NotificationSettingsStore.PushKey key = company.pushKey();
        return new MyNotifications(
                new MyEmailNotifications(audience.emailOffered(company), enabled(companyId, me, ChannelKind.EMAIL),
                        CurrentActor.requireUser().email()),
                new MyPushNotifications(company.pushEnabled(), devices.of(companyId, me)
                    .stream()
                    .map(device -> new PushDevice(device.id(), device.label(), Sha256.hex(device.endpoint()),
                            device.createdAt().atOffset(ZoneOffset.UTC)))
                    .toList()).publicKey(company.pushEnabled() && key != null ? key.publicKey() : null),
                chat(companyId, me, company, ChannelKind.SLACK), chat(companyId, me, company, ChannelKind.TEAMS),
                new MyTelegramNotifications(bot != null, telegram != null)
                    .botUsername(bot != null ? bot.username() : null)
                    .account(telegram != null ? telegram.label() : null)
                    .connectedAt(telegram != null ? telegram.createdAt().atOffset(ZoneOffset.UTC) : null)
                    .problem(telegram != null ? telegram.brokenReason() : null)
                    .linkExpiresAt(linkEnds != null ? linkEnds.atOffset(ZoneOffset.UTC) : null)
                    .linkProblem(linkEnds != null ? company.readError() : null));
    }

    private boolean enabled(UUID companyId, UUID me, ChannelKind kind) {
        return channels.find(companyId, me, kind).map(ChannelStore.Row::enabled).orElse(true);
    }

    private MyChatNotifications chat(UUID companyId, UUID me, NotificationSettingsStore.Row company,
            ChannelKind kind) {
        MemberMessages.Platform platform = Objects.requireNonNull(kind.chat());
        boolean offered = audience.chatOffered(companyId, company, platform);
        MemberMessages.Recipient to = offered ? chats.recipients(companyId, platform, List.of(me)).get(me) : null;
        return new MyChatNotifications(offered, enabled(companyId, me, kind), to != null)
            .chat(to != null ? to.chat() : null)
            .account(to != null ? to.account() : null);
    }
}
