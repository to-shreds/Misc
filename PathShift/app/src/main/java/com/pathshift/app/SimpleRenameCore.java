package com.pathshift.app;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;

/** One regex over each file's complete ABSOLUTE path, no modes or hidden path prefix. */
public final class SimpleRenameCore {
    private SimpleRenameCore() {}

    public static List<PresetCore.Proposal> preview(Path sourceRoot,
            List<RenameCore.Entry> scan, String regex, String replacement,
            boolean ignoreCase) throws IOException {
        if (sourceRoot == null || !Files.isDirectory(sourceRoot))
            throw new IOException("Choose an accessible folder to search.");
        if (regex == null || regex.isEmpty())
            throw new IOException("Enter a regular expression to find.");
        if (replacement == null) replacement = "";
        final Pattern pattern;
        try {
            pattern = Pattern.compile(regex,
                ignoreCase ? Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE : 0);
        } catch (PatternSyntaxException bad) {
            throw new IOException("Invalid regex at position " + bad.getIndex()
                + ": " + bad.getDescription(), bad);
        }
        final Path root = sourceRoot.toAbsolutePath().normalize();
        List<PresetCore.Proposal> proposed = new ArrayList<>();
        Map<Path,Boolean> sameVolumeCache = new HashMap<>();
        for (RenameCore.Entry entry : scan) {
            // Moving the file also changes its folder/path; empty folders are left alone.
            if (entry.directory) continue;
            Path original = root.resolve(entry.path).normalize();
            if (Files.isSymbolicLink(original)) continue;
            String before = original.toString().replace('\\', '/');
            Matcher matcher = pattern.matcher(before);
            if (!matcher.find()) continue;
            final String after;
            try {
                // Standard Java regex replacement: $0 = full match; $1... = captures.
                // A partial regex replaces only matching text, preserving the rest of the path.
                after = matcher.replaceAll(replacement);
            } catch (IllegalArgumentException | IndexOutOfBoundsException bad) {
                throw new IOException("Invalid replacement for " + entry.path
                    + ". Use $1 for the first capture group: " + bad.getMessage(), bad);
            }
            if (after.equals(before)) continue;
            final Path dest;
            try { dest = Paths.get(after); }
            catch (InvalidPathException bad) {
                throw new IOException("Invalid destination for " + entry.path + ": " + bad.getMessage(), bad);
            }
            validateDestination(root, dest, sameVolumeCache);
            proposed.add(new PresetCore.Proposal(entry, dest.toAbsolutePath().normalize()));
        }
        return proposed;
    }

    /** Check all path components, permissions and volume identity, without opening file bytes. */
    public static void validateDestination(Path sourceRoot, Path destination) throws IOException {
        validateDestination(sourceRoot, destination, new HashMap<>());
    }

    private static void validateDestination(Path sourceRoot, Path dest,
            Map<Path,Boolean> sameVolumeCache) throws IOException {
        if (dest == null || !dest.isAbsolute() || dest.getFileName() == null)
            throw new IOException("Replacement must produce a complete absolute file path, beginning with /.");
        // Deliberately reject parent traversal rather than silently normalizing it away.
        for (Path component : dest) {
            String part = component.toString();
            if (".".equals(part) || "..".equals(part))
                throw new IOException("The resulting path cannot contain . or .. folder segments.");
        }
        String relative = dest.toString().replace('\\', '/');
        if (!relative.startsWith("/"))
            throw new IOException("Replacement must produce a complete absolute path beginning with /.");
        String issue = RenameCore.validateRelative(relative.substring(1));
        if (issue != null)
            throw new IOException("Unsafe resulting path: " + issue + " (" + relative + ")");
        Path existingParent = dest.toAbsolutePath().normalize().getParent();
        while (existingParent != null && !Files.exists(existingParent, LinkOption.NOFOLLOW_LINKS))
            existingParent = existingParent.getParent();
        if (existingParent == null || !Files.isDirectory(existingParent, LinkOption.NOFOLLOW_LINKS))
            throw new IOException("Destination parent is inaccessible: " + dest);
        Boolean sameVolume = sameVolumeCache.get(existingParent);
        if (sameVolume == null) {
            sameVolume = PresetCore.sameVolume(sourceRoot.toAbsolutePath().normalize(), existingParent);
            sameVolumeCache.put(existingParent, sameVolume);
        }
        if (!sameVolume)
            throw new IOException("Source and destination are on different storage volumes. "
                + "PathShift moves files without copying their contents.");
    }

    public static PresetCore.Plan plan(Path root, List<RenameCore.Entry> scan,
            List<PresetCore.Proposal> proposed) throws IOException {
        // Also validate manual destination edits, not just the original regex output.
        Map<Path,Boolean> cache = new HashMap<>();
        for (PresetCore.Proposal p : proposed) if (p.selected)
            validateDestination(root, p.target, cache);
        return PresetCore.plan(root, scan, proposed);
    }
}
