package com.flowtivo.tinfirm.system.internal.bitbucket;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * A repository on Bitbucket (ADR-0141): {@code workspace/repo} on Bitbucket Cloud, {@code PROJECT/repo} on Bitbucket
 * Data Center, where a person's own repositories are in the project {@code ~name}.
 *
 * @param owner the workspace's id, or the project's key
 * @param slug  the repository's slug
 */
public record BitbucketRepository(String owner, String slug) {

    private static final Pattern OWNER = Pattern.compile("^~?[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$");

    private static final Pattern SLUG = Pattern.compile("^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,127}$");

    /** The path of a Data Center repository's clone URL, after the instance's own path. */
    private static final String SCM = "scm/";

    /** {@code owner/repo}, or empty. */
    public static Optional<BitbucketRepository> parse(String value) {
        String[] parts = value.strip().split("/", -1);
        if (parts.length != 2 || !OWNER.matcher(parts[0]).matches() || !SLUG.matcher(parts[1]).matches()
                || parts[1].equals(".") || parts[1].equals("..")) {
            return Optional.empty();
        }
        return Optional.of(new BitbucketRepository(parts[0], parts[1]));
    }

    /**
     * The repository of an HTTPS clone URL: {@code https://bitbucket.org/workspace/repo(.git)} on Cloud,
     * {@code https://host(/path)/scm/project/repo(.git)} on Data Center.
     */
    public static Optional<BitbucketRepository> fromUrl(String url) {
        try {
            String path = new URI(url.strip()).getPath();
            return path == null ? Optional.empty() : parse(path(path));
        }
        catch (URISyntaxException ex) {
            return Optional.empty();
        }
    }

    /** What the path of a clone URL names: {@code owner/repo}, without slashes around it, {@code scm/} or {@code .git}. */
    public static String path(String urlPath) {
        String path = urlPath.replaceAll("^/+|/+$", "").replaceAll("\\.git$", "");
        int scm = path.startsWith(SCM) ? 0 : path.lastIndexOf("/" + SCM) + 1;
        return scm > 0 || path.startsWith(SCM) ? path.substring(scm + SCM.length()) : path;
    }

    /** The key of its pull request of that number. */
    String key(long number) {
        return this + "#" + number;
    }

    @Override
    public String toString() {
        return owner + "/" + slug;
    }
}
