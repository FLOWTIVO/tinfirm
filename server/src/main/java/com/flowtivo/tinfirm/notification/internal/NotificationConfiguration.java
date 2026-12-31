package com.flowtivo.tinfirm.notification.internal;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import com.flowtivo.tinfirm.chat.MemberMessages;

/** The operator's mail server ({@link MailProperties}), and the two channels of the company's chats. */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(MailProperties.class)
class NotificationConfiguration {

    @Bean
    Channel slackChannel(MemberMessages messages) {
        return new ChatChannel(ChannelKind.SLACK, messages);
    }

    @Bean
    Channel teamsChannel(MemberMessages messages) {
        return new ChatChannel(ChannelKind.TEAMS, messages);
    }
}
