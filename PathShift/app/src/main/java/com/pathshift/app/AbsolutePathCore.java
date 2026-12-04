package com.pathshift.app;

import java.io.IOException;
import java.nio.file.*;
import java.util.*;
import java.util.regex.*;

/** Full-path regex only. The literal directory prefix determines the recursive scan root. */
public final class AbsolutePathCore {
    private AbsolutePathCore() {}
    public static String absolute(String value) {
        if (value.regionMatches(true,0,"storage/",0,8)) return "/" + value;
        if (value.regionMatches(true,0,"^storage/",0,9)) return "^/" + value.substring(1);
        return value;
    }
    public static String folderPrefix(Path folder) {
        String path=folder.toAbsolutePath().normalize().toString();
        StringBuilder result=new StringBuilder();
        for(int i=0;i<path.length();i++){
            char c=path.charAt(i);
            if("\\.^$|?*+()[]{}".indexOf(c)>=0)result.append('\\');
            result.append(c);
        }
        return result.append('/').toString();
    }
    private static Pattern pattern(String regex, boolean insensitive) throws IOException {
        try { return Pattern.compile(absolute(regex),
                insensitive ? Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE : 0); }
        catch (PatternSyntaxException e) { throw new IOException("Invalid regex: " + e.getDescription(), e); }
    }
    // A conservative literal prefix: never infer a directory from a regex metacharacter.
    // \Q...\E is supported so the picker works for folders containing brackets, etc.
    static String literalPrefix(String regex) throws IOException {
        String s = absolute(regex);
        StringBuilder prefix = new StringBuilder();
        boolean quoted = false, inClass = false, collecting = true;
        int depth = 0;
        for (int i = s.startsWith("^") ? 1 : 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (quoted) {
                if (c == '\\' && i+1 < s.length() && s.charAt(i+1) == 'E') {
                    quoted = false; i++; continue;
                }
                if (collecting) prefix.append(c);
                continue;
            }
            if (c == '\\' && i+1 < s.length()) {
                char n = s.charAt(++i);
                if (n == 'Q') { quoted = true; continue; }
                if (collecting && "\\.^$|?*+()[]{}-/".indexOf(n) >= 0) prefix.append(n);
                else collecting = false;
                continue;
            }
            if (inClass) { if (c == ']') inClass = false; continue; }
            if (c == '[') { collecting = false; inClass = true; continue; }
            if (c == '(') { collecting = false; depth++; continue; }
            if (c == ')') { collecting = false; depth--; continue; }
            if (c == '|' && depth == 0)
                throw new IOException("Put alternatives inside parentheses after the common absolute folder path.");
            if (collecting && "*+?{".indexOf(c)>=0 && prefix.length()>0 && prefix.charAt(prefix.length()-1)=='/') prefix.setLength(prefix.length()-1);
            if ("^$.*+?{}|".indexOf(c) >= 0) collecting = false;
            if (collecting) prefix.append(c);
        }
        String p = prefix.toString();
        int slash = p.lastIndexOf('/');
        return slash < 0 ? "" : p.substring(0, slash+1);
    }
    public static Path searchRoot(String regex, boolean insensitive, List<Path> volumes) throws IOException {
        pattern(regex, insensitive);
        String prefix = literalPrefix(regex);
        Path chosen = null;
        String suffix = null;
        for (Path volume : volumes) {
            Path v = volume.toAbsolutePath().normalize();
            String name = v.toString() + "/";
            if (prefix.regionMatches(insensitive, 0, name, 0, name.length())
                && (chosen == null || v.getNameCount() > chosen.getNameCount())) {
                chosen = v; suffix = prefix.substring(name.length());
            }
        }
        if (chosen == null)
            throw new IOException("Begin Find with a full storage path, for example /storage/emulated/0/Download/.");
        for (String component : suffix.split("/")) {
            if (component.isEmpty()) continue;
            if (component.equals(".") || component.equals(".."))
                throw new IOException("Do not use . or .. in the search folder.");
            List<Path> matches = new ArrayList<>();
            try (DirectoryStream<Path> stream = Files.newDirectoryStream(chosen)) {
                for (Path p : stream) {
                    String name = p.getFileName().toString();
                    if ((insensitive ? name.equalsIgnoreCase(component) : name.equals(component))
                        && Files.isDirectory(p, LinkOption.NOFOLLOW_LINKS)) matches.add(p);
                }
            }
            // Multiple case variants must all be searched. A mandatory literal
            // folder that does not exist cannot match any file.
            if(matches.isEmpty())throw new IOException("No matching folder: "+chosen.resolve(component));
            if (matches.size() != 1) break;
            chosen = matches.get(0);
        }
        return chosen;
    }
    public static List<PresetCore.Proposal> preview(Path root, List<RenameCore.Entry> scan,
            String regex, String replacement, boolean insensitive) throws IOException {
        Pattern p = pattern(regex, insensitive);
        List<PresetCore.Proposal> out = new ArrayList<>();
        for (RenameCore.Entry e : scan) {
            if (e.directory) continue;
            Path source = root.resolve(e.path).normalize();
            if (!Files.isRegularFile(source, LinkOption.NOFOLLOW_LINKS)) continue;
            Matcher m = p.matcher(source.toString());
            if (!m.matches()) continue;
            final Path dest;
            try {
                // Expand the exact match established by matches(); replaceFirst
                // would reset the matcher and might select a shorter alternative.
                StringBuffer expanded=new StringBuffer();
                m.appendReplacement(expanded,absolute(replacement));
                m.appendTail(expanded);
                dest=Paths.get(expanded.toString());
            }
            catch (IllegalArgumentException | IndexOutOfBoundsException bad) {
                throw new IOException("Invalid replacement for " + source + ": " + bad.getMessage(), bad);
            }
            if (dest.equals(source)) continue;
            out.add(new PresetCore.Proposal(e, dest));
        }
        return out;
    }
    public static PresetCore.Plan plan(Path root, List<RenameCore.Entry> scan,
            List<PresetCore.Proposal> proposals, boolean createFolders) throws IOException {
        PresetCore.Plan plan = PresetCore.plan(root, scan, proposals);
        Map<Path,Boolean> cache=new HashMap<>();
        Set<String> targets = new HashSet<>();
        for (PresetCore.Proposal p : plan.moves)
            targets.add(p.target.toString().toLowerCase(Locale.ROOT));
        for (PresetCore.Proposal p : plan.moves) {
            try {SimpleRenameCore.validateDestination(root,p.target,cache);}
            catch(IOException e){plan.fail(p.entry.path,e.getMessage());continue;}
            if (!createFolders && (p.target.getParent()==null||!Files.isDirectory(p.target.getParent())))
                plan.fail(p.entry.path, "Destination folder does not exist (Create new folders is off).");
            for (Path parent = p.target.getParent(); parent != null; parent = parent.getParent()) {
                if (targets.contains(parent.toString().toLowerCase(Locale.ROOT))) {
                    plan.fail(p.entry.path, "A proposed destination file would block this folder.");
                    break;
                }
            }
        }
        return plan;
    }

