package com.pathshift.app;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.DirectoryStream;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** File-name-only recipes; no file contents are inspected or modified. */
public final class PresetCore {
    private PresetCore() {}
    public enum Kind {
        MOVE_NEW, SORT_EXTENSION, SORT_REGEX_GROUP, PREFIX, SUFFIX, NUMBER, REPLACE_TEXT, LOWERCASE, CLEAN_SPACES
    }
    public static class Settings {
        public Kind kind = Kind.MOVE_NEW;
        public Path destinationParent;
        public String newFolder = "Collected";
        public boolean recursive = false;
        public boolean preserveSubfolders = true;
        public boolean createMissingCategories = true;
        public boolean ignoreCase = true;
        public boolean filterRegex = false;
        public boolean filterFullPath = false;
        public String filter = "";
        public String text = "";
        public String replacement = "";
        public int startNumber = 1;
        public int numberDigits = 3;
    }
    public static class Proposal {
        public final RenameCore.Entry entry;
        public final Path originalTarget;
        public Path target;
        public boolean selected = true;
        // Main editor: preserve an explicit skip reason in the approved copy.
        public String skipReason;
        public Proposal(RenameCore.Entry entry, Path target) {
            this.entry = entry;
            this.originalTarget = target;
            this.target = target;
        }
    }
    public static class Plan {
        public final List<Proposal> moves = new ArrayList<>();
        public final Map<String, String> itemErrors = new HashMap<>();
        public final Map<String, List<String>> conflicts = new LinkedHashMap<>();
        public final List<String> issues = new ArrayList<>();
        public int totalErrors = 0;
        public boolean okay() { return totalErrors == 0 && !moves.isEmpty(); }
        void fail(String path, String issue) {
            totalErrors++;
            if (issues.size() < 12) issues.add(path + ": " + issue);
            if (!itemErrors.containsKey(path)) itemErrors.put(path, issue);
        }
    }

