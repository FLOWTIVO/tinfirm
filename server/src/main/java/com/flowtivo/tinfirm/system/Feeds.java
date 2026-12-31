package com.flowtivo.tinfirm.system;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * Reads a feed for the trigger module's feed polls (ADR-0129): a {@code FEED} system names an RSS (2.0 or 1.0), Atom
 * (1.0) or JSON Feed (1.x) document by its URL, its base URL, and Tinfirm reads it itself: nobody posts to it. Every
 * read goes through the outbound client and its guard (https unless the operator allows http, no redirects, no private
 * address unless the operator allows them), outside any transaction (CONVENTIONS §10), with the token an admin stored
 * for a feed that is not public, and never a person's credential. Failures are values, never exceptions:
 * {@code INVALID} for a system that is gone or is no feed, a URL the guard refuses, a redirect, a document that is not
 * a feed;
 * {@code OTHER} for a system an admin paused, and for nothing else; {@code NOT_FOUND}, {@code FORBIDDEN},
 * {@code RATE_LIMITED} and {@code UNAVAILABLE} as the feed's host answered.
 */
public interface Feeds {

    /** How often a feed is read when its system names no {@code pollIntervalSeconds}. */
    Duration DEFAULT_INTERVAL = Duration.ofMinutes(5);

    /** The items of one read, at most: the first in the document's order. */
    int MAX_ITEMS = 200;

    /** The largest document read. */
    int MAX_BYTES = 8 * 1024 * 1024;

    /**
     * An item of a feed, its texts as plain text (HTML's tags taken out, its entities read), each cut to the webhook
     * mapping's limit.
     *
     * @param id         the item's own id: RSS's {@code guid}, Atom's {@code id}, JSON Feed's {@code id}; else its
     *                   link; else a SHA-256 of its title, text and dates. Never blank
     * @param link       its page, http(s) only, resolved against the feed's URL
     * @param published  when it was published, as the feed says
     * @param updated    when it was last changed, as the feed says
     * @param summary    its description or summary, else its content
     * @param categories its categories or tags, at most 20
     */
    record Item(String id, @Nullable String title, @Nullable String link, @Nullable Instant published,
            @Nullable Instant updated, @Nullable String author, @Nullable String summary, List<String> categories) {

        public Item {
            categories = List.copyOf(categories);
        }
    }

    /**
     * A feed as one read found it.
     *
     * @param format its format, for people: {@code RSS 2.0}, {@code RSS 1.0}, {@code Atom}, {@code JSON Feed}
     * @param title  its title, one line of at most 500 characters, as an item's
     * @param link   its page, http(s), at most 2000 characters
     * @param items  its items in the document's order, at most {@link #MAX_ITEMS}
     */
    record Feed(String format, @Nullable String title, @Nullable String link, List<Item> items) {

        public Feed {
            items = List.copyOf(items);
        }
    }

    /** What a read found, and at which URL: the system's when it was read, which an admin may have changed since. */
    sealed interface Read {

        /** The feed's URL this read asked. */
        String url();

        /**
         * The feed, with the validators its host answered for the next read.
         *
         * @param url          the feed's URL this read asked
         * @param etag         the answer's {@code ETag}, sent back as {@code If-None-Match}
         * @param lastModified the answer's {@code Last-Modified}, sent back as {@code If-Modified-Since}
         */
        record Changed(String url, Feed feed, @Nullable String etag, @Nullable String lastModified) implements Read {
        }

        /**
         * {@code 304}: nothing changed since the validators sent.
         *
         * @param url the feed's URL this read asked
         */
        record NotModified(String url) implements Read {
        }
    }

    /**
     * Reads the system's feed, conditional on the validators of the last read when given. Outside any transaction:
     * the system's row is read in a short transaction of its own.
     *
     * @throws IllegalStateException inside a database transaction
     */
    CallResult<Read> read(UUID companyId, UUID systemId, @Nullable String etag, @Nullable String lastModified);
}
