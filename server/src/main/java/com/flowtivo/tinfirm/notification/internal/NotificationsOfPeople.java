package com.flowtivo.tinfirm.notification.internal;

import java.util.UUID;

import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.principal.PrincipalDependents;
import com.flowtivo.tinfirm.shared.retention.PersonContent;

/** A member's channels and what agents told them go with the member: when they leave the company, and with their erasure. */
@Component
class NotificationsOfPeople implements PrincipalDependents, PersonContent {

    private final NotificationStore notifications;

    private final ChannelStore channels;

    private final DeviceStore devices;

    NotificationsOfPeople(NotificationStore notifications, ChannelStore channels, DeviceStore devices) {
        this.notifications = notifications;
        this.channels = channels;
        this.devices = devices;
    }

    @Override
    public void principalDeleting(UUID companyId, UUID principalId) {
        // Nobody notifies a service identity.
    }

    @Override
    public void memberLeaving(UUID companyId, UUID principalId, UUID userId) {
        erase(companyId, principalId);
    }

    @Override
    public String kind() {
        return "notifications";
    }

    @Override
    public long erase(UUID companyId, UUID principalId) {
        channels.deleteLink(companyId, principalId);
        return (long) channels.deleteOf(companyId, principalId) + devices.deleteOf(companyId, principalId)
                + notifications.deleteTo(companyId, principalId);
    }

    @Override
    public long count(UUID companyId, UUID principalId) {
        return (long) channels.countOf(companyId, principalId) + devices.countOf(companyId, principalId)
                + notifications.countOf(companyId, principalId);
    }
}
