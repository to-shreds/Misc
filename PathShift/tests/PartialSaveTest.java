import com.pathshift.app.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

public final class PartialSaveTest {
    static int n=0;
    static void check(boolean value,String message){n++;if(!value)throw new AssertionError(message);}
    static List<RenameCore.Entry> scan(Path root)throws IOException{
        return RenameCore.scan(root,new AtomicBoolean(false),null);
    }
    static void write(Path p,String value)throws IOException{
        Files.createDirectories(p.getParent());Files.write(p,value.getBytes(StandardCharsets.UTF_8));
    }
    static String content(Path p)throws IOException{
        return new String(Files.readAllBytes(p),StandardCharsets.UTF_8);
    }
    static PresetCore.Proposal prop(Path root,List<RenameCore.Entry> scan,String source,String target){
        RenameCore.Entry e=scan.stream().filter(x->x.path.equals(source)).findFirst().orElseThrow(AssertionError::new);
        return new PresetCore.Proposal(e,root.resolve(target));
    }
    static List<PresetCore.Proposal> approved(List<PresetCore.Proposal> proposals,PresetCore.Plan preview){
        Set<String> ready=new HashSet<>();
        for(PresetCore.Proposal p:preview.moves)ready.add(p.entry.path);
        List<PresetCore.Proposal> out=new ArrayList<>();
        for(PresetCore.Proposal p:proposals){
            PresetCore.Proposal copy=new PresetCore.Proposal(p.entry,p.target);
            copy.selected=ready.contains(p.entry.path);
            if(!copy.selected)copy.skipReason=p.selected?preview.itemErrors.get(p.entry.path):"Not selected";
            out.add(copy);
        }
        return out;
    }
    static OperationHistory.Row row(OperationHistory.Batch batch,String name){
        return batch.rows.stream().filter(r->r.from.getFileName().toString().equals(name)).findFirst().orElseThrow(AssertionError::new);
    }
    static List<String> ids(List<OperationHistory.Batch> list){
        List<String> out=new ArrayList<>();for(OperationHistory.Batch b:list)out.add(b.id);return out;
    }
    public static void main(String[] args)throws Exception{
        Path temp=Files.createTempDirectory("pathshift-partial-");
        try{
            Path root=Files.createDirectory(temp.resolve("source")),logs=temp.resolve("history");
            for(String name:Arrays.asList("a","b","c","d","e","f","g","h","j","k","manual"))
                write(root.resolve(name+".jpg"),name);
            write(root.resolve("occupied.jpg"),"existing");
            List<RenameCore.Entry> scan=scan(root);
            List<PresetCore.Proposal> props=new ArrayList<>();
            props.add(prop(root,scan,"a.jpg","new/a.jpg"));
            props.add(prop(root,scan,"b.jpg","duplicate.jpg"));
            props.add(prop(root,scan,"c.jpg","duplicate.jpg"));
            props.add(prop(root,scan,"d.jpg","occupied.jpg"));
            props.add(prop(root,scan,"e.jpg","d.jpg"));
            props.add(prop(root,scan,"f.jpg","g.jpg"));
            props.add(prop(root,scan,"g.jpg","f.jpg"));
            props.add(prop(root,scan,"h.jpg","bad/../h2.jpg"));
            props.add(prop(root,scan,"j.jpg","j2.jpg"));
            props.add(prop(root,scan,"k.jpg","k2.jpg"));
            PresetCore.Proposal manual=prop(root,scan,"manual.jpg","manual2.jpg");
            manual.selected=false;props.add(manual);
            PresetCore.Plan preview=AbsolutePathCore.partialPlan(root,scan,props,true);
            check(preview.moves.size()==5,"valid independent rows and swap remain available");
            check(preview.itemErrors.size()==5,"five problem rows identified");
            check(preview.itemErrors.containsKey("b.jpg")&&preview.itemErrors.containsKey("c.jpg"),"both duplicate targets skipped");
            check(preview.itemErrors.containsKey("d.jpg"),"existing destination skipped");
            check(preview.itemErrors.get("e.jpg").contains("depends on"),"dependent source skip propagated");
            check(preview.itemErrors.containsKey("h.jpg"),"unsafe path skipped");
            check(!Files.exists(root.resolve("new")),"preview is read-only");
            // The preview's blocked rows stay excluded, even if they later become valid.
            List<PresetCore.Proposal> allowed=approved(props,preview);
            Files.delete(root.resolve("occupied.jpg"));
            write(root.resolve("j2.jpg"),"new collision");
            write(root.resolve("k.jpg"),"changed length");
            write(root.resolve("unrelated.txt"),"new unrelated file");
            OperationHistory history=new OperationHistory(logs);
            OperationHistory.Batch one=history.savePartial(root,scan,allowed,"find","replace",true,true,m->{});
            check(one.selectedCount()==3&&one.skippedCount()==8,"late conflict/changed source skipped but three valid moves saved");
            check(content(root.resolve("new/a.jpg")).equals("a"),"valid file moved");
            check(content(root.resolve("f.jpg")).equals("g")&&content(root.resolve("g.jpg")).equals("f"),"linked swap succeeds");
            check(content(root.resolve("d.jpg")).equals("d")&&content(root.resolve("e.jpg")).equals("e"),"excluded dependency stays excluded");
            check(content(root.resolve("j2.jpg")).equals("new collision")&&content(root.resolve("j.jpg")).equals("j"),"new target collision not overwritten");
            check(content(root.resolve("k.jpg")).equals("changed length"),"modified source not moved");
            check(content(root.resolve("manual.jpg")).equals("manual"),"manual deselection retained");
            check(row(one,"b.jpg").skipReason.contains("destination"),"preview failure reason persisted");
            check(row(one,"j.jpg").skipReason.contains("exists"),"late collision reason persisted");
            check(row(one,"k.jpg").skipReason.contains("changed"),"late source change reason persisted");
            OperationHistory reopened=new OperationHistory(logs);
            OperationHistory.Batch logged=reopened.list().get(0);
            check(logged.selectedCount()==3&&logged.skippedCount()==8&&row(logged,"manual.jpg").skipReason.equals("Not selected"),"history round-trip retains skip counts and reasons");
            ByteArrayOutputStream output=new ByteArrayOutputStream();reopened.export(output);
            check(new String(output.toByteArray(),StandardCharsets.UTF_8).contains("\"skipReason\""),"JSON includes explicit skip reasons");
            check(reopened.undo(ids(reopened.undoThrough(one.id)),m->{})==3,"undo reverses only successful changes");
            check(content(root.resolve("a.jpg")).equals("a")&&content(root.resolve("f.jpg")).equals("f")&&content(root.resolve("g.jpg")).equals("g"),"undo restores independent and linked files");
            check(!Files.exists(root.resolve("new")),"undo removes newly created empty folder");
            check(content(root.resolve("j2.jpg")).equals("new collision"),"undo preserves unrelated blocking file");

            // A real error arising during placement, after staging, must restore
            // the entire dependent component, leave the blocker intact, and
            // proceed to the next independent component.
            write(root.resolve("chain1.jpg"),"one");write(root.resolve("chain2.jpg"),"two");
            write(root.resolve("independent.jpg"),"independent");
            scan=scan(root);
            List<PresetCore.Proposal> chain=Arrays.asList(
                prop(root,scan,"chain1.jpg","chain2.jpg"),
                prop(root,scan,"chain2.jpg","chain-end.jpg"),
                prop(root,scan,"independent.jpg","done/independent.jpg"));
            PresetCore.Plan chainPreview=AbsolutePathCore.partialPlan(root,scan,chain,true);
            check(chainPreview.moves.size()==3,"dependency chain and independent file valid");
            final AtomicBoolean injected=new AtomicBoolean();
            OperationHistory.Batch two=reopened.savePartial(root,scan,approved(chain,chainPreview),
                "chain","target",true,true,msg->{
                    if(msg.equals("Moving to "+root.resolve("chain-end.jpg"))&&injected.compareAndSet(false,true))
                        try{write(root.resolve("chain-end.jpg"),"runtime blocker");}
                        catch(IOException e){throw new UncheckedIOException(e);}
                });
            check(injected.get(),"injected collision during physical placement");
            check(two.selectedCount()==1&&two.skippedCount()==2,"runtime failure skips linked component only");
            check(content(root.resolve("chain1.jpg")).equals("one")&&content(root.resolve("chain2.jpg")).equals("two"),"staged linked files restored after failure");
            check(content(root.resolve("chain-end.jpg")).equals("runtime blocker"),"runtime blocker preserved");
            check(content(root.resolve("done/independent.jpg")).equals("independent"),"later independent file still moved");
            check(row(reopened.list().get(0),"chain1.jpg").skipReason.contains("Linked moves skipped"),"runtime skip persisted");
            check(reopened.undo(ids(reopened.undoThrough(two.id)),m->{})==1,"undo skips restored failed component");
            check(content(root.resolve("independent.jpg")).equals("independent"),"independent source restored");

            // All rows becoming blocked is a recorded zero-change result, not
            // an undoable operation and not an unreported failure.
            scan=scan(root);
            List<PresetCore.Proposal> zero=Arrays.asList(prop(root,scan,"chain1.jpg","zero.jpg"));
            PresetCore.Plan zeroPreview=AbsolutePathCore.partialPlan(root,scan,zero,true);
            write(root.resolve("zero.jpg"),"occupied");
            OperationHistory.Batch empty=reopened.savePartial(root,scan,approved(zero,zeroPreview),"zero","",true,true,m->{});
            check(empty.selectedCount()==0&&empty.skippedCount()==1,"zero valid rows logged without mutation");
            boolean unavailable=false;try{reopened.undoThrough(empty.id);}catch(IOException expected){unavailable=true;}
            check(unavailable,"zero-change operation not undoable");

            // Interrupted partial save: one completed group has to remain
            // recoverable even when a later independent group is interrupted.
            write(root.resolve("crash1.jpg"),"crash one");write(root.resolve("crash2.jpg"),"crash two");
            scan=scan(root);
            List<PresetCore.Proposal> crash=Arrays.asList(prop(root,scan,"crash1.jpg","crash1-new.jpg"),
                prop(root,scan,"crash2.jpg","crash2-new.jpg"));
            PresetCore.Plan crashPreview=AbsolutePathCore.partialPlan(root,scan,crash,true);
            final class SimulatedCrash extends Error {}
            boolean interrupted=false;
            try{reopened.savePartial(root,scan,approved(crash,crashPreview),"crash","",true,true,msg->{
                if(msg.equals("Preparing "+root.resolve("crash2.jpg")))throw new SimulatedCrash();
            });}catch(SimulatedCrash expected){interrupted=true;}
            check(interrupted&&Files.exists(root.resolve("crash1-new.jpg")),"first component completed before simulated process death");
            OperationHistory afterCrash=new OperationHistory(logs);
            OperationHistory.Batch pending=afterCrash.list().get(0);
            check(pending.status.equals("Interrupted"),"interrupted partial save durable");
            afterCrash.recover(pending.id,m->{});
            check(content(root.resolve("crash1.jpg")).equals("crash one")&&content(root.resolve("crash2.jpg")).equals("crash two"),"recovery restores all moved components");
            check(!Files.exists(root.resolve("crash1-new.jpg")),"recovery removes moved path");
            afterCrash.checkReady();
            // Large plan: one collision among a thousand rows cannot disable
            // the other 999. Planning alone does not mutate a single file.
            Path bulk=Files.createDirectory(temp.resolve("bulk"));
            for(int i=0;i<1000;i++)write(bulk.resolve("file"+i+".jpg"),"data");
            write(bulk.resolve("target500.jpg"),"blocker");
            List<RenameCore.Entry> bulkScan=scan(bulk);
            List<PresetCore.Proposal> many=AbsolutePathCore.preview(bulk,bulkScan,
                AbsolutePathCore.folderPrefix(bulk)+"file([0-9]+)\\.jpg",bulk+"/target$1.jpg",true);
            PresetCore.Plan manyPlan=AbsolutePathCore.partialPlan(bulk,bulkScan,many,true);
            check(manyPlan.moves.size()==999&&manyPlan.itemErrors.size()==1,"999 valid moves survive one conflict among 1000");
            check(Files.exists(bulk.resolve("file0.jpg"))&&!Files.exists(bulk.resolve("target0.jpg")),"large preview never writes");
        }finally{
            try(java.util.stream.Stream<Path> stream=Files.walk(temp)){
                stream.sorted(Comparator.reverseOrder()).forEach(p->{try{Files.deleteIfExists(p);}catch(IOException ignored){}});
            }
        }
        System.out.println("PASS: "+n+" partial-save assertions");
    }
}
