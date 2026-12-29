package com.flowtivo.tinfirm.notification.internal;

import java.util.UUID;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

import com.flowtivo.tinfirm.shared.api.NotificationsApi;
import com.flowtivo.tinfirm.shared.api.model.MyNotificationChannelRequest;
import com.flowtivo.tinfirm.shared.api.model.MyNotifications;
import com.flowtivo.tinfirm.shared.api.model.NotificationSettings;
import com.flowtivo.tinfirm.shared.api.model.NotificationSettingsRequest;
import com.flowtivo.tinfirm.shared.api.model.NotificationTestRequest;
import com.flowtivo.tinfirm.shared.api.model.NotificationTestResult;
import com.flowtivo.tinfirm.shared.api.model.PushDeviceRequest;
import com.flowtivo.tinfirm.shared.api.model.TelegramBotRequest;
import com.flowtivo.tinfirm.shared.api.model.TelegramLink;

@RestController
class NotificationsController implements NotificationsApi {

    private final NotificationSettingsService settings;

    private final MyNotificationsService mine;

    NotificationsController(NotificationSettingsService settings, MyNotificationsService mine) {
        this.settings = settings;
        this.mine = mine;
    }

    @Override
    public ResponseEntity<NotificationSettings> getNotificationSettings(UUID companyId) {
        return ResponseEntity.ok(settings.get(companyId));
    }

    @Override
    public ResponseEntity<NotificationSettings> putNotificationSettings(UUID companyId,
            NotificationSettingsRequest request) {
        return ResponseEntity.ok(settings.put(companyId, request));
    }

    @Override
    public ResponseEntity<NotificationSettings> connectTelegramBot(UUID companyId, TelegramBotRequest request) {
        return ResponseEntity.ok(settings.connectBot(companyId, request.getToken()));
    }

    @Override
    public ResponseEntity<Void> disconnectTelegramBot(UUID companyId) {
        settings.disconnectBot(companyId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<MyNotifications> getMyNotifications(UUID companyId) {
        return ResponseEntity.ok(mine.get(companyId));
    }

    @Override
    public ResponseEntity<MyNotifications> putMyEmailNotifications(UUID companyId,
            MyNotificationChannelRequest request) {
        return ResponseEntity.ok(mine.set(companyId, ChannelKind.EMAIL, request.getEnabled()));
    }

    @Override
    public ResponseEntity<MyNotifications> putMySlackNotifications(UUID companyId,
            MyNotificationChannelRequest request) {
        return ResponseEntity.ok(mine.set(companyId, ChannelKind.SLACK, request.getEnabled()));
    }

    @Override
    public ResponseEntity<MyNotifications> putMyTeamsNotifications(UUID companyId,
            MyNotificationChannelRequest request) {
        return ResponseEntity.ok(mine.set(companyId, ChannelKind.TEAMS, request.getEnabled()));
    }

    @Override
    public ResponseEntity<TelegramLink> startMyTelegramLink(UUID companyId) {
        return ResponseEntity.ok(mine.startTelegram(companyId));
    }

    @Override
    public ResponseEntity<Void> disconnectMyTelegram(UUID companyId) {
        mine.disconnectTelegram(companyId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<MyNotifications> putMyPushDevice(UUID companyId, PushDeviceRequest request) {
        return ResponseEntity.ok(mine.addDevice(companyId, request));
    }

    @Override
    public ResponseEntity<Void> deleteMyPushDevice(UUID companyId, UUID deviceId) {
        mine.deleteDevice(companyId, deviceId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<NotificationTestResult> testMyNotifications(UUID companyId,
            NotificationTestRequest request) {
        return ResponseEntity.ok(mine.test(companyId, ChannelKind.of(request.getChannel())));
    }
}