    public static List<Proposal> preview(Path root, List<RenameCore.Entry> entries, Settings s) throws IOException {
        if (root == null || !Files.isDirectory(root)) throw new IOException("Choose an accessible working folder.");
        final Path base = root.toAbsolutePath().normalize();
        Path destination = null;
        if (s.kind == Kind.MOVE_NEW || s.kind == Kind.SORT_EXTENSION) {
            if (s.destinationParent == null || !Files.isDirectory(s.destinationParent))
                throw new IOException("Choose the folder where new folders should be created.");
            if (s.newFolder.isEmpty() || s.newFolder.indexOf('/') >= 0 || s.newFolder.indexOf('\\') >= 0 ||
                RenameCore.validateRelative(s.newFolder) != null)
                throw new IOException("Enter a valid single new-folder name without / or \\.");
            destination = s.destinationParent.toAbsolutePath().normalize().resolve(s.newFolder);
            if (!sameVolume(root,s.destinationParent))
                throw new IOException("The destination is on another storage volume. PathShift moves filenames without copying file contents, so choose a folder on the same storage volume.");
            if (Files.exists(destination, LinkOption.NOFOLLOW_LINKS))
                throw new IOException("A folder named '" + s.newFolder + "' already exists here. Choose a new name.");
        } else if (s.kind == Kind.SORT_REGEX_GROUP) {
            if (s.destinationParent == null || !Files.isDirectory(s.destinationParent))
                throw new IOException("Choose the destination parent folder (for example, Folder B).");
            destination = s.destinationParent.toAbsolutePath().normalize();
            // A destination nested under the source (for example Temp/FB) is safe:
            // matching files already there are excluded below, so no loop occurs.
            if (destination.equals(base))
                throw new IOException("Choose a separate destination folder inside or outside the source. "
                    + "The source and destination parent cannot be identical.");
            if (!sameVolume(base, destination))
                throw new IOException("Source and destination must be on the same storage volume. Choose another destination.");
            if (s.filter.trim().isEmpty())
                throw new IOException("Enter a regex that captures the category with (...), for example __(mag|sun)__.");
        }
        if (s.kind == Kind.REPLACE_TEXT && s.text.isEmpty())
            throw new IOException("Enter the text to replace.");
        if (s.kind == Kind.NUMBER && (s.startNumber < 0 || s.numberDigits < 1 || s.numberDigits > 8))
            throw new IOException("Numbering requires a nonnegative start and 1 to 8 digits.");
        Pattern filter = null;
        if (!s.filter.isEmpty()) {
            try {
                filter = Pattern.compile(s.kind == Kind.SORT_REGEX_GROUP || s.filterRegex ? s.filter : Pattern.quote(s.filter),
                    s.ignoreCase ? Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE : 0);
            } catch (java.util.regex.PatternSyntaxException badRegex) {
                throw new IOException("Invalid category regex: " + badRegex.getDescription()
                    + " (position " + badRegex.getIndex() + ").", badRegex);
            }
        }
        if (s.kind == Kind.SORT_REGEX_GROUP && (filter == null || filter.matcher("").groupCount() < 1))
            throw new IOException("The category regex needs a capture group (...). The first group, $1, names the destination folder.");
        // Recognize existing category folders without opening file contents. Use their real
        // spelling (Mag vs mag) and avoid separate folders for differently cased captures.
        Map<String, Path> categoryFolders = new HashMap<>();
        if (s.kind == Kind.SORT_REGEX_GROUP) {
            try (DirectoryStream<Path> existing = Files.newDirectoryStream(destination)) {
                for (Path child : existing) {
                    if (!Files.isDirectory(child, LinkOption.NOFOLLOW_LINKS)) continue;
                    String label = child.getFileName().toString();
                    String key = s.ignoreCase ? label.toLowerCase(Locale.ROOT) : label;
                    Path previous = categoryFolders.putIfAbsent(key, child);
                    if (previous != null && !previous.equals(child))
                        throw new IOException("Two existing destination folders differ only by case: "
                            + previous + " and " + child + ". Choose a different destination parent.");
                }
            }
        }
        List<Proposal> results = new ArrayList<>();
        int ordinal = s.startNumber;
        for (RenameCore.Entry entry : entries) {
            if (entry.directory) continue; // presets never move complete directory trees
            if (!s.recursive && entry.path.indexOf('/') >= 0) continue;
            // Exclude the chosen destination subtree before regex matching.
            // Path.startsWith compares segments; FB2 is not considered inside FB.
            if (s.kind == Kind.SORT_REGEX_GROUP
                    && base.resolve(entry.path).normalize().startsWith(destination)) continue;
            String filename = RenameCore.name(entry.path);
            String matchInput = s.filterFullPath ? entry.path : filename;
            Matcher categoryMatch = filter == null ? null : filter.matcher(matchInput);
            if (categoryMatch != null && !categoryMatch.find()) continue;
            Path source = base.resolve(entry.path);
            Path target;
            switch (s.kind) {
                case MOVE_NEW:
                    target = destination.resolve(s.recursive && s.preserveSubfolders ? entry.path : filename);
                    break;
                case SORT_REGEX_GROUP:
                    String category = categoryMatch.group(1);
                    if (category == null || category.isEmpty())
                        throw new IOException("No category was captured for " + entry.path
                            + ". Adjust the (...) capture group in the regex.");
                    String problem = RenameCore.validateRelative(category);
                    if (category.indexOf('/') >= 0 || category.indexOf('\\') >= 0 || problem != null)
                        throw new IOException("The $1 category captured from " + entry.path
                            + " is not a valid single folder name: \"" + category + "\". "
                            + (problem == null ? "Categories cannot contain / or \\." : problem));
                    String categoryKey = s.ignoreCase ? category.toLowerCase(Locale.ROOT) : category;
                    Path categoryFolder = categoryFolders.get(categoryKey);
                    if (categoryFolder == null) {
                        categoryFolder = destination.resolve(category);
                        if (!s.createMissingCategories)
                            throw new IOException("No existing category folder named \"" + category
                                + "\" under " + destination
                                + ". Turn on Create missing category folders, or change the regex.");
                        categoryFolders.put(categoryKey, categoryFolder);
                    }
                    // Nested category folders are permitted: their whole parent
                    // destination subtree was excluded from processing above.
                    if (categoryFolder.equals(base))
                        throw new IOException("A category cannot be the source folder itself.");
                    if (Files.exists(categoryFolder, LinkOption.NOFOLLOW_LINKS)
                            && !Files.isDirectory(categoryFolder, LinkOption.NOFOLLOW_LINKS))
                        throw new IOException("The category destination is a file, not a folder: " + categoryFolder);
                    target = categoryFolder.resolve(s.recursive && s.preserveSubfolders ? entry.path : filename);
                    break;
                case SORT_EXTENSION:
                    String ext = extension(filename);
                    String subfolder = ext.isEmpty() ? "No extension" : ext.toUpperCase(Locale.ROOT);
                    target = destination.resolve(subfolder)
                        .resolve(s.recursive && s.preserveSubfolders ? entry.path : filename);
                    break;
                case PREFIX:
                    target = source.resolveSibling(s.text + filename);
                    break;
                case SUFFIX:
                    target = source.resolveSibling(stem(filename) + s.text + dotExtension(filename));
                    break;
                case NUMBER:
                    target = source.resolveSibling(String.format(Locale.ROOT,
                        "%0" + s.numberDigits + "d", ordinal++) + "_" + filename);
                    break;
                case REPLACE_TEXT:
                    Pattern find = Pattern.compile(Pattern.quote(s.text),
                        s.ignoreCase ? Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE : 0);
                    target = source.resolveSibling(find.matcher(filename)
                        .replaceAll(Matcher.quoteReplacement(s.replacement)));
                    break;
                case LOWERCASE:
                    target = source.resolveSibling(filename.toLowerCase(Locale.ROOT));
                    break;
                case CLEAN_SPACES:
                    target = source.resolveSibling(filename.trim().replaceAll("\\s+", "_"));
                    break;
                default: throw new IOException("Unsupported preset.");
            }
            target = target.toAbsolutePath().normalize();
            if (!source.equals(target)) results.add(new Proposal(entry, target));
        }
        return results;
    }

