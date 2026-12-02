import com.pathshift.app.RenameCore;
import com.pathshift.app.PresetCore;
import com.pathshift.app.PresetCommit;
import com.pathshift.app.SimpleRenameCore;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Comparator;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

public final class SimpleRenameCoreTest {
    static int tests;
    static void ok(boolean value, String message) { tests++; if (!value) throw new AssertionError(message); }
    static void error(RunnableWithIo r, String message) throws Exception {
        boolean failed=false;
        try { r.run(); } catch (IOException expected) { failed=true; }
        ok(failed, message);
    }
    interface RunnableWithIo { void run() throws Exception; }
    static List<RenameCore.Entry> scan(Path root) throws IOException {
        return RenameCore.scan(root,new AtomicBoolean(false),null);
    }
    public static void main(String[] args) throws Exception {
        Path sandbox=Files.createTempDirectory("pathshift-simple-");
        try {
            Path root=Files.createDirectories(sandbox.resolve("Temp"));
            Path dest=Files.createDirectories(root.resolve("FB/Mag"));
            Files.createDirectories(root.resolve("a/deep"));
            Files.createDirectories(root.resolve("b"));
            Files.write(root.resolve("a/deep/photo__MAG__001.jpg"),new byte[]{1,2});
            Files.write(root.resolve("b/photo__sun__002.jpg"),new byte[]{3});
            Files.write(dest.resolve("already.jpg"),new byte[]{4});
            Files.write(root.resolve("b/unmatched.txt"),new byte[]{5});
            List<RenameCore.Entry> entries=scan(root);
            String prefix=Pattern.quote(root.toString().replace('\\','/'));
            // No filename/full-path mode: regex sees the FULL absolute path, always.
            String regex="^"+prefix+"/(?:[^/]+/)*([^/]*__([A-Za-z]+)__[^/]*)$";
            String replacement=root.resolve("FB").toString().replace('\\','/')+"/$2/$1";
            List<PresetCore.Proposal> props=SimpleRenameCore.preview(root,entries,regex,replacement,true);
            ok(props.size()==2,"two absolute-path regex matches with captures");
            ok(props.stream().anyMatch(p->p.target.equals(root.resolve("FB/MAG/photo__MAG__001.jpg"))),
                "capture can alter folder and keep original filename");
            ok(props.stream().anyMatch(p->p.target.equals(root.resolve("FB/sun/photo__sun__002.jpg"))),
                "second capture maps to different folder");
            ok(Files.exists(root.resolve("a/deep/photo__MAG__001.jpg")),"preview makes no disk changes");
            ok(!Files.exists(root.resolve("FB/sun")),"preview does not create folder");
            PresetCore.Plan plan=SimpleRenameCore.plan(root,entries,props);
            ok(plan.okay(),"destination plan valid");
            PresetCommit.commit(root,entries,plan,msg->{});
            ok(Files.exists(root.resolve("FB/MAG/photo__MAG__001.jpg")),"moves file on Save");
            ok(Files.exists(root.resolve("FB/sun/photo__sun__002.jpg")),"creates folder on Save");
            ok(Files.exists(dest.resolve("already.jpg")),"unmatched destination files untouched");
            ok(Files.exists(root.resolve("b/unmatched.txt")),"unmatched source files untouched");
            ok(!Files.exists(root.resolve("a/deep/photo__MAG__001.jpg")),"original moved");
            ok(Files.readAllBytes(root.resolve("FB/MAG/photo__MAG__001.jpg")).length==2,"file bytes preserved");

            // Searching simple text matches full paths without requiring a path prefix.
            entries=scan(root);
            props=SimpleRenameCore.preview(root,entries,"UNMATCHED","found",true);
            ok(props.size()==1,"ignore case defaults supported");
            ok(props.get(0).target.getFileName().toString().equals("found.txt"),"substring replacement retains path");
            props=SimpleRenameCore.preview(root,entries,"UNMATCHED","found",false);
            ok(props.isEmpty(),"case sensitive option works");
            props=SimpleRenameCore.preview(root,entries,"\\.jpg$",".jpeg",true);
            ok(props.size()==3,"extension replace works across nested files");
            ok(props.stream().allMatch(p->p.target.getFileName().toString().endsWith(".jpeg")),
                "extension replace retains parent folders");

            final List<RenameCore.Entry> stable=scan(root);
            error(()->SimpleRenameCore.preview(root,stable,"[","x",true),"invalid regex rejected");
            error(()->SimpleRenameCore.preview(root,stable,"jpg","$3",true),"unknown capture rejected");
            error(()->SimpleRenameCore.preview(root,stable,"jpg","../foo",true),"unsafe relative replacement rejected");
            error(()->SimpleRenameCore.preview(root,stable,"jpg","bad/../name",true),
                "path traversal in replacement rejected");
            error(()->SimpleRenameCore.preview(root,stable,"jpg","another:thing",true),
                "invalid filename part in replacement rejected");
            error(()->SimpleRenameCore.preview(root,stable,"","hi",true),"blank regex rejected");
            error(()->SimpleRenameCore.validateDestination(root,Paths.get("relative/file.jpg")),
                "relative final path rejected");
            error(()->SimpleRenameCore.validateDestination(root,Paths.get("/proc/other_volume/abc.jpg")),
                "cross-volume or unreachable destination rejected");

            // Two sources sharing a destination must be blocked, never overwritten.
            Files.write(root.resolve("b/AA.txt"),new byte[]{6});
            Files.write(root.resolve("b/aa.txt"),new byte[]{7});
            entries=scan(root);
            props=SimpleRenameCore.preview(root,entries,"/b/(AA|aa)\\.txt$","/b/one.txt",true);
            ok(props.size()==2,"collision candidates both included");
            plan=SimpleRenameCore.plan(root,entries,props);
            ok(!plan.okay(),"duplicate destination blocks Save");
            ok(plan.conflicts.size()==1,"collision grouped clearly");
            ok(Files.exists(root.resolve("b/AA.txt")) && Files.exists(root.resolve("b/aa.txt")),
                "preview collisions leave sources untouched");

            // Changing source metadata between preview and Save must abort.
            entries=scan(root);
            props=SimpleRenameCore.preview(root,entries,"unmatched","modified",true);
            plan=SimpleRenameCore.plan(root,entries,props);
            Files.write(root.resolve("b/unmatched.txt"),new byte[]{9,10,11,12});
            PresetCore.Plan stale=plan;
            List<RenameCore.Entry> old=entries;
            error(()->PresetCommit.commit(root,old,stale,msg->{}),"stale snapshot rejected");
            ok(Files.exists(root.resolve("b/unmatched.txt")),"source stays after failed preflight");
        } finally {
            Files.walk(sandbox).sorted(Comparator.reverseOrder()).forEach(p->{try{Files.deleteIfExists(p);}catch(IOException ignored){}});
        }
        System.out.println("PASS: "+tests+" simple full-path regex assertions");
    }
}
