package com.flowtivo.tinfirm.governance.internal;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/** The last texts noted on this replica, for what is only cheaper or tidier when it is known: a restart forgets them. */
final class Recent {

    private static final int MOST = 10_000;

    private final Set<String> texts = Collections.synchronizedSet(Collections.newSetFromMap(new LinkedHashMap<>() {

        private static final long serialVersionUID = 1L;

        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Boolean> eldest) {
            return size() > MOST;
        }
    }));

    /** Whether it was not among them. */
    boolean add(String text) {
        return texts.add(text);
    }

    boolean contains(String text) {
        return texts.contains(text);
    }
}