    /** Android's NIO getFileStore can fail with IOException("getFileStore") even
     * for accessible shared-storage folders. Recognize known mount roots first,
     * without calling unsupported NIO methods or inspecting file contents.
     * For other platforms, use the provider's FileStore when available.
     * Reject unknown identities rather than silently copying across volumes.
     */
    public static boolean sameVolume(Path a, Path b) throws IOException {
        String first = androidVolumeKey(a.toAbsolutePath().normalize().toString());
        String second = androidVolumeKey(b.toAbsolutePath().normalize().toString());
        if (first != null && second != null) return first.equals(second);
        // /sdcard is often an alias for /storage/emulated/0.
        first = androidVolumeKey(a.toFile().getCanonicalPath());
        second = androidVolumeKey(b.toFile().getCanonicalPath());
        if (first != null && second != null) return first.equals(second);
        try {
            return Files.getFileStore(a).equals(Files.getFileStore(b));
        } catch (UnsupportedOperationException unavailable) {
            throw new IOException("Cannot identify the storage volumes for these folders. Choose a destination on the same Android shared storage.", unavailable);
        } catch (IOException unavailable) {
            throw new IOException("Cannot verify destination storage: " + unavailable.getMessage()
                + ". Choose a folder on the same Android shared storage.", unavailable);
        }
    }

    static String androidVolumeKey(String fullPath) {
        String path = fullPath.replace('\\','/');
        String[] parts = path.split("/");
        // Android mounts: /storage/emulated/0, /storage/<SD-ID>,
        // /mnt/user/<user>/primary, /mnt/media_rw/<SD-ID>.
        if (parts.length >= 4 && parts[1].equals("storage") && parts[2].equals("emulated"))
            return "/storage/emulated/"+parts[3];
        if (parts.length >= 3 && parts[1].equals("storage"))
            return "/storage/"+parts[2];
        if (parts.length >= 5 && parts[1].equals("mnt") && parts[2].equals("user"))
            return "/mnt/user/"+parts[3]+"/"+parts[4];
        if (parts.length >= 4 && parts[1].equals("mnt") && parts[2].equals("media_rw"))
            return "/mnt/media_rw/"+parts[3];
        return null;
    }

    public static String stem(String name) {
        int dot = name.lastIndexOf('.');
        return dot <= 0 ? name : name.substring(0, dot);
    }
    public static String dotExtension(String name) {
        int dot = name.lastIndexOf('.');
        return dot <= 0 ? "" : name.substring(dot);
    }
    public static String extension(String name) {
        String ext = dotExtension(name);
        return ext.isEmpty() ? "" : ext.substring(1);
    }

