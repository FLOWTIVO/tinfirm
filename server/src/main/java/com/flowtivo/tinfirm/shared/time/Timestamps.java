package com.flowtivo.tinfirm.shared.time;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;

import org.jspecify.annotations.Nullable;

/**
 * An {@link Instant} as the database and the API carry it: PostgreSQL's driver binds and reads a {@code timestamptz} as
 * an {@link OffsetDateTime}, and the API's DTOs hold one, always in UTC. Meant for a static import, so that every store
 * and every view converts the same way.
 */
public final class Timestamps {

    private Timestamps() {
    }

    /** The instant in UTC, for a statement's parameter or a DTO; null for null, never for an instant. */
    public static @Nullable OffsetDateTime ts(@Nullable Instant instant) {
        return instant != null ? instant.atOffset(ZoneOffset.UTC) : null;
    }

    /** The {@code timestamptz} of a column that is never null; a SQL null is a {@link NullPointerException}. */
    public static Instant instant(ResultSet rs, String column) throws SQLException {
        return rs.getObject(column, OffsetDateTime.class).toInstant();
    }

    /** The {@code timestamptz} of a column that may be null; null for a SQL null. */
    public static @Nullable Instant nullableInstant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime value = rs.getObject(column, OffsetDateTime.class);
        return value != null ? value.toInstant() : null;
    }
}
