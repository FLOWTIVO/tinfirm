package com.flowtivo.tinfirm;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;

/**
 * The migrations are frozen once they are on {@code main} or deployed anywhere (CONVENTIONS §7). The lock,
 * {@code src/test/resources/db/migrations.sha256}, lists the SHA-256 of every file under the Flyway directory, one
 * line each as {@code sha256sum} writes it: a migration that is not listed, a listed one whose file changed, and a
 * listed one that is gone each fail, without a database. A new migration adds its line to the lock:
 * {@code (cd server/src/main/resources/db/migration && sha256sum V089__name.sql) >>
 * server/src/test/resources/db/migrations.sha256}. That a line of an earlier lock is never changed or removed is
 * checked against the base branch, the commit before a push and the previous release
 * ({@code .github/check-migration-lock.sh}).
 */
class MigrationLockTest {

    private static final Path MIGRATIONS = Path.of("src", "main", "resources", "db", "migration");

    private static final Path LOCK = Path.of("src", "test", "resources", "db", "migrations.sha256");

    /** A line of the lock: the file's SHA-256, two spaces, its path in the directory. */
    private static final Pattern LINE = Pattern.compile("([0-9a-f]{64}) {2}([^\\s/][^\\s]*)");

    private static final String ADD = "(cd server/src/main/resources/db/migration && sha256sum %s)"
            + " >> server/src/test/resources/db/migrations.sha256";

    @Test
    void everyMigrationIsListedWithItsChecksumAndNoneIsGone() throws IOException {
        Map<String, String> locked = locked();
        Map<String, String> files = files();
        assertThat(files).as("the migrations in %s", MIGRATIONS).isNotEmpty();
        List<String> problems = new ArrayList<>();
        files.forEach((name, sha256) -> {
            String listed = locked.get(name);
            if (listed == null) {
                problems.add(name + " is not in the lock: add its line, " + ADD.formatted(name));
            }
            else if (!listed.equals(sha256)) {
                problems.add(name + " changed (" + sha256 + ", the lock has " + listed + "): a migration is frozen"
                        + " once it is on main or deployed anywhere (CONVENTIONS §7); put it back, and change the"
                        + " schema in a new migration. Only a migration that never left its branch and ran on no"
                        + " shared database may change, with its line: " + ADD.formatted(name)
                        + ", after removing the old one");
            }
        });
        locked.keySet()
            .stream()
            .filter(name -> !files.containsKey(name))
            .forEach(name -> problems.add(name + " is in the lock, but gone: a migration is never removed or"
                    + " renamed (CONVENTIONS §7)"));
        assertThat(problems).as("%s against %s", MIGRATIONS, LOCK).isEmpty();
    }

    /** The lock's lines by path; every line well formed, every path once. */
    private static Map<String, String> locked() throws IOException {
        Map<String, String> locked = new TreeMap<>();
        List<String> lines = Files.readAllLines(LOCK, StandardCharsets.UTF_8);
        for (int i = 0; i < lines.size(); i++) {
            Matcher line = LINE.matcher(lines.get(i));
            assertThat(line.matches())
                .as("%s, line %d: <sha256>, two spaces and the path, as sha256sum writes it: %s", LOCK, i + 1,
                        lines.get(i))
                .isTrue();
            assertThat(locked.put(line.group(2), line.group(1))).as("%s lists %s twice", LOCK, line.group(2))
                .isNull();
        }
        return locked;
    }

    /** Every file under the migration directory, by its path in it, with its SHA-256. */
    private static Map<String, String> files() throws IOException {
        Map<String, String> files = new TreeMap<>();
        try (Stream<Path> walk = Files.walk(MIGRATIONS)) {
            for (Path file : walk.filter(Files::isRegularFile).toList()) {
                files.put(MIGRATIONS.relativize(file).toString().replace('\\', '/'), sha256(file));
            }
        }
        return files;
    }

    private static String sha256(Path file) throws IOException {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        }
        catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
        try (InputStream in = new DigestInputStream(Files.newInputStream(file), digest)) {
            in.transferTo(OutputStream.nullOutputStream());
        }
        return HexFormat.of().formatHex(digest.digest());
    }
}
