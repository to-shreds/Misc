import com.pathshift.app.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

public final class OperationHistoryTest {
    static int n=0;
    static void check(boolean value,String message){n++;if(!value)throw new AssertionError(message);}
    interface IO {void run()throws Exception;}
    static void fails(IO action,String message)throws Exception{
        boolean failed=false;
        try{action.run();}catch(IOException e){failed=true;}
        check(failed,message);
    }
    static List<RenameCore.Entry> scan(Path root)throws IOException{
        return RenameCore.scan(root,new AtomicBoolean(false),null);
    }
    static OperationHistory.Batch save(OperationHistory h,Path root,String find,String replace,boolean folders)throws IOException{
        List<RenameCore.Entry> scan=scan(root);
        List<PresetCore.Proposal> props=AbsolutePathCore.preview(root,scan,find,replace,true);
        return h.save(root,scan,props,find,replace,true,folders,m->{});
    }
    static List<String> ids(List<OperationHistory.Batch> batches){
        List<String> out=new ArrayList<>();for(OperationHistory.Batch b:batches)out.add(b.id);return out;
    }
    public static void main(String[] args)throws Exception{
        Path sandbox=Files.createTempDirectory("pathshift-history-");
        try{
            Path volume=Files.createDirectory(sandbox.resolve("volume"));
            Path source=Files.createDirectories(volume.resolve("Photos/nested"));
            Path root=source.getParent();
            Path logs=sandbox.resolve("private-history");
            OperationHistory history=new OperationHistory(logs);
            Path first=source.resolve("IMG__Boston__001.JPG"),second=source.resolve("img__Maine__002.jpg");
            Files.write(first,new byte[]{1,2,3});Files.write(second,new byte[]{4,5});
            Files.write(source.resolve("untouched.txt"),new byte[]{6});
            String find=AbsolutePathCore.folderPrefix(root)+"(?:[^/]+/)*([^/]+__([^/]+)__[^/]+\\.jpg)";
            String replacement=root+"/$2/$1";
            check(AbsolutePathCore.searchRoot(find,true,Arrays.asList(volume)).equals(root),"infer directory from complete path");
            check(AbsolutePathCore.searchRoot(find.replace("Photos","PHOTOS"),true,Arrays.asList(volume)).equals(root),"case-insensitive folder prefix");
            fails(()->AbsolutePathCore.searchRoot(find.replace("Photos","PHOTOS"),false,Arrays.asList(volume)),"case-sensitive prefix");
            fails(()->AbsolutePathCore.searchRoot(find+"|"+Pattern.quote(volume.toString())+"/.*",true,Arrays.asList(volume)),"unsafe top-level alternative blocked");
            Path weird=Files.createDirectory(volume.resolve("a[b].c"));
            check(AbsolutePathCore.searchRoot(AbsolutePathCore.folderPrefix(weird)+".*",true,Arrays.asList(volume)).equals(weird),"folder picker escaping");
            check(AbsolutePathCore.absolute("storage/emulated/0/Download/x").equals("/storage/emulated/0/Download/x"),"optional leading slash");
            List<RenameCore.Entry> entries=scan(root);
            List<PresetCore.Proposal> proposals=AbsolutePathCore.preview(root,entries,find,replacement,true);
            check(proposals.size()==2,"full path capture groups");
            check(AbsolutePathCore.preview(root,entries,find,replacement,false).size()==1,"case-sensitive extension");
            check(AbsolutePathCore.preview(root,entries,"jpg","x",true).isEmpty(),"partial regex does not match");
            List<PresetCore.Proposal> exact=AbsolutePathCore.preview(root,entries,
                AbsolutePathCore.folderPrefix(source)+"(IMG|IMG__Boston__001\\.JPG)",root+"/exact.jpg",true);
            check(exact.size()==1&&exact.get(0).target.equals(root.resolve("exact.jpg")),
                "replacement expands the full match, not a shorter alternative");
            check(!AbsolutePathCore.plan(root,entries,proposals,false).okay(),"folder creation off blocks missing destinations");
            check(AbsolutePathCore.plan(root,entries,proposals,true).okay(),"folder creation on permits plan");
            check(!Files.exists(root.resolve("Boston"))&&Files.exists(first),"preview read-only");
            OperationHistory.Batch one=history.save(root,entries,proposals,find,replacement,true,true,m->{});
            check(one.selectedCount()==2&&one.status.equals("Completed"),"save records selected moves");
            Path boston=root.resolve("Boston/"+first.getFileName()),maine=root.resolve("Maine/"+second.getFileName());
            check(Files.exists(boston)&&Files.exists(maine)&&!Files.exists(first),"save moved exact paths");
            check(history.list().get(0).created.size()==2,"created directory records");
            check(Arrays.equals(Files.readAllBytes(boston),new byte[]{1,2,3}),"bytes preserved");
            // Open a fresh history instance, simulating an app restart.
            OperationHistory reopened=new OperationHistory(logs);
            String find2=AbsolutePathCore.folderPrefix(root)+"Boston/([^/]+)\\.JPG";
            String replacement2=root+"/Final/$1.jpeg";
            OperationHistory.Batch two=save(reopened,root,find2,replacement2,true);
            Path finalFile=root.resolve("Final/IMG__Boston__001.jpeg");
            check(Files.exists(finalFile)&&!Files.exists(boston),"second batch moves earlier output");
            List<OperationHistory.Batch> todo=reopened.undoThrough(one.id);
            check(ids(todo).equals(Arrays.asList(two.id,one.id)),"rollback to selected operation uses newest-first order");
            reopened.validateUndoSequence(todo);
            check(Files.exists(finalFile)&&!Files.exists(first),"undo preview read-only");
            // A conflict in the *older* operation must prevent even the first undo.
            Files.write(first,new byte[]{8,9,10});
            fails(()->reopened.validateUndoSequence(todo),"all selected reversals preflighted");
            fails(()->reopened.undo(ids(todo),m->{}),"multi-undo refuses known later conflict");
            check(Files.exists(finalFile)&&!Files.exists(boston),"blocked multi-undo changed nothing");
            Files.delete(first);
            check(reopened.undo(ids(todo),m->{})==3,"reverses all three recorded moves");
            check(Files.exists(first)&&Files.exists(second)&&!Files.exists(finalFile),"multi-undo restores both originals");
            check(!Files.exists(root.resolve("Boston"))&&!Files.exists(root.resolve("Maine"))&&!Files.exists(root.resolve("Final")),"undo removes only created empty folders");
            check(Files.exists(source.resolve("untouched.txt")),"unrelated file untouched");
            check(OperationHistory.undone(reopened.list()).containsAll(Arrays.asList(one.id,two.id)),"undo survives restart");
            fails(()->reopened.undoThrough(one.id),"already-undone operation cannot repeat");
            ByteArrayOutputStream json=new ByteArrayOutputStream();reopened.export(json);
            String exported=new String(json.toByteArray(),StandardCharsets.UTF_8);
            check(exported.contains("\"status\":\"Undone\"")&&exported.contains("IMG__Boston__001.JPG"),"export complete history");
            // Selection, collisions and failed save records.
            entries=scan(root);proposals=AbsolutePathCore.preview(root,entries,find,replacement,true);
            proposals.get(0).selected=false;
            OperationHistory.Batch selected=reopened.save(root,entries,proposals,find,replacement,true,true,m->{});
            check(selected.selectedCount()==1&&selected.skippedCount()==1,"deselected file logged");
            OperationHistory.Row moved=selected.rows.stream().filter(r->r.selected).findFirst().get();
            Files.write(moved.to,new byte[]{9,9,9,9,9});
            fails(()->reopened.validateUndo(selected),"undo detects changed file metadata");
            check(Files.exists(moved.to)&&!Files.exists(moved.from),"undo conflict leaves files alone");
            // Destination exists; no overwrites and aborted manifest remains.
            Path a=root.resolve("a.txt"),b=root.resolve("b.txt");
            Files.write(a,new byte[]{7});Files.write(b,new byte[]{8});
            String collision=AbsolutePathCore.folderPrefix(root)+"a\\.txt";
            fails(()->save(reopened,root,collision,b.toString(),true),"existing destination blocks save");
            check(Arrays.equals(Files.readAllBytes(a),new byte[]{7})&&Arrays.equals(Files.readAllBytes(b),new byte[]{8}),"collision preserves both files");
            check(reopened.list().get(0).status.equals("Rolled back"),"failed save recorded");
            // Force a failure after one file was staged via listener; automatically recover.
            Path c=root.resolve("c.txt");Files.write(c,new byte[]{11});
            List<RenameCore.Entry> current=scan(root);
            List<PresetCore.Proposal> planned=AbsolutePathCore.preview(root,current,AbsolutePathCore.folderPrefix(root)+"([ac])\\.txt",root+"/moved/$1.txt",true);
            final List<RenameCore.Entry> failureSnapshot=current;
            fails(()->reopened.save(root,failureSnapshot,planned,"recovery test","",true,true,m->{
                if(m.startsWith("Moving to"))throw new RuntimeException("simulated failure");
            }),"failed placement causes recovery");
            check(Files.exists(a)&&Files.exists(c)&&!Files.exists(root.resolve("moved")),"failed placement restores originals");
            // Hard interruption: use an Error rather than Exception to bypass normal
            // rollback, then re-open the on-disk journal just like process death.
            final class SimulatedCrash extends Error {}
            current=scan(root);
            final List<RenameCore.Entry> crashSnapshot=current;
            final List<PresetCore.Proposal> crashPlan=AbsolutePathCore.preview(root,current,AbsolutePathCore.folderPrefix(root)+"([ac])\\.txt",root+"/moved/$1.txt",true);
            boolean crashed=false;
            try{reopened.save(root,crashSnapshot,crashPlan,"interruption test","",true,true,m->{
                if(m.startsWith("Moving to"))throw new SimulatedCrash();
            });}catch(SimulatedCrash expected){crashed=true;}
            check(crashed,"simulated interrupted operation");
            OperationHistory afterCrash=new OperationHistory(logs);
            OperationHistory.Batch pending=afterCrash.list().get(0);
            check(pending.status.equals("Interrupted"),"interrupted journal survives restart");
            fails(afterCrash::checkReady,"new saves blocked until recovery");
            afterCrash.recover(pending.id,m->{});
            check(Files.exists(a)&&Files.exists(c),"persistent recovery restores all originals");
            check(afterCrash.list().get(0).status.equals("Rolled back"),"recovery recorded durably");
            afterCrash.checkReady();
        }finally{
            try(java.util.stream.Stream<Path> stream=Files.walk(sandbox)){
                stream.sorted(Comparator.reverseOrder()).forEach(p->{try{Files.deleteIfExists(p);}catch(IOException ignored){}});
            }
        }
        System.out.println("PASS: "+n+" absolute path and operation history assertions");
    }
}