    /**
     * Main editor only: keep independent valid moves even when some rows fail.
     * A row whose target is another source depends on that source moving.
     * Propagate skipped rows through those dependencies before any save.
     * Strict plan() remains unchanged for the legacy/core APIs.
     */
    public static PresetCore.Plan partialPlan(Path root,List<RenameCore.Entry> scan,
            List<PresetCore.Proposal> proposals,boolean createFolders) throws IOException {
        Path base=root.toAbsolutePath().normalize();
        PresetCore.Plan result=plan(base,scan,proposals,createFolders);
        Map<Path,PresetCore.Proposal> sources=new HashMap<>();
        Map<String,List<PresetCore.Proposal>> dependents=new HashMap<>();
        Map<Path,Boolean> sourceVolumes=new HashMap<>();
        for(PresetCore.Proposal p:result.moves){
            Path source=base.resolve(p.entry.path).normalize();
            PresetCore.Proposal previous=sources.put(source,p);
            if(previous!=null){
                result.fail(previous.entry.path,"Duplicate source path.");
                result.fail(p.entry.path,"Duplicate source path.");
            }
            try{
                for(Path walk=source;walk!=null;walk=walk.getParent())
                    if(Files.isSymbolicLink(walk))throw new IOException("Linked source path not supported: "+walk);
                java.nio.file.attribute.BasicFileAttributes attrs=Files.readAttributes(source,
                    java.nio.file.attribute.BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
                String key=attrs.fileKey()==null?"":attrs.fileKey().toString();
                if(!attrs.isRegularFile()||attrs.size()!=p.entry.size
                    ||attrs.lastModifiedTime().toMillis()!=p.entry.modified
                    ||(!p.entry.fileKey.isEmpty()&&!p.entry.fileKey.equals(key)))
                    throw new IOException("Source file changed since Preview: "+source);
                Boolean same=sourceVolumes.get(source.getParent());
                if(same==null){
                    same=PresetCore.sameVolume(base,source.getParent());
                    sourceVolumes.put(source.getParent(),same);
                }
                if(!same)throw new IOException("Source is on another storage volume: "+source);
            }catch(IOException|SecurityException e){
                result.fail(p.entry.path,"Source unavailable or changed: "+(e.getMessage()==null?source:e.getMessage()));
            }
        }
        for(PresetCore.Proposal p:result.moves){
            Path source=base.resolve(p.entry.path).normalize(),target=p.target;
            if(!target.isAbsolute()||result.itemErrors.containsKey(p.entry.path))continue;
            PresetCore.Proposal dependency=sources.get(target.normalize());
            if(dependency!=null&&dependency!=p){
                dependents.computeIfAbsent(dependency.entry.path,k->new ArrayList<>()).add(p);
            }
            // A lower-case textual match alone does not prove the existing file
            // belongs to a selected row. Only a true case-only rename of this
            // same file may bypass an existing-target check.
            try{
                if(Files.exists(target,LinkOption.NOFOLLOW_LINKS)&&dependency==null
                    &&!(source.toString().equalsIgnoreCase(target.toString())
                        &&Files.isSameFile(source,target))){
                    result.fail(p.entry.path,"Destination already exists: "+target);
                }
            }catch(IOException|SecurityException ex){
                result.fail(p.entry.path,"Cannot verify destination: "+target);
            }
        }
        ArrayDeque<String> blocked=new ArrayDeque<>(result.itemErrors.keySet());
        while(!blocked.isEmpty()){
            String path=blocked.removeFirst();
            List<PresetCore.Proposal> list=dependents.get(path);
            if(list==null)continue;
            for(PresetCore.Proposal p:list)if(!result.itemErrors.containsKey(p.entry.path)){
                result.fail(p.entry.path,"Destination depends on a skipped file: "+base.resolve(path));
                blocked.addLast(p.entry.path);
            }
        }
        result.moves.removeIf(p->result.itemErrors.containsKey(p.entry.path));
        return result;
    }
}
