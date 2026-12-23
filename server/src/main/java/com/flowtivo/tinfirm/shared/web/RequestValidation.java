package com.flowtivo.tinfirm.shared.web;

import java.util.Comparator;
import java.util.Set;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;

import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validator;

/**
 * The bean validation of a request DTO for a caller that does not come through Spring MVC's {@code @Valid}: the
 * write APIs the {@code mcp} module calls (ADR-0045) check the same constraints of {@code api/openapi.yaml} as the
 * REST controller's binding, and refuse as it does, with {@code 400 VALIDATION_FAILED} naming the fields and the
 * messages, never the rejected values.
 */
public final class RequestValidation {

    private RequestValidation() {
    }

    /** The request, or {@code VALIDATION_FAILED} with every violated constraint as {@code field: message}. */
    public static <T> T requireValid(Validator validator, T request) {
        Set<ConstraintViolation<T>> violations = validator.validate(request);
        if (!violations.isEmpty()) {
            throw ApiException.validation(violations.stream()
                .map(violation -> violation.getPropertyPath() + ": " + violation.getMessage())
                .sorted(Comparator.naturalOrder())
                .collect(Collectors.joining("; ")));
        }
        return request;
    }

    /** A name a request sends, without the spaces around it: 1 to {@code max} characters. */
    public static String requireName(String requested, int max) {
        String name = requested.strip();
        if (name.isEmpty() || name.length() > max) {
            throw ApiException.validation("name must be 1 to " + max + " characters");
        }
        return name;
    }

    /** Why a person suspends or stops something, without the spaces around it: 1 to 500 characters. */
    public static String requireReason(@Nullable String requested) {
        String reason = requested == null ? "" : requested.strip();
        if (reason.isEmpty() || reason.length() > 500) {
            throw ApiException.validation("reason must be 1 to 500 characters");
        }
        return reason;
    }
}
