package com.flowtivo.tinfirm.mcp.internal;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import io.modelcontextprotocol.server.McpStatelessServerFeatures.SyncToolSpecification;
import io.modelcontextprotocol.spec.McpSchema;

/**
 * The input schemas of the tools that draft ({@link McpDraftTools}), closed: every object of theirs, nested ones too,
 * takes only the properties it names. The other tools' schemas stay as they are.
 */
final class ClosedSchemas {

    private ClosedSchemas() {
    }

    static SyncToolSpecification closed(SyncToolSpecification specification) {
        McpSchema.Tool tool = specification.tool();
        if (!tool.name().startsWith("draft_")) {
            return specification;
        }
        return new SyncToolSpecification(new McpSchema.Tool(tool.name(), tool.title(), tool.description(),
                closed(tool.inputSchema()), tool.outputSchema(), tool.annotations(), tool.meta(), tool.icons()),
                specification.callHandler());
    }

    /** The schema with {@code additionalProperties: false} on every object that names its properties. */
    static Map<String, Object> closed(Map<String, Object> schema) {
        Map<String, Object> closed = new LinkedHashMap<>();
        schema.forEach((key, value) -> closed.put(key, value(value)));
        if (closed.get("properties") instanceof Map) {
            closed.put("additionalProperties", false);
        }
        return closed;
    }

    @SuppressWarnings("unchecked")
    private static Object value(Object value) {
        if (value instanceof Map<?, ?> map) {
            return closed((Map<String, Object>) map);
        }
        return value instanceof List<?> list ? list.stream().map(ClosedSchemas::value).toList() : value;
    }
}
