package com.flowtivo.tinfirm.notification.internal;

import java.time.Duration;
import java.util.List;

import org.jspecify.annotations.Nullable;

/** Sends notifications one way (ADR-0133). A send runs outside any transaction and answers a value, never throws. */
interface Channel {

    ChannelKind kind();

    /**
     * Sends the notification to the target.
     *
     * @param target who gets it on this channel
     */
    Sent send(Target target, Outgoing outgoing);

    /**
     * Where a notification goes on one channel, read before the send.
     *
     * @param address an email address, the private chat with the bot, or the endpoint of a browser's push service
     * @param token   the bot's token, or the company's push key pair; null for email
     * @param device  the browser; null but for push
     */
    record Target(String address, @Nullable String token, DeviceStore.@Nullable Row device) {

        Target(String address, @Nullable String token) {
            this(address, token, null);
        }

        @Override
        public String toString() {
            return "Target[***]";
        }
    }

    /**
     * What became of a send.
     *
     * @param problem    why it did not arrive, in words for a person; null when it did
     * @param retryAfter how long to wait at least before the next try, when the service said so
     */
    record Sent(Result result, @Nullable String problem, @Nullable Duration retryAfter) {

        static Sent arrived() {
            return new Sent(Result.ARRIVED, null, null);
        }

        static Sent later(String problem, @Nullable Duration retryAfter) {
            return new Sent(Result.LATER, problem, retryAfter);
        }

        static Sent refused(String problem) {
            return new Sent(Result.REFUSED, problem, null);
        }

        static Sent gone(String problem) {
            return new Sent(Result.GONE, problem, null);
        }

        boolean ok() {
            return result == Result.ARRIVED;
        }

        /**
         * What became of a notification sent to several targets of one channel, a member's browsers: it arrived once any
         * took it; else it is tried again while that may help any.
         */
        static Sent of(List<Sent> all) {
            for (Result result : new Result[] { Result.ARRIVED, Result.LATER, Result.REFUSED }) {
                for (Sent sent : all) {
                    if (sent.result() == result) {
                        return sent;
                    }
                }
            }
            return all.getFirst();
        }
    }

    /**
     * {@code ARRIVED}: the service took it. {@code LATER}: trying again may help. {@code REFUSED}: this one never will.
     * {@code GONE}: nothing will arrive at the target any more, until the person connects it again.
     */
    enum Result {
        ARRIVED, LATER, REFUSED, GONE
    }
}
