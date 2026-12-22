package com.flowtivo.tinfirm.support;

import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** A form's body and a URL's query, as a browser writes and reads them. */
public final class UrlForms {

    /** The header of a request whose body is {@link #form}. */
    public static final Map<String, String> CONTENT_TYPE = Map.of("Content-Type",
            "application/x-www-form-urlencoded");

    private UrlForms() {
    }

    /** The parameters, URL-encoded; a list is the parameter once per value. */
    public static String form(Map<String, ?> parameters) {
        List<String> pairs = new ArrayList<>();
        parameters.forEach((name, value) -> {
            for (Object single : value instanceof List<?> list ? list : List.of(value)) {
                pairs.add(URLEncoder.encode(name, StandardCharsets.UTF_8) + "="
                        + URLEncoder.encode(String.valueOf(single), StandardCharsets.UTF_8));
            }
        });
        return String.join("&", pairs);
    }

    /** The parameters of the URL's query, decoded. */
    public static Map<String, String> query(String url) {
        String raw = URI.create(url).getRawQuery();
        return raw == null ? Map.of() : parameters(raw);
    }

    /** The parameters of a form's body or of a query string, decoded. */
    public static Map<String, String> parameters(String encoded) {
        Map<String, String> parameters = new LinkedHashMap<>();
        for (String pair : encoded.split("&")) {
            int equals = pair.indexOf('=');
            parameters.put(URLDecoder.decode(pair.substring(0, equals), StandardCharsets.UTF_8),
                    URLDecoder.decode(pair.substring(equals + 1), StandardCharsets.UTF_8));
        }
        return parameters;
    }
}
