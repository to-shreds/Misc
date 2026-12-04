package com.pathshift.app;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Private, append-only write-ahead journal. A complete manifest is persisted before
 * storage is changed. Each move has a durable intent and completion record.
 * Recovery restores originals, never overwrites, and stops on ambiguous identity.
 */
public final class OperationHistory {
    public static final class Row {
        public final Path from, to;
        public boolean selected;
        public String skipReason="";
        final long size, modified;
        final String key;
        int state; // 0 original, 1 staging, 2 destination
        int pending = -1;
        Row(Path from, Path to, boolean selected, long size, long modified, String key) {
            this.from=from; this.to=to; this.selected=selected;
            this.size=size; this.modified=modified; this.key=key;
        }
    }
    public static final class Batch {
        public final String id, find, replacement, undoOf;
        public final long time;
        public final boolean ignoreCase, createFolders;
        public final Path root, stage, log;
        public final List<Row> rows = new ArrayList<>();
        public final Map<Path,String> created = new LinkedHashMap<>();
        public final List<String> notes = new ArrayList<>();
        public String status = "Interrupted";
        boolean stageCreated,stageStarted;
        Batch(String id, long time, Path root, Path stage, Path log, String find,
              String replacement, boolean ignoreCase, boolean createFolders, String undoOf) {
            this.id=id; this.time=time; this.root=root; this.stage=stage; this.log=log;
            this.find=find; this.replacement=replacement; this.ignoreCase=ignoreCase;
            this.createFolders=createFolders; this.undoOf=undoOf;
        }
        public int selectedCount() { int n=0; for(Row r:rows) if(r.selected)n++; return n; }
        public int skippedCount() { return rows.size()-selectedCount(); }
        Path location(int i, int state) {
            Row r=rows.get(i);
            return state==0?r.from:state==2?r.to:stage.resolve(Integer.toString(i));
        }
    }
    private final Path dir;
    public OperationHistory(Path dir) { this.dir=dir; }
    private static String enc(String s) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(s.getBytes(StandardCharsets.UTF_8));
    }
    private static String dec(String s) {
        return new String(Base64.getUrlDecoder().decode(s),StandardCharsets.UTF_8);
    }
    private static String key(BasicFileAttributes a) {
        return a.fileKey()==null?"":a.fileKey().toString();
    }
    private static BasicFileAttributes attrs(Path p) throws IOException {
        return Files.readAttributes(p,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
    }
    private static boolean exists(Path p) { return Files.exists(p,LinkOption.NOFOLLOW_LINKS); }
    private static boolean same(Row row, Path path) {
        try {
            BasicFileAttributes a=attrs(path);
            return a.isRegularFile() && a.size()==row.size
                && a.lastModifiedTime().toMillis()==row.modified
                && (row.key.isEmpty() || row.key.equals(key(a)));
        } catch(IOException ex) { return false; }
    }
    private static void noLinks(Path p) throws IOException {
        for(Path walk=p;walk!=null;walk=walk.getParent())
            if(Files.isSymbolicLink(walk))throw new IOException("Linked path not supported: "+walk);
    }
    private static final class JournalException extends IOException {
        JournalException(IOException cause){super("Could not write the operation journal: "+cause.getMessage(),cause);}
    }
    private static void append(Batch b,String line) throws IOException {
        try{appendRecord(b,line);}catch(IOException e){throw new JournalException(e);}
    }
    private static void appendRecord(Batch b,String line) throws IOException {
        // Discard only an incomplete final record left by a crash before appending.
        try(RandomAccessFile f=new RandomAccessFile(b.log.toFile(),"rw")) {
            long end=f.length();
            if(end>0) {
                f.seek(end-1);
                if(f.read()!='\n') {
                    while(end>0) {f.seek(--end);if(f.read()=='\n'){end++;break;}}
                    f.setLength(end);
                }
            }
            f.seek(end); f.write((line+"\n").getBytes(StandardCharsets.UTF_8)); f.getFD().sync();
        }
    }
    private Batch create(Path root,String find,String replace,boolean ci,boolean mkdir,String undoOf,
            List<Row> rows) throws IOException {
        Files.createDirectories(dir);
        long timestamp=System.currentTimeMillis();
        List<Batch> previous=list();
        if(!previous.isEmpty())timestamp=Math.max(timestamp,Long.parseLong(previous.get(0).id.substring(0,19))+1);
        String id=String.format(Locale.ROOT,"%019d-%s",timestamp,UUID.randomUUID());
        Path log=dir.resolve(id+".log"), temp=dir.resolve(id+".tmp");
        Path stage=root.resolve(RenameCore.STAGE_PREFIX+UUID.randomUUID());
        Batch b=new Batch(id,System.currentTimeMillis(),root,stage,log,find,replace,ci,mkdir,undoOf);
        b.rows.addAll(rows);
        try(FileOutputStream os=new FileOutputStream(temp.toFile());
            BufferedWriter w=new BufferedWriter(new OutputStreamWriter(os,StandardCharsets.UTF_8))) {
            w.write("H\t1\t"+b.time+"\t"+enc(root.toString())+"\t"+enc(stage.toString())+"\t"
                +enc(find)+"\t"+enc(replace)+"\t"+ci+"\t"+mkdir+"\t"+enc(undoOf)+"\n");
            for(Row r:rows) w.write("R\t"+enc(r.from.toString())+"\t"+enc(r.to.toString())+"\t"
                +r.selected+"\t"+r.size+"\t"+r.modified+"\t"+enc(r.key)+"\t"+enc(r.skipReason)+"\n");
            w.write("READY\n");w.flush();os.getFD().sync();
        }
        try { Files.move(temp,log,StandardCopyOption.ATOMIC_MOVE); }
        catch(AtomicMoveNotSupportedException e) { Files.move(temp,log); }
        return b;
    }
    private Batch read(Path log) throws IOException {
        byte[] bytes=Files.readAllBytes(log);int end=bytes.length;
        while(end>0 && bytes[end-1]!='\n')end--;
        String[] lines=new String(bytes,0,end,StandardCharsets.UTF_8).split("\n");
        Batch b=null;boolean ready=false;
        try {
            for(String line:lines) {
                String[] p=line.split("\t",-1);
                switch(p[0]) {
                    case "H":
                        if(!p[1].equals("1"))throw new IOException("Unsupported history format.");
                        String name=log.getFileName().toString();
                        b=new Batch(name.substring(0,name.length()-4),Long.parseLong(p[2]),
                            Paths.get(dec(p[3])),Paths.get(dec(p[4])),log,dec(p[5]),dec(p[6]),
                            Boolean.parseBoolean(p[7]),Boolean.parseBoolean(p[8]),dec(p[9]));break;
                    case "R": {
                        Row row=new Row(Paths.get(dec(p[1])),Paths.get(dec(p[2])),
                            Boolean.parseBoolean(p[3]),Long.parseLong(p[4]),Long.parseLong(p[5]),dec(p[6]));
                        if(p.length>7)row.skipReason=dec(p[7]);
                        b.rows.add(row);break;
                    }
                    case "SKIP": {
                        Row row=b.rows.get(Integer.parseInt(p[1]));
                        row.selected=false;row.skipReason=dec(p[2]);break;
                    }
                    case "READY": ready=true;break;
                    case "STAGE_INTENT": b.stageStarted=true;break;
                    case "STAGE": b.stageCreated=true;b.stageStarted=true;break;
                    case "P": {Row r=b.rows.get(Integer.parseInt(p[1]));r.pending=Integer.parseInt(p[2]);break;}
                    case "D": {Row r=b.rows.get(Integer.parseInt(p[1]));r.state=Integer.parseInt(p[2]);r.pending=-1;break;}
                    case "DIR": b.created.put(Paths.get(dec(p[1])),dec(p[2]));break;
                    case "DIR_INTENT": break; // If interrupted here, preserve the ambiguous folder.
                    case "NOTE": b.notes.add(dec(p[1]));break;
                    case "COMMIT": b.status="Completed";break;
                    case "ABORT": b.status="Rolled back";break;
                    default: throw new IOException("Unknown history record: "+p[0]);
                }
            }
        } catch(RuntimeException e) {throw new IOException("Damaged history: "+log.getFileName(),e);}
        if(b==null || !ready)throw new IOException("Incomplete history manifest: "+log.getFileName());
        return b;
    }
    public List<Batch> list() throws IOException {
        List<Batch> result=new ArrayList<>();
        if(!Files.isDirectory(dir))return result;
        try(DirectoryStream<Path> stream=Files.newDirectoryStream(dir,"*.log")) {
            for(Path path:stream)result.add(read(path));
        }
        result.sort((a,b)->b.id.compareTo(a.id));
        return result;
    }
    public static Set<String> undone(List<Batch> batches) {
        Set<String> out=new HashSet<>();
        for(Batch b:batches)if(b.status.equals("Completed")&&!b.undoOf.isEmpty())out.add(b.undoOf);
        return out;
    }
    public void checkReady() throws IOException {
        for(Batch b:list())if(b.status.equals("Interrupted"))
            throw new IOException("A previous save was interrupted. Open History and review recovery first.");
    }
    public void ensureReady() throws IOException {
        for(Batch b:list()) {
            if(b.status.equals("Interrupted"))
                throw new IOException("A previous save was interrupted. Open History and review recovery first.");
            if(b.stageStarted && exists(b.stage)) {
                // Finalized journals may have an empty stage left after a crash.
                noLinks(b.stage);
                try{Files.delete(b.stage);}
                catch(DirectoryNotEmptyException e){throw new IOException("Unexpected files in recovery folder: "+b.stage,e);}
            }
        }
    }
    private static void note(Batch b,String message) throws IOException {
        append(b,"NOTE\t"+enc(message));b.notes.add(message);
    }
    private static void preflight(Batch b) throws IOException {preflightRows(b,b.rows);}
    private static void preflightRows(Batch b,List<Row> rows) throws IOException {
        if(!Files.isDirectory(b.root,LinkOption.NOFOLLOW_LINKS))
            throw new IOException("Storage folder unavailable: "+b.root);
        noLinks(b.root);
        Set<Path> sources=new HashSet<>();
        Set<String> destinations=new HashSet<>();
        for(Row r:rows)if(r.selected) {
            noLinks(r.from);noLinks(r.to);
            if(!same(r,r.from))throw new IOException("File changed or missing: "+r.from);
            if(!sources.add(r.from))throw new IOException("Duplicate source: "+r.from);
            if(!destinations.add(r.to.toString().toLowerCase(Locale.ROOT)))
                throw new IOException("Duplicate destination: "+r.to);
            SimpleRenameCore.validateDestination(b.root,r.to);
            if(!PresetCore.sameVolume(b.root,r.from.getParent()))
                throw new IOException("Source is on a different storage volume: "+r.from);
            if(!b.createFolders && !Files.isDirectory(r.to.getParent()))
                throw new IOException("Destination folder missing: "+r.to.getParent());
        }
        for(Row r:rows)if(r.selected) {
            if(exists(r.to)&&!sources.contains(r.to)) {
                // Permit a case-only rename of the same file, not an unrelated file.
                if(!r.from.toString().equalsIgnoreCase(r.to.toString()) || !Files.isSameFile(r.from,r.to))
                    throw new IOException("Destination exists: "+r.to);
            }
            for(Path p=r.to.getParent();p!=null;p=p.getParent()) {
                if(destinations.contains(p.toString().toLowerCase(Locale.ROOT)))
                    throw new IOException("Destination file blocks folder: "+p);
                if(exists(p)&&!Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS))
                    throw new IOException("Destination folder blocked: "+p);
            }
        }
    }
    private static void move(Batch b,int index,int next) throws IOException {
        Row r=b.rows.get(index);
        Path from=b.location(index,r.state),to=b.location(index,next);
        noLinks(from);noLinks(to);
        if(!same(r,from))throw new IOException("File identity changed: "+from);
        if(exists(to))throw new IOException("Destination exists: "+to);
        append(b,"P\t"+index+"\t"+next);r.pending=next;
        PresetCommit.safeMove(from,to);
        append(b,"D\t"+index+"\t"+next);r.state=next;r.pending=-1;
    }
    private static void reconcile(Batch b) throws IOException {
        for(int i=0;i<b.rows.size();i++)reconcileRow(b,i);
    }
    private static void reconcileRow(Batch b,int i) throws IOException {
            Row r=b.rows.get(i);if(r.pending<0)return;
            Path from=b.location(i,r.state),to=b.location(i,r.pending);
            boolean a=same(r,from),z=same(r,to);
            if(a==z)throw new IOException("Cannot establish file identity safely: "+from+" / "+to);
            int actual=z?r.pending:r.state;
            append(b,"D\t"+i+"\t"+actual);r.state=actual;r.pending=-1;
    }
    private static void folders(Batch b,Path parent) throws IOException {
        noLinks(parent);
        List<Path> missing=new ArrayList<>();
        Path p=parent;
        while(p!=null&&!exists(p)){missing.add(p);p=p.getParent();}
        if(p==null||!Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS))
            throw new IOException("Destination parent unavailable: "+parent);
        if(!missing.isEmpty()&&!b.createFolders)throw new IOException("Folder creation is disabled: "+parent);
        for(int i=missing.size()-1;i>=0;i--) {
            Path next=missing.get(i);
            append(b,"DIR_INTENT\t"+enc(next.toString()));
            Files.createDirectory(next);
            String identity=key(attrs(next));
            append(b,"DIR\t"+enc(next.toString())+"\t"+enc(identity));
            b.created.put(next,identity);
        }
    }
    private static void cleanupDirs(Batch journal, Map<Path,String> dirs) throws IOException {
        List<Path> paths=new ArrayList<>(dirs.keySet());
        paths.sort((a,b)->Integer.compare(b.getNameCount(),a.getNameCount()));
        for(Path p:paths) {
            if(!exists(p))continue;
            try {
                noLinks(p); BasicFileAttributes a=attrs(p);
                if(!a.isDirectory() || (!dirs.get(p).isEmpty()&&!dirs.get(p).equals(key(a)))) {
                    note(journal,"Preserved changed folder: "+p);continue;
                }
                Files.delete(p);
                note(journal,"Removed empty folder: "+p);
            } catch(DirectoryNotEmptyException e) { /* preserve any nonempty folder */ }
            catch(IOException e) {note(journal,"Preserved folder: "+p+" ("+e.getMessage()+")");}
        }
    }
    private static void restore(Batch b,PresetCommit.Listener listener) throws IOException {
        reconcile(b);
        // Move placed files back into staging before restoring any original paths.
        for(int i=b.rows.size()-1;i>=0;i--)if(b.rows.get(i).state==2) {
            listener.message("Recovering "+b.rows.get(i).to);
            if(!b.stageCreated||!Files.isDirectory(b.stage,LinkOption.NOFOLLOW_LINKS))
                throw new IOException("Recovery staging folder unavailable: "+b.stage);
            move(b,i,1);
        }
        for(int i=b.rows.size()-1;i>=0;i--)if(b.rows.get(i).state==1) {
            listener.message("Restoring "+b.rows.get(i).from);move(b,i,0);
        }
        cleanupDirs(b,b.created);
        if(b.stageStarted&&exists(b.stage)){noLinks(b.stage);Files.delete(b.stage);}
        append(b,"ABORT");b.status="Rolled back";
    }
    private Batch execute(Batch b,PresetCommit.Listener listener) throws IOException {
        try {
            preflight(b);
            append(b,"STAGE_INTENT");b.stageStarted=true;
            Files.createDirectory(b.stage);
            append(b,"STAGE");b.stageCreated=true;
            for(int i=0;i<b.rows.size();i++)if(b.rows.get(i).selected) {
                listener.message("Preparing "+b.rows.get(i).from);move(b,i,1);
            }
            for(int i=0;i<b.rows.size();i++)if(b.rows.get(i).selected) {
                Row r=b.rows.get(i);
                listener.message("Moving to "+r.to);
                folders(b,r.to.getParent());move(b,i,2);
            }
            append(b,"COMMIT");b.status="Completed";
        } catch(Exception err) {
            try {
                Batch recorded=read(b.log);
                if(recorded.status.equals("Completed"))return recorded;
                note(recorded,"Save failed: "+err.getMessage());
                restore(recorded,listener);
            } catch(Exception recovery) {
                throw new IOException("Save interrupted; open History to review recovery. "
                    +recovery.getMessage()+" (journal "+b.id+")",err);
            }
            throw new IOException("Save failed; originals restored: "+err.getMessage(),err);
        }
        try{Files.delete(b.stage);}
        catch(IOException e){/* durable COMMIT; empty stage is cleaned on next action */}
        return b;
    }
    public Batch save(Path root,List<RenameCore.Entry> snapshot,List<PresetCore.Proposal> proposals,
            String find,String replacement,boolean ci,boolean mkdir,PresetCommit.Listener listener) throws IOException {
        ensureReady();
        root=root.toAbsolutePath().normalize();
        BatchCommit.ensureNoUnfinishedBatch(root);
        List<Row> rows=new ArrayList<>();
        for(PresetCore.Proposal p:proposals) {
            Path source=root.resolve(p.entry.path).normalize();
            String identity="";
            if(p.selected)identity=p.entry.fileKey;
            rows.add(new Row(source,p.target,p.selected,p.entry.size,p.entry.modified,identity));
        }
        Batch b=create(root,find,replacement,ci,mkdir,"",rows);
        try {
            List<RenameCore.Entry> now=RenameCore.scan(root,new AtomicBoolean(false),null);
            Map<String,RenameCore.Entry> map=new HashMap<>();
            for(RenameCore.Entry e:now)map.put(e.path,e);
            if(now.size()!=snapshot.size())throw new IOException("Files changed since Preview.");
            for(RenameCore.Entry e:snapshot) {
                RenameCore.Entry n=map.get(e.path);
                if(n==null||n.directory!=e.directory||(!e.directory&&(n.size!=e.size||n.modified!=e.modified||(!e.fileKey.isEmpty()&&!e.fileKey.equals(n.fileKey)))))
                    throw new IOException("Files changed since Preview: "+e.path);
            }
            if(!AbsolutePathCore.plan(root,now,proposals,mkdir).okay())
                throw new IOException("Destinations changed since Preview.");
        } catch(Exception e) {
            note(b,"Save blocked before changes: "+e.getMessage());append(b,"ABORT");throw new IOException(e.getMessage(),e);
        }
        return execute(b,listener);
    }

    private static String message(Exception e){
        return e.getMessage()==null?e.getClass().getSimpleName():e.getMessage();
    }
    private static void skip(Batch b,int index,String reason)throws IOException{
        Row row=b.rows.get(index);
        if(row.state!=0||row.pending>=0)throw new IOException("Cannot skip a file until restored: "+row.from);
        append(b,"SKIP\t"+index+"\t"+enc(reason));
        row.selected=false;row.skipReason=reason;
    }
    /**
     * Independent components of the source/destination graph. A -> B and
     * B -> C (or a swap) must succeed or be restored together. Other
     * components may continue after a safely restored failure.
     */
    private static List<List<Integer>> components(Batch b){
        Map<Path,Integer> sources=new HashMap<>();
        Map<Integer,List<Integer>> links=new HashMap<>();
        for(int i=0;i<b.rows.size();i++)if(b.rows.get(i).selected)
            sources.put(b.rows.get(i).from,i);
        for(int i=0;i<b.rows.size();i++)if(b.rows.get(i).selected){
            Integer j=sources.get(b.rows.get(i).to);
            if(j!=null&&j!=i){
                links.computeIfAbsent(i,k->new ArrayList<>()).add(j);
                links.computeIfAbsent(j,k->new ArrayList<>()).add(i);
            }
        }
        Set<Integer> seen=new HashSet<>();
        List<List<Integer>> groups=new ArrayList<>();
        for(int i=0;i<b.rows.size();i++)if(b.rows.get(i).selected&&seen.add(i)){
            List<Integer> group=new ArrayList<>();
            ArrayDeque<Integer> queue=new ArrayDeque<>();queue.add(i);
            while(!queue.isEmpty()){
                int n=queue.removeFirst();group.add(n);
                List<Integer> neighbors=links.get(n);
                if(neighbors!=null)for(int next:neighbors)if(seen.add(next))queue.addLast(next);
            }
            Collections.sort(group);groups.add(group);
        }
        return groups;
    }
    private static void restoreComponent(Batch b,List<Integer> group,PresetCommit.Listener listener)throws IOException{
        for(int i:group)reconcileRow(b,i);
        for(int i=group.size()-1;i>=0;i--){
            int index=group.get(i);
            if(b.rows.get(index).state==2){
                listener.message("Restoring "+b.rows.get(index).to);
                move(b,index,1);
            }
        }
        for(int i=group.size()-1;i>=0;i--){
            int index=group.get(i);
            if(b.rows.get(index).state==1)move(b,index,0);
        }
    }
    private Batch executePartial(Batch b,PresetCommit.Listener listener)throws IOException{
        try{
            List<List<Integer>> groups=components(b);
            if(!groups.isEmpty()){
                // One common private-to-the-batch staging directory, created only
                // after the durable manifest exists and Save was confirmed.
                append(b,"STAGE_INTENT");b.stageStarted=true;
                Files.createDirectory(b.stage);
                append(b,"STAGE");b.stageCreated=true;
            }
            for(List<Integer> group:groups){
                List<Row> rows=new ArrayList<>();
                for(int i:group)rows.add(b.rows.get(i));
                try{
                    preflightRows(b,rows);
                    for(int i:group){
                        listener.message("Preparing "+b.rows.get(i).from);
                        move(b,i,1);
                    }
                    for(int i:group){
                        Row row=b.rows.get(i);
                        listener.message("Moving to "+row.to);
                        folders(b,row.to.getParent());
                        move(b,i,2);
                    }
                }catch(JournalException fatal){
                    throw fatal; // Never continue after a journal write failure.
                }catch(IOException|SecurityException failure){
                    // If the original paths cannot be restored unambiguously,
                    // stop the entire batch and leave recovery to the journal.
                    restoreComponent(b,group,listener);
                    String reason=(group.size()>1?"Linked moves skipped: ":"File skipped: ")+message(failure);
                    for(int i:group)skip(b,i,reason);
                }
            }
            // Any folder created only for a failed component should not remain.
            // Nonempty folders, including successful destinations, are preserved.
            cleanupDirs(b,b.created);
            append(b,"COMMIT");b.status="Completed";
        }catch(Exception err){
            try{
                Batch recorded=read(b.log);
                if(recorded.status.equals("Completed"))return recorded;
                note(recorded,"Save stopped: "+message(err));
                restore(recorded,listener);
            }catch(Exception recovery){
                throw new IOException("Save interrupted; open History to review recovery. "
                    +message(recovery)+" (journal "+b.id+")",err);
            }
            throw new IOException("Save stopped; completed changes were restored: "+message(err),err);
        }
        if(b.stageCreated)try{Files.delete(b.stage);}catch(IOException ignored){}
        return b;
    }
    /**
     * Save only the explicitly approved valid subset. Recheck its rows at the
     * last moment, never add newly-valid rows that the preview excluded, and
     * keep skipped files and reasons in the same operation journal.
     */
    public Batch savePartial(Path root,List<RenameCore.Entry> snapshot,List<PresetCore.Proposal> approved,
            String find,String replacement,boolean ci,boolean mkdir,PresetCommit.Listener listener)throws IOException{
        ensureReady();
        root=root.toAbsolutePath().normalize();
        BatchCommit.ensureNoUnfinishedBatch(root);
        PresetCore.Plan current=AbsolutePathCore.partialPlan(root,snapshot,approved,mkdir);
        Set<String> valid=new HashSet<>();
        for(PresetCore.Proposal p:current.moves)valid.add(p.entry.path);
        List<Row> rows=new ArrayList<>();
        for(PresetCore.Proposal p:approved){
            Path source=root.resolve(p.entry.path).normalize();
            boolean selected=p.selected&&valid.contains(p.entry.path);
            Row row=new Row(source,p.target,selected,p.entry.size,p.entry.modified,p.entry.fileKey);
            if(!selected){
                String reason=p.selected?current.itemErrors.get(p.entry.path):p.skipReason;
                row.skipReason=reason==null?"Not selected":reason;
            }
            rows.add(row);
        }
        Batch b=create(root,find,replacement,ci,mkdir,"",rows);
        return executePartial(b,listener);
    }

    public void recover(String id,PresetCommit.Listener listener) throws IOException {
        for(Batch b:list())if(b.id.equals(id)&&b.status.equals("Interrupted")) {
            note(b,"Recovery requested");restore(b,listener);return;
        }
        throw new IOException("Interrupted operation not found.");
    }
    /** Newest first, including the chosen operation. Undo entries are never themselves undone. */
    public List<Batch> undoThrough(String id) throws IOException {
        List<Batch> all=list();Set<String> undone=undone(all);List<Batch> out=new ArrayList<>();
        for(Batch b:all) {
            if(b.status.equals("Interrupted"))throw new IOException("Recover the interrupted operation first.");
            if(!b.status.equals("Completed")||!b.undoOf.isEmpty()||undone.contains(b.id)||b.selectedCount()==0)continue;
            out.add(b);
            if(b.id.equals(id))return out;
        }
        throw new IOException("Operation is no longer available to undo.");
    }
    private static List<Row> reverse(Batch b) {
        List<Row> rows=new ArrayList<>();
        for(Row r:b.rows)if(r.selected)rows.add(new Row(r.to,r.from,true,r.size,r.modified,r.key));
        return rows;
    }
    private Batch undoDraft(Batch source,List<Row> rows) throws IOException {
        if(rows.isEmpty())throw new IOException("No file changes to undo.");
        Path root=rows.get(0).from.getParent();
        return new Batch("",0,root,root.resolve(RenameCore.STAGE_PREFIX+"preview"),null,
            source.find,source.replacement,source.ignoreCase,true,source.id);
    }
    public void validateUndo(Batch source) throws IOException {
        List<Row> rows=reverse(source);Batch draft=undoDraft(source,rows);draft.rows.addAll(rows);preflight(draft);
    }
    private static boolean equalIdentity(Row a,Row b) {
        return a.size==b.size&&a.modified==b.modified
            &&(a.key.isEmpty()||b.key.isEmpty()||a.key.equals(b.key));
    }
    private static boolean virtualExists(Path p,Map<Path,Row> files,Set<Path> absent){
        if(files.containsKey(p))return true;
        if(absent.contains(p))return false;
        return exists(p);
    }
    /** Validate the entire chronological reversal without mutating the real filesystem. */
    public void validateUndoSequence(List<Batch> todo) throws IOException {
        if(todo.isEmpty())throw new IOException("Nothing to undo.");
        validateUndo(todo.get(0));
        Map<Path,Row> files=new HashMap<>();Set<Path> absent=new HashSet<>();
        for(Batch batch:todo){
            List<Row> rows=reverse(batch);
            Set<Path> sources=new HashSet<>();
            Set<String> targets=new HashSet<>();
            for(Row r:rows){
                noLinks(r.from);noLinks(r.to);
                Row predicted=files.get(r.from);
                if(predicted!=null?!equalIdentity(predicted,r):
                    absent.contains(r.from)||!same(r,r.from))
                    throw new IOException("Undo would encounter a missing or changed file: "+r.from);
                if(!sources.add(r.from)||!targets.add(r.to.toString().toLowerCase(Locale.ROOT)))
                    throw new IOException("Undo has duplicate paths: "+r.to);
            }
            for(Row r:rows){
                if(virtualExists(r.to,files,absent)&&!sources.contains(r.to)){
                    boolean caseOnly=!files.containsKey(r.to)&&!files.containsKey(r.from)
                        &&r.from.toString().equalsIgnoreCase(r.to.toString())
                        &&exists(r.from)&&exists(r.to)&&Files.isSameFile(r.from,r.to);
                    if(!caseOnly)throw new IOException("Undo destination exists: "+r.to);
                }
                for(Path p=r.to.getParent();p!=null;p=p.getParent()){
                    if(targets.contains(p.toString().toLowerCase(Locale.ROOT))||files.containsKey(p)
                        ||(!absent.contains(p)&&exists(p)&&!Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS)))
                        throw new IOException("Undo destination folder is blocked: "+p);
                }
            }
            for(Row r:rows){files.remove(r.from);absent.add(r.from);}
            for(Row r:rows){files.put(r.to,r);absent.remove(r.to);}
        }
    }
    public int undo(List<String> expectedIds,PresetCommit.Listener listener) throws IOException {
        ensureReady();
        if(expectedIds.isEmpty())throw new IOException("No operation selected.");
        List<Batch> todo=undoThrough(expectedIds.get(expectedIds.size()-1));
        List<String> actual=new ArrayList<>();for(Batch b:todo)actual.add(b.id);
        if(!actual.equals(expectedIds))throw new IOException("History changed. Preview undo again.");
        validateUndoSequence(todo);
        int count=0;
        // Each batch is separately preflighted and journaled. If a later reversal
        // is blocked, previous successful reversals remain recorded in History.
        for(Batch source:todo) {
            validateUndo(source);
            List<Row> rows=reverse(source);
            Batch draft=undoDraft(source,rows);
            Batch b=create(draft.root,source.find,source.replacement,source.ignoreCase,true,source.id,rows);
            execute(b,listener);count+=rows.size();cleanupDirs(b,source.created);
        }
        return count;
    }
    private static String json(String s) {
        StringBuilder b=new StringBuilder("\"");
        for(int i=0;i<s.length();i++) {
            char c=s.charAt(i);
            if(c=='"'||c=='\\')b.append('\\').append(c);
            else if(c<32)b.append(String.format(Locale.ROOT,"\\u%04x",(int)c));
            else b.append(c);
        }
        return b.append('"').toString();
    }
    /** Export decoded history, including paths, flags, decisions, events, and recovery notes. */
    public void export(OutputStream output) throws IOException {
        List<Batch> all=list();Set<String> undone=undone(all);
        Writer w=new BufferedWriter(new OutputStreamWriter(output,StandardCharsets.UTF_8));
        w.write("{\"version\":1,\"operations\":[");
        boolean first=true;
        for(Batch b:all) {
            if(!first)w.write(",");first=false;
            w.write("{\"id\":"+json(b.id)+",\"timeMillis\":"+b.time+",\"status\":"+json(undone.contains(b.id)?"Undone":b.status)
                +",\"undoOf\":"+json(b.undoOf)+",\"find\":"+json(b.find)+",\"replacement\":"+json(b.replacement)
                +",\"caseSensitive\":"+(!b.ignoreCase)+",\"createFolders\":"+b.createFolders
                +",\"root\":"+json(b.root.toString())+",\"staging\":"+json(b.stage.toString())+",\"files\":[");
            boolean f=true;
            for(Row r:b.rows) {
                if(!f)w.write(",");f=false;
                w.write("{\"original\":"+json(r.from.toString())+",\"destination\":"+json(r.to.toString())
                    +",\"selected\":"+r.selected+",\"state\":"+json(!r.selected?"Skipped":r.state==0?"Original":r.state==1?"Staged":"Destination")
                    +",\"size\":"+r.size+",\"modifiedMillis\":"+r.modified+",\"pending\":"+r.pending
                    +",\"skipReason\":"+json(r.skipReason)+"}");
            }
            w.write("],\"createdFolders\":[");f=true;
            for(Path p:b.created.keySet()){if(!f)w.write(",");f=false;w.write(json(p.toString()));}
            w.write("],\"notes\":[");f=true;
            for(String s:b.notes){if(!f)w.write(",");f=false;w.write(json(s));}
            w.write("]}");
        }
        w.write("]}");w.flush();
    }
}