    /** Validate all chosen destinations and existing files, including files outside working root. */
    public static Plan plan(Path root, List<RenameCore.Entry> scan, List<Proposal> proposals) {
        Path base = root.toAbsolutePath().normalize();
        Plan plan = new Plan();
        Set<String> selectedSources = new HashSet<>();
        Map<String, List<Proposal>> destinations = new LinkedHashMap<>();
        Map<String, String> existingScan = new HashMap<>();
        for (RenameCore.Entry e : scan) existingScan.put(lower(base.resolve(e.path)), e.path);
        for (Proposal p : proposals) if (p.selected) {
            plan.moves.add(p);
            selectedSources.add(lower(base.resolve(p.entry.path)));
            String key = lower(p.target);
            if (!destinations.containsKey(key)) destinations.put(key, new ArrayList<>());
            destinations.get(key).add(p);
        }
        for (Proposal p : plan.moves) {
            String source = p.entry.path;
            Path target = p.target;
            String name = target.getFileName() == null ? "" : target.getFileName().toString();
            String error = RenameCore.validateRelative(name);
            if (error != null) plan.fail(source, error);
            if (!target.isAbsolute()) plan.fail(source, "Target must have an absolute path.");
            if (base.resolve(source).equals(target))
                plan.fail(source, "New filename is unchanged.");
            if (Files.exists(target, LinkOption.NOFOLLOW_LINKS) && !selectedSources.contains(lower(target)))
                plan.fail(source, "Destination already exists and will not be overwritten: " + target);
            Path cursor = target.getParent();
            while (cursor != null) {
                if (Files.isSymbolicLink(cursor)) {
                    plan.fail(source, "Destination cannot pass through a linked folder: " + cursor);
                    break;
                }
                if (Files.exists(cursor, LinkOption.NOFOLLOW_LINKS) && !Files.isDirectory(cursor)) {
                    plan.fail(source, "A file blocks the new folder: " + cursor);
                    break;
                }
                cursor = cursor.getParent();
            }
        }
        for (Map.Entry<String, List<Proposal>> group : destinations.entrySet()) {
            if (group.getValue().size() <= 1) continue;
            ArrayList<String> sources = new ArrayList<>();
            for (Proposal p : group.getValue()) {
                sources.add(p.entry.path);
                plan.fail(p.entry.path, "Other selected files would also use this destination.");
            }
            plan.conflicts.put(group.getKey(), sources);
        }
        return plan;
    }

    public static int numberConflicts(Path root, List<RenameCore.Entry> scan, List<Proposal> proposals) {
        Plan current = plan(root, scan, proposals);
        Set<String> occupied = new HashSet<>();
        Set<String> selectedSources = new HashSet<>();
        for (Proposal p : proposals) if (p.selected) selectedSources.add(p.entry.path);
        for (RenameCore.Entry e : scan) {
            Path path = root.resolve(e.path).toAbsolutePath().normalize();
            if (!selectedSources.contains(e.path)) occupied.add(lower(path));
        }
        for (Proposal p : proposals) if (p.selected) {
            if (!current.conflicts.containsKey(lower(p.target)) && !Files.exists(p.target))
                occupied.add(lower(p.target));
        }
        int altered = 0;
        for (Proposal p : proposals) {
            if (!p.selected) continue;
            String key = lower(p.target);
            if (!current.conflicts.containsKey(key) && !Files.exists(p.target)) continue;
            if (occupied.add(key)) continue;
            Path parent = p.target.getParent();
            int count = 2;
            Path proposal;
            do {
                proposal = parent.resolve(RenameCore.name(RenameCore.withNumericSuffix(p.target.getFileName().toString(),count++)));
            } while ((occupied.contains(lower(proposal)) || Files.exists(proposal)) && count < 999999);
            if (count >= 999999) continue;
            p.target = proposal;
            occupied.add(lower(proposal));
            altered++;
        }
        return altered;
    }
    private static String lower(Path path) { return path.toAbsolutePath().normalize().toString().toLowerCase(Locale.ROOT); }
}
