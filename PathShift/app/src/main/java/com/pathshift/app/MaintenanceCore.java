package com.pathshift.app;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** Explicitly selected local maintenance tools. No file content is ever written. */
public final class MaintenanceCore {
    private MaintenanceCore() {}
    public interface Progress { void message(String text); }
    public static final class Folder {
        public final Path path;
        final String key;
        public boolean selected=true;
        Folder(Path path,String key){this.path=path;this.key=key;}
    }
    public static final class EmptyResult {
        public final Path root;
        public final List<Folder> folders=new ArrayList<>();
        public final List<String> warnings=new ArrayList<>();
        public int checked;
        EmptyResult(Path root){this.root=root;}
    }
    public static final class DuplicateGroup {
        public final long size;
        public final List<Path> paths;
        DuplicateGroup(long size,List<Path> paths){this.size=size;this.paths=paths;}
    }
    public static final class DuplicateResult {
        public final Path root;
        public final List<DuplicateGroup> groups=new ArrayList<>();
        public final List<String> warnings=new ArrayList<>();
        public int filesChecked,filesHashed;
        DuplicateResult(Path root){this.root=root;}
        public int copies(){int n=0;for(DuplicateGroup g:groups)n+=g.paths.size();return n;}
    }
    public static final class CleanupResult {
        public int deleted,skipped;
        public final List<String> outcomes=new ArrayList<>();
        public Path log;
    }
    public static final class CleanupRecord {
        public final Path log;
        public String root="";
        public long time;
        public boolean complete;
        public final List<String> outcomes=new ArrayList<>();
        public int deleted,skipped,unknown;
        CleanupRecord(Path log){this.log=log;}
    }
    private static String key(BasicFileAttributes a){
        return a.fileKey()==null?"":a.fileKey().toString();
    }
    private static BasicFileAttributes attrs(Path p)throws IOException{
        return Files.readAttributes(p,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
    }
    private static String reason(Exception e){
        return e.getMessage()==null?e.getClass().getSimpleName():e.getMessage();
    }
    private static void checkCancel(AtomicBoolean canceled)throws IOException{
        if(canceled.get()||Thread.currentThread().isInterrupted())throw new IOException("Scan canceled.");
    }
    private static void noLinks(Path p)throws IOException{
        for(Path at=p;at!=null;at=at.getParent())
            if(Files.isSymbolicLink(at))throw new IOException("Linked path is not supported: "+at);
    }
    // Never inspect/clean staging folders or protected Android application trees.
    static boolean protectedPath(Path p){
        for(Path part:p)if(part.toString().startsWith(RenameCore.STAGE_PREFIX))return true;
        String v=PresetCore.androidVolumeKey(p.toString());
        if(v!=null&&v.startsWith("/storage/")){
            Path volume=Paths.get(v);
            if(p.startsWith(volume.resolve("Android/data"))||p.startsWith(volume.resolve("Android/obb")))return true;
        }
        return false;
    }
    private static Path root(Path raw)throws IOException{
        Path p=raw.toAbsolutePath().normalize();
        if(protectedPath(p))throw new IOException("This folder is reserved or protected: "+p);
        noLinks(p);
        if(!attrs(p).isDirectory())throw new IOException("Choose an accessible parent folder.");
        return p;
    }
    private static void limit(int n)throws IOException{
        if(n>RenameCore.MAX_ENTRIES)throw new IOException("Too many paths to scan in one folder. Choose a smaller parent folder.");
    }
    /** Bottom-up, read-only walk. A folder is a candidate only if its entire
     * subtree has no file, link, unreadable entry, or protected directory. */
    public static EmptyResult findEmpty(Path raw,AtomicBoolean canceled,Progress progress)throws IOException{
        final Path parent=root(raw);
        final EmptyResult result=new EmptyResult(parent);
        final Set<Path> occupied=new HashSet<>();
        final Map<Path,String> identities=new HashMap<>();
        Files.walkFileTree(parent,new SimpleFileVisitor<Path>(){
            private void count()throws IOException{
                checkCancel(canceled);limit(++result.checked);
                if(result.checked%128==0)progress.message("Checked "+result.checked+" paths");
            }
            private void block(Path p){if(p!=null&&p.startsWith(parent))occupied.add(p);}
            @Override public FileVisitResult preVisitDirectory(Path dir,BasicFileAttributes a)throws IOException{
                count();
                if(protectedPath(dir)){
                    block(dir.getParent());
                    result.warnings.add("Protected folder skipped: "+dir);
                    return FileVisitResult.SKIP_SUBTREE;
                }
                identities.put(dir,key(a));
                return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult visitFile(Path file,BasicFileAttributes a)throws IOException{
                count();block(file.getParent());return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult visitFileFailed(Path file,IOException e)throws IOException{
                count();block(file);block(file.getParent());
                result.warnings.add("Could not inspect "+file+": "+reason(e));
                return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult postVisitDirectory(Path dir,IOException e)throws IOException{
                checkCancel(canceled);
                if(e!=null){block(dir);result.warnings.add("Could not fully inspect "+dir+": "+reason(e));}
                if(!dir.equals(parent)){
                    if(occupied.contains(dir))block(dir.getParent());
                    else result.folders.add(new Folder(dir,identities.getOrDefault(dir,"")));
                }
                occupied.remove(dir);identities.remove(dir);
                return FileVisitResult.CONTINUE;
            }
        });
        result.folders.sort(Comparator.<Folder>comparingInt(f->f.path.getNameCount()).reversed()
            .thenComparing(f->f.path.toString()));
        return result;
    }

    private static String enc(String s){
        return Base64.getUrlEncoder().withoutPadding().encodeToString(s.getBytes(StandardCharsets.UTF_8));
    }
    private static String dec(String s){
        return new String(Base64.getUrlDecoder().decode(s),StandardCharsets.UTF_8);
    }
    private static void append(FileOutputStream log,String line)throws IOException{
        log.write((line+"\n").getBytes(StandardCharsets.UTF_8));log.getFD().sync();
    }
    /**
     * Directory-only deletion, even if a concurrent writer changes the target
     * type after our recheck. Prefer a directory-specific secure stream where
     * available; Android's toybox rmdir is the fallback. No shell, no rm,
     * no recursive deletion, and no ability to unlink a regular file.
     */
    private static void removeDirectory(Path p)throws IOException{
        try(DirectoryStream<Path> parent=Files.newDirectoryStream(p.getParent())){
            if(parent instanceof SecureDirectoryStream){
                ((SecureDirectoryStream<Path>)parent).deleteDirectory(p.getFileName());return;
            }
        }
        Path toybox=Paths.get("/system/bin/toybox");
        ProcessBuilder builder=Files.isExecutable(toybox)
            ?new ProcessBuilder(toybox.toString(),"rmdir",p.toString())
            :new ProcessBuilder("/bin/rmdir","--",p.toString());
        Process process=builder.redirectErrorStream(true).start();
        StringBuilder output=new StringBuilder();
        try(BufferedReader in=new BufferedReader(new InputStreamReader(process.getInputStream(),StandardCharsets.UTF_8))){
            String line;while((line=in.readLine())!=null)if(output.length()<4096)output.append(line).append(' ');
        }
        try{if(process.waitFor()!=0)throw new IOException(output.length()==0?"Directory could not be removed":output.toString().trim());}
        catch(InterruptedException e){Thread.currentThread().interrupt();throw new IOException("Folder removal interrupted; review the log.",e);}
    }
    /** Confirmed cleanup only. It never deletes the chosen root, newly-found
     * folders, a linked path, nonempty directories, or regular files. */
    public static CleanupResult cleanup(Path raw,List<Folder> approved,Path logDir,Progress progress)throws IOException{
        Path parent=root(raw);
        List<Folder> chosen=new ArrayList<>();
        Set<Path> seen=new HashSet<>();
        for(Folder f:approved)if(f.selected&&seen.add(f.path))chosen.add(f);
        chosen.sort(Comparator.<Folder>comparingInt(f->f.path.getNameCount()).reversed()
            .thenComparing(f->f.path.toString()));
        CleanupResult result=new CleanupResult();
        if(chosen.isEmpty())return result;
        Files.createDirectories(logDir);
        long now=System.currentTimeMillis();
        Path log=logDir.resolve(String.format(Locale.ROOT,"%019d-%s.log",now,UUID.randomUUID()));
        result.log=log;
        try(FileOutputStream out=new FileOutputStream(log.toFile())){
            // Record the exact approved paths before any filesystem mutation.
            StringBuilder manifest=new StringBuilder("H\t1\t"+now+"\t"+enc(parent.toString())+"\n");
            for(Folder folder:chosen)manifest.append("C\t").append(enc(folder.path.toString())).append('\n');
            manifest.append("READY\n");
            out.write(manifest.toString().getBytes(StandardCharsets.UTF_8));out.getFD().sync();
            for(int i=0;i<chosen.size();i++){
                Folder f=chosen.get(i);Path p=f.path;
                progress.message("Checking "+(i+1)+" of "+chosen.size()+"\n"+p);
                append(out,"BEGIN\t"+i);
                String skipped=null;
                try{
                    if(!p.isAbsolute()||!p.equals(p.normalize())||p.equals(parent)||!p.startsWith(parent)||protectedPath(p))
                        throw new IOException("Outside the approved parent or protected");
                    noLinks(p);
                    BasicFileAttributes before=attrs(p);
                    if(!before.isDirectory()||(!f.key.isEmpty()&&!f.key.equals(key(before))))
                        throw new IOException("Folder identity changed after preview");
                    try(DirectoryStream<Path> children=Files.newDirectoryStream(p)){
                        if(children.iterator().hasNext())throw new IOException("Folder is not empty");
                    }
                    noLinks(p);
                    BasicFileAttributes again=attrs(p);
                    if(!again.isDirectory()||(!f.key.isEmpty()&&!f.key.equals(key(again))))
                        throw new IOException("Folder identity changed after preview");
                    removeDirectory(p);
                }catch(IOException|SecurityException|DirectoryIteratorException e){skipped=reason(e);}
                if(skipped==null){
                    append(out,"DELETED\t"+i);result.deleted++;
                    result.outcomes.add("Deleted\n"+p);
                }else{
                    append(out,"SKIP\t"+i+"\t"+enc(skipped));result.skipped++;
                    result.outcomes.add("Skipped\n"+p+"\n"+skipped);
                }
            }
            append(out,"DONE");
        }
        return result;
    }
    public static List<CleanupRecord> cleanupHistory(Path logDir)throws IOException{
        List<CleanupRecord> all=new ArrayList<>();
        if(!Files.isDirectory(logDir))return all;
        try(DirectoryStream<Path> stream=Files.newDirectoryStream(logDir,"*.log")){
            for(Path log:stream){
                CleanupRecord r=new CleanupRecord(log);
                List<String> paths=new ArrayList<>(),states=new ArrayList<>();
                try{
                    // A partially written final record is ignored after interruption.
                    byte[] bytes=Files.readAllBytes(log);
                    int end=bytes.length;while(end>0&&bytes[end-1]!='\n')end--;
                    for(String line:new String(bytes,0,end,StandardCharsets.UTF_8).split("\n")){
                        String[] p=line.split("\t",-1);
                        switch(p[0]){
                            case "H":r.time=Long.parseLong(p[2]);r.root=dec(p[3]);break;
                            case "C":paths.add(dec(p[1]));states.add("Not attempted");break;
                            case "BEGIN":states.set(Integer.parseInt(p[1]),"Interrupted; check folder");break;
                            case "DELETED":states.set(Integer.parseInt(p[1]),"Deleted");break;
                            case "SKIP":states.set(Integer.parseInt(p[1]),"Skipped: "+dec(p[2]));break;
                            case "DONE":r.complete=true;break;
                            default:break;
                        }
                    }
                    for(int i=0;i<paths.size();i++){
                        String state=states.get(i);
                        if(state.equals("Deleted"))r.deleted++;
                        else if(state.startsWith("Skipped:"))r.skipped++;
                        else r.unknown++;
                        r.outcomes.add(state+"\n"+paths.get(i));
                    }
                }catch(IOException|RuntimeException e){
                    r.outcomes.add("Could not read full log: "+reason(e));
                }
                all.add(r);
            }
        }
        all.sort((a,b)->b.log.getFileName().toString().compareTo(a.log.getFileName().toString()));
        return all;
    }

    private static final class FileInfo{
        final Path path;final long size,modified;final String key;
        FileInfo(Path p,BasicFileAttributes a){
            path=p;size=a.size();modified=a.lastModifiedTime().toMillis();key=MaintenanceCore.key(a);
        }
        boolean stable(BasicFileAttributes a){
            return a.isRegularFile()&&size==a.size()&&modified==a.lastModifiedTime().toMillis()
                &&(key.isEmpty()||key.equals(MaintenanceCore.key(a)));
        }
    }
    private static void stable(FileInfo f)throws IOException{
        noLinks(f.path);
        if(!f.stable(attrs(f.path)))throw new IOException("File changed during scan");
    }
    private static String sha256(FileInfo f,byte[] buffer,AtomicBoolean canceled)throws IOException{
        stable(f);
        final MessageDigest digest;
        try{digest=MessageDigest.getInstance("SHA-256");}
        catch(NoSuchAlgorithmException e){throw new IOException("SHA-256 is unavailable",e);}
        long count=0;
        try(InputStream input=Files.newInputStream(f.path,LinkOption.NOFOLLOW_LINKS)){
            for(int n;(n=input.read(buffer))>=0;){
                checkCancel(canceled);
                if(n>0){digest.update(buffer,0,n);count+=n;}
            }
        }
        if(count!=f.size)throw new IOException("File size changed during scan");
        stable(f);
        return Base64.getEncoder().encodeToString(digest.digest());
    }
    /** Read-only, local duplicate detection. Only same-size candidates need
     * streaming SHA-256 hashes; unique-size files are never opened. */
    public static DuplicateResult findDuplicates(Path raw,AtomicBoolean canceled,Progress progress)throws IOException{
        final Path parent=root(raw);
        final DuplicateResult result=new DuplicateResult(parent);
        final Map<Long,List<FileInfo>> bySize=new HashMap<>();
        Files.walkFileTree(parent,new SimpleFileVisitor<Path>(){
            int paths;
            private void count()throws IOException{checkCancel(canceled);limit(++paths);}
            @Override public FileVisitResult preVisitDirectory(Path dir,BasicFileAttributes a)throws IOException{
                count();
                if(protectedPath(dir)){
                    result.warnings.add("Protected folder skipped: "+dir);return FileVisitResult.SKIP_SUBTREE;
                }
                return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult visitFile(Path file,BasicFileAttributes a)throws IOException{
                count();
                if(a.isRegularFile()&&!a.isSymbolicLink()){
                    bySize.computeIfAbsent(a.size(),k->new ArrayList<>()).add(new FileInfo(file,a));
                    result.filesChecked++;
                    if(result.filesChecked%128==0)progress.message("Checked "+result.filesChecked+" file sizes");
                }
                return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult visitFileFailed(Path file,IOException e)throws IOException{
                count();result.warnings.add("Could not inspect "+file+": "+reason(e));return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult postVisitDirectory(Path dir,IOException e)throws IOException{
                checkCancel(canceled);
                if(e!=null)result.warnings.add("Could not fully inspect "+dir+": "+reason(e));
                return FileVisitResult.CONTINUE;
            }
        });
        int total=0;for(List<FileInfo> files:bySize.values())if(files.size()>1)total+=files.size();
        int attempted=0;byte[] buffer=new byte[128*1024];
        for(Map.Entry<Long,List<FileInfo>> entry:bySize.entrySet()){
            List<FileInfo> sameSize=entry.getValue();if(sameSize.size()<2)continue;
            Map<String,List<FileInfo>> hashes=new HashMap<>();
            for(FileInfo f:sameSize){
                checkCancel(canceled);
                progress.message("Comparing contents: "+(++attempted)+" of "+total+"\n"+f.path.getFileName());
                try{
                    String hash=sha256(f,buffer,canceled);
                    hashes.computeIfAbsent(hash,k->new ArrayList<>()).add(f);
                    result.filesHashed++;
                }catch(IOException|SecurityException e){
                    checkCancel(canceled);result.warnings.add("Could not compare "+f.path+": "+reason(e));
                }
            }
            for(List<FileInfo> sameHash:hashes.values())if(sameHash.size()>1){
                List<Path> paths=new ArrayList<>();
                for(FileInfo f:sameHash){
                    checkCancel(canceled);
                    try{stable(f);paths.add(f.path);}
                    catch(IOException|SecurityException e){result.warnings.add("Skipped "+f.path+": "+reason(e));}
                }
                if(paths.size()>1){
                    paths.sort(Comparator.comparing(Path::toString));
                    result.groups.add(new DuplicateGroup(entry.getKey(),paths));
                }
            }
        }
        result.groups.sort(Comparator.<DuplicateGroup>comparingLong(g->g.size).reversed()
            .thenComparing(g->g.paths.get(0).toString()));
        return result;
    }
}
