import com.pathshift.app.RenameCore;
import com.pathshift.app.PresetCore;
import com.pathshift.app.PresetCommit;
import com.pathshift.app.BatchCommit;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.io.IOException;

public final class PresetCoreTest {
    private static int assertions=0;
    static void ok(boolean condition,String label) { assertions++;if(!condition)throw new AssertionError(label); }
    static void eq(Object a,Object b,String label) {ok(Objects.equals(a,b),label+" expected:"+a+" actual:"+b);}
    static RenameCore.Entry file(String path){return new RenameCore.Entry(path,false,4,1);}
    static RenameCore.Entry dir(String path){return new RenameCore.Entry(path,true,0,1);}
    public static void main(String[] args) throws Exception {
        List<RenameCore.Entry> fixture=Arrays.asList(dir("sub"), file("A.jpg"),file("B.PNG"),
            file("sub/A.jpg"),file("noextension"),file("Image One.jpg"),file("Another Mag.jpg"));
        Path virtual = Paths.get(System.getProperty("java.io.tmpdir"));
        // We use real folders for all presets because each preview verifies accessible roots.
        Path sandbox=Files.createTempDirectory("pathshift-presets-");
        ok(PresetCore.sameVolume(sandbox,sandbox),"same filesystem check works on JVM");
        ok(PresetCore.sameVolume(Paths.get("/storage/emulated/0/DCIM"), Paths.get("/storage/emulated/0/Download")),
            "Android shared-storage mount recognized without getFileStore");
        ok(!PresetCore.sameVolume(Paths.get("/storage/emulated/0/DCIM"), Paths.get("/storage/AB12-CD34/DCIM")),
            "Android internal-to-SD move blocked without reading data");
        ok(PresetCore.sameVolume(Paths.get("/storage/AB12-CD34/A"), Paths.get("/storage/AB12-CD34/B")),
            "same SD card paths recognized");
        try {
            Path source=Files.createDirectory(sandbox.resolve("Source"));
            Path destination=Files.createDirectory(sandbox.resolve("Destination"));
            Files.createDirectory(source.resolve("sub"));
            Files.write(source.resolve("A.jpg"), new byte[]{1,2,3});
            Files.write(source.resolve("B.PNG"), new byte[]{4,5,6});
            Files.write(source.resolve("sub/A.jpg"), new byte[]{7,8,9});
            Files.write(source.resolve("noextension"), new byte[]{1});
            Files.write(source.resolve("Image One.jpg"), new byte[]{1});
            Files.write(source.resolve("Another Mag.jpg"), new byte[]{1});
            List<RenameCore.Entry> scan=RenameCore.scan(source,new AtomicBoolean(false),null);
            PresetCore.Settings s=new PresetCore.Settings();
            s.destinationParent=destination;
            s.newFolder="Mag";
            s.filter="Another Mag";
            List<PresetCore.Proposal> matches=PresetCore.preview(source,scan,s);
            eq(1,matches.size(),"literal filter");
            eq("Another Mag.jpg",matches.get(0).target.getFileName().toString(),"keep whole filename");
            ok(!Files.exists(destination.resolve("Mag")),"Preview did not make new folder");
            PresetCore.Plan plan=PresetCore.plan(source,scan,matches);
            ok(plan.okay(),"Move proposal valid");
            eq(1,plan.moves.size(),"one file changed");
            PresetCommit.commit(source,scan,plan,msg->{});
            ok(Files.exists(destination.resolve("Mag/Another Mag.jpg")),"moved outside selected root");
            ok(!Files.exists(source.resolve("Another Mag.jpg")),"old filename removed");
            eq(1,Files.readAllBytes(destination.resolve("Mag/Another Mag.jpg")).length,"file bytes preserved");

            scan=RenameCore.scan(source,new AtomicBoolean(false),null);
            s.filter="";
            s.newFolder="Collection";
            s.recursive=true;
            s.preserveSubfolders=true;
            matches=PresetCore.preview(source,scan,s);
            eq(5,matches.size(),"all remaining files recursively");
            ok(matches.stream().anyMatch(p->p.target.toString().endsWith("Collection/sub/A.jpg")),
                "nested source structure preserved");
            plan=PresetCore.plan(source,scan,matches);
            ok(plan.okay(),"recursive move valid");
            PresetCommit.commit(source,scan,plan,msg->{});
            ok(Files.exists(destination.resolve("Collection/sub/A.jpg")),"nested moved file exists");
            ok(Files.isDirectory(source.resolve("sub")),"original empty subfolder remains");
            ok(!Files.exists(destination.resolve("Collection/sub/sub/A.jpg")),"no duplicated nesting");

            // Reload source fixture for names-only recipes, using tests only to write data.
            Files.write(source.resolve("Foo Bar.JpG"),new byte[]{1});
            Files.write(source.resolve("FILENAME.png"),new byte[]{2});
            Files.write(source.resolve("abc.txt"),new byte[]{3});
            scan=RenameCore.scan(source,new AtomicBoolean(false),null);
            s=new PresetCore.Settings();
            s.kind=PresetCore.Kind.PREFIX;
            s.text="Hi_";
            matches=PresetCore.preview(source,scan,s);
            ok(matches.stream().anyMatch(p->p.target.toString().endsWith("Hi_abc.txt")),"prefix");
            s.kind=PresetCore.Kind.SUFFIX;
            s.text="_done";
            matches=PresetCore.preview(source,scan,s);
            ok(matches.stream().anyMatch(p->p.target.toString().endsWith("abc_done.txt")),"suffix before extension");
            s.kind=PresetCore.Kind.NUMBER;
            s.startNumber=7;
            s.numberDigits=4;
            matches=PresetCore.preview(source,scan,s);
            ok(matches.get(0).target.getFileName().toString().startsWith("0007_"),"sequence prefix");
            s.kind=PresetCore.Kind.REPLACE_TEXT;
            s.text="foo";s.replacement="wow";
            matches=PresetCore.preview(source,scan,s);
            ok(matches.stream().anyMatch(p->p.target.getFileName().toString().equals("wow Bar.JpG")),
                "literal replacement defaults ignore case");
            s.kind=PresetCore.Kind.CLEAN_SPACES;
            matches=PresetCore.preview(source,scan,s);
            ok(matches.stream().anyMatch(p->p.target.toString().endsWith("Foo_Bar.JpG")),"space cleanup");
            s.kind=PresetCore.Kind.LOWERCASE;
            matches=PresetCore.preview(source,scan,s);
            plan=PresetCore.plan(source,scan,matches);
            ok(plan.okay(),"case-only rename is allowed after staging");
            s.kind=PresetCore.Kind.SORT_EXTENSION;
            s.destinationParent=destination;
            s.newFolder="ByType";
            matches=PresetCore.preview(source,scan,s);
            ok(matches.stream().anyMatch(p->p.target.toString().endsWith("ByType/JPG/Foo Bar.JpG")),
                "sort extension, case normalized");
            plan=PresetCore.plan(source,scan,matches);
            ok(plan.okay(),"sort extension valid");
            Files.createDirectories(destination.resolve("ByType"));
            boolean rejected=false;
            try { PresetCore.preview(source,scan,s); }catch(IOException expected){rejected=true;}
            ok(rejected,"existing new output folder rejected");
            Files.delete(destination.resolve("ByType"));

            // Flatten duplicate names from two subfolders and offer auto-numbering.
            Files.createDirectories(source.resolve("other"));
            Files.write(source.resolve("other/A.jpg"),new byte[]{1});
            Files.write(source.resolve("sub/A.jpg"),new byte[]{1});
            scan=RenameCore.scan(source,new AtomicBoolean(false),null);
            s.kind=PresetCore.Kind.MOVE_NEW;s.destinationParent=destination;s.newFolder="Flat";
            s.recursive=true;s.preserveSubfolders=false;
            matches=PresetCore.preview(source,scan,s);
            plan=PresetCore.plan(source,scan,matches);
            ok(!plan.okay(),"flatten duplicate names blocked");
            eq(1,plan.conflicts.size(),"collisions grouped in one destination");
            int repaired=PresetCore.numberConflicts(source,scan,matches);
            eq(1,repaired,"auto-number one duplicate");
            plan=PresetCore.plan(source,scan,matches);
            ok(plan.okay(),"auto-number resolves conflicts");
            ok(matches.stream().anyMatch(p->p.target.toString().endsWith("A (2).jpg")),"numbered suffix before extension");

            // Existing destination on unscanned external folder must block Save.
            Files.createDirectory(destination.resolve("Flat"));
            Files.write(destination.resolve("Flat/abc.txt"),new byte[]{9});
            plan=PresetCore.plan(source,scan,matches);
            ok(!plan.okay(),"existing unscanned destination blocks");
            Files.delete(destination.resolve("Flat/abc.txt"));
            Files.delete(destination.resolve("Flat"));

            // Reject a stale preview before any move is attempted.
            plan=PresetCore.plan(source,scan,matches);
            Files.write(source.resolve("abc.txt"),new byte[]{1,2,3,4,5});
            rejected=false;
            try {PresetCommit.commit(source,scan,plan,msg->{});}catch(IOException expected){rejected=true;}
            ok(rejected,"changed source content metadata invalidates preview");
            ok(Files.exists(source.resolve("abc.txt")),"stale check leaves source in place");
            ok(!Files.exists(destination.resolve("Flat")),"stale check does not create destination");

            // Test template variables and absolute match vs whole file destination semantics.
            List<RenameCore.Entry> e=Arrays.asList(file("FaceBatch/photo_mag_005.jpg"),dir("FaceBatch"));
            RenameCore.Options opt=new RenameCore.Options();
            opt.destinationTemplate=true;
            List<RenameCore.Candidate> c=RenameCore.preview(e,"mag","Mag/${filename}",opt);
            eq(1,c.size(),"destination template matches partial filename");
            eq("FaceBatch/Mag/photo_mag_005.jpg",c.get(0).requestedTarget,"preserves full filename");
            c=RenameCore.preview(e,"(mag)","${basename}_$1.${ext}",opt);
            eq("FaceBatch/photo_mag_005_mag.jpg",c.get(0).requestedTarget,"basename, capture, extension");
            opt.fullPath=true;
            c=RenameCore.preview(e,"mag","Restored/${path}",opt);
            eq("Restored/FaceBatch/photo_mag_005.jpg",c.get(0).requestedTarget,"full relative path token");
            opt.destinationTemplate=false;
            opt.fullPath=false;
            c=RenameCore.preview(e,"mag","xx_${filename}",opt);
            eq("FaceBatch/photo_xx_photo_mag_005.jpg_005.jpg",c.get(0).requestedTarget,
                "standard replace only substitutes the matched portion");
            e=Arrays.asList(file("A.txt"),file("B.txt"));
            c=RenameCore.preview(e,"[AB]","D",opt);
            RenameCore.Plan ren=RenameCore.plan(e,c);
            eq(1,ren.duplicateDestinations.size(),"Rename groups duplicate destinations");
            int num=RenameCore.numberDuplicateFiles(e,c);
            eq(1,num,"Rename auto-number suffix for duplicate");
            ren=RenameCore.plan(e,c);
            ok(ren.okay(),"Rename auto-number leaves valid plan");

            // Capture-group sorting: flatten hundreds of nested source folders into a few
            // existing or new top-level destination categories, without renaming files.
            Path groupInput=Files.createDirectory(sandbox.resolve("Regex Input"));
            Path groupDest=Files.createDirectory(sandbox.resolve("Category Output"));
            Files.createDirectories(groupInput.resolve("2024/deep"));
            Files.createDirectories(groupInput.resolve("2025/another"));
            Files.createDirectory(groupDest.resolve("Mag"));
            Files.createDirectory(groupDest.resolve("sun"));
            Files.write(groupInput.resolve("2024/deep/pic__mag__001.jpg"),new byte[]{1,2});
            Files.write(groupInput.resolve("2025/another/shot__SUN__002.jpg"),new byte[]{3});
            Files.write(groupInput.resolve("2025/another/scan__new__003.jpg"),new byte[]{4});
            Files.write(groupInput.resolve("2024/deep/unmatched.jpg"),new byte[]{5});
            PresetCore.Settings category=new PresetCore.Settings();
            category.kind=PresetCore.Kind.SORT_REGEX_GROUP;
            category.destinationParent=groupDest;
            category.filter="__([A-Za-z]+)__";
            category.ignoreCase=true;
            category.recursive=true;
            category.preserveSubfolders=false;
            category.createMissingCategories=true;
            List<RenameCore.Entry> categoryScan=RenameCore.scan(groupInput,new AtomicBoolean(false),null);
            List<PresetCore.Proposal> categoryMoves=PresetCore.preview(groupInput,categoryScan,category);
            eq(3,categoryMoves.size(),"three source files matched group regex; nonmatches skipped");
            ok(categoryMoves.stream().anyMatch(p->p.target.equals(groupDest.resolve("Mag/pic__mag__001.jpg"))),
                "existing case-insensitive Mag category reused without changing source filename");
            ok(categoryMoves.stream().anyMatch(p->p.target.equals(groupDest.resolve("sun/shot__SUN__002.jpg"))),
                "existing lowercase folder reused for uppercase capture");
            ok(categoryMoves.stream().anyMatch(p->p.target.equals(groupDest.resolve("new/scan__new__003.jpg"))),
                "new category folder proposal resolved from capture group");
            ok(!Files.exists(groupDest.resolve("new")),"preview does not create category folders");
            ok(Files.exists(groupInput.resolve("2024/deep/pic__mag__001.jpg")),"preview does not move originals");
            PresetCore.Plan groupPlan=PresetCore.plan(groupInput,categoryScan,categoryMoves);
            ok(groupPlan.okay(),"existing category and new category destinations pass validation");
            PresetCommit.commit(groupInput,categoryScan,groupPlan,msg->{});
            ok(Files.exists(groupDest.resolve("Mag/pic__mag__001.jpg")),"Mag file moved after Save");
            ok(Files.exists(groupDest.resolve("sun/shot__SUN__002.jpg")),"Sun file moved after Save");
            ok(Files.exists(groupDest.resolve("new/scan__new__003.jpg")),"missing category created on Save");
            ok(Files.exists(groupInput.resolve("2024/deep/unmatched.jpg")),"unmatched file remains in original folder");
            ok(!Files.exists(groupInput.resolve("2024/deep/pic__mag__001.jpg")),"original file removed only on Save");
            eq(2,Files.readAllBytes(groupDest.resolve("Mag/pic__mag__001.jpg")).length,
                "file bytes preserved by in-volume metadata move");

            Files.write(groupInput.resolve("2024/deep/stray__mystery__004.jpg"),new byte[]{6});
            categoryScan=RenameCore.scan(groupInput,new AtomicBoolean(false),null);
            category.createMissingCategories=false;
            boolean badGroup=false;
            try{PresetCore.preview(groupInput,categoryScan,category);}catch(IOException expected){badGroup=true;}
            ok(badGroup,"existing-folders-only mode rejects missing category explicitly");
            category.createMissingCategories=true;
            category.filter="stray"; // no (...)
            badGroup=false;
            try{PresetCore.preview(groupInput,categoryScan,category);}catch(IOException expected){badGroup=true;}
            ok(badGroup,"missing capture group rejected with actionable error");
            category.filter="__([)__"; // invalid regex
            badGroup=false;
            try{PresetCore.preview(groupInput,categoryScan,category);}catch(IOException expected){badGroup=true;}
            ok(badGroup,"invalid regex produces preview error before Save");
            category.filter="__([A-Za-z]+)__";
            category.preserveSubfolders=true;
            categoryMoves=PresetCore.preview(groupInput,categoryScan,category);
            ok(categoryMoves.stream().anyMatch(p->p.target.equals(
                groupDest.resolve("mystery/2024/deep/stray__mystery__004.jpg"))),
                "optional preservation of nested source structure inside category");
            category.preserveSubfolders=false;
            Files.write(groupInput.resolve("2025/another/file__..__005.jpg"),new byte[]{7});
            category.filter="__([^_]+)__";
            categoryScan=RenameCore.scan(groupInput,new AtomicBoolean(false),null);
            badGroup=false;
            try{PresetCore.preview(groupInput,categoryScan,category);}catch(IOException expected){badGroup=true;}
            ok(badGroup,"unsafe category captured as .. is rejected");
            Files.delete(groupInput.resolve("2025/another/file__..__005.jpg"));

            // Two identically named files in different subfolders both map to Mag.
            Files.write(groupInput.resolve("2024/deep/shared__mag__006.jpg"),new byte[]{1});
            Files.write(groupInput.resolve("2025/another/shared__mag__006.jpg"),new byte[]{2});
            category.filter="__([A-Za-z]+)__";
            categoryScan=RenameCore.scan(groupInput,new AtomicBoolean(false),null);
            categoryMoves=PresetCore.preview(groupInput,categoryScan,category);
            groupPlan=PresetCore.plan(groupInput,categoryScan,categoryMoves);
            ok(!groupPlan.okay(),"flattened duplicate category destination blocks Save");
            eq(1,groupPlan.conflicts.size(),"collision grouped by actual destination");
            int groupRenamed=PresetCore.numberConflicts(groupInput,categoryScan,categoryMoves);
            eq(1,groupRenamed,"numbering fixes one of the collided category filenames");
            groupPlan=PresetCore.plan(groupInput,categoryScan,categoryMoves);
            ok(groupPlan.okay(),"category plan valid after user-approved numbering");
            ok(categoryMoves.stream().anyMatch(p->p.target.getFileName().toString().equals(
                "shared__mag__006 (2).jpg")),"numeric conflict suffix preserves extension");

            // Differently cased categories with no existing folder must converge on
            // one planned category root, not create separate Cloud/cloud folders.
            Files.write(groupInput.resolve("2024/deep/one__CLOUD__030.jpg"),new byte[]{1});
            Files.write(groupInput.resolve("2025/another/two__cloud__031.jpg"),new byte[]{2});
            categoryScan=RenameCore.scan(groupInput,new AtomicBoolean(false),null);
            categoryMoves=PresetCore.preview(groupInput,categoryScan,category);
            Path firstCloud=null,secondCloud=null;
            for(PresetCore.Proposal p:categoryMoves){
                if(p.entry.path.endsWith("one__CLOUD__030.jpg"))firstCloud=p.target.getParent();
                if(p.entry.path.endsWith("two__cloud__031.jpg"))secondCloud=p.target.getParent();
            }
            ok(firstCloud!=null && firstCloud.equals(secondCloud),
                "captured category case variants share one new folder");
            ok(!Files.exists(firstCloud),"new shared category not created before Save");

            // The destination FB is nested inside the selected source Temp. Its
            // existing matching files must NOT be included in the sort.
            Path tempRoot=Files.createDirectory(sandbox.resolve("Temp"));
            Path nestedOutput=Files.createDirectories(tempRoot.resolve("FB/Mag")).getParent();
            Files.createDirectories(tempRoot.resolve("Year1/deep"));
            Files.createDirectories(tempRoot.resolve("Year2"));
            Files.write(tempRoot.resolve("Year1/deep/photo__mag__001.jpg"),new byte[]{11,12});
            Files.write(tempRoot.resolve("Year2/shot__sun__002.jpg"),new byte[]{13});
            Files.write(tempRoot.resolve("Year2/unmatched.jpg"),new byte[]{14});
            Files.write(tempRoot.resolve("FB/Mag/old__mag__099.jpg"),new byte[]{15,16,17});
            PresetCore.Settings nestedCategory=new PresetCore.Settings();
            nestedCategory.kind=PresetCore.Kind.SORT_REGEX_GROUP;
            nestedCategory.destinationParent=nestedOutput;
            nestedCategory.filter="__([A-Za-z]+)__";
            nestedCategory.ignoreCase=true;
            nestedCategory.recursive=true;
            nestedCategory.preserveSubfolders=false;
            nestedCategory.createMissingCategories=true;
            List<RenameCore.Entry> nestedScan=RenameCore.scan(tempRoot,new AtomicBoolean(false),null);
            List<PresetCore.Proposal> nestedMoves=PresetCore.preview(tempRoot,nestedScan,nestedCategory);
            eq(2,nestedMoves.size(),"nested destination existing matching files excluded");
            ok(nestedMoves.stream().noneMatch(p->p.entry.path.startsWith("FB/")),
                "existing destination files are not processed again");
            ok(nestedMoves.stream().anyMatch(p->p.target.equals(nestedOutput.resolve("Mag/photo__mag__001.jpg"))),
                "existing category folder inside source selected");
            ok(nestedMoves.stream().anyMatch(p->p.target.equals(nestedOutput.resolve("sun/shot__sun__002.jpg"))),
                "missing category folder inside source selected");
            ok(Files.exists(tempRoot.resolve("Year1/deep/photo__mag__001.jpg")),
                "nested preview does not move source file");
            ok(Files.exists(nestedOutput.resolve("Mag/old__mag__099.jpg")),
                "nested preview preserves existing destination file");
            ok(!Files.exists(nestedOutput.resolve("sun")),
                "nested preview does not create missing category");
            PresetCore.Plan nestedPlan=PresetCore.plan(tempRoot,nestedScan,nestedMoves);
            ok(nestedPlan.okay(),"nested destination move plan valid");
            PresetCommit.commit(tempRoot,nestedScan,nestedPlan,msg->{});
            ok(Files.exists(nestedOutput.resolve("Mag/photo__mag__001.jpg")),
                "existing Mag destination receives file after Save");
            ok(Files.exists(nestedOutput.resolve("sun/shot__sun__002.jpg")),
                "missing sun folder created after Save");
            ok(Files.exists(nestedOutput.resolve("Mag/old__mag__099.jpg")),
                "existing sorted file untouched after Save");
            ok(Files.exists(tempRoot.resolve("Year2/unmatched.jpg")),
                "unmatched file untouched after Save");
            ok(!Files.exists(tempRoot.resolve("Year1/deep/photo__mag__001.jpg")),
                "original file absent after Save");
            nestedScan=RenameCore.scan(tempRoot,new AtomicBoolean(false),null);
            nestedMoves=PresetCore.preview(tempRoot,nestedScan,nestedCategory);
            eq(0,nestedMoves.size(),"repeating preset never reprocesses destination contents");

            // A collision with an existing file in FB must block the operation.
            Files.write(tempRoot.resolve("Year1/deep/collision__mag__003.jpg"),new byte[]{9});
            Files.write(nestedOutput.resolve("Mag/collision__mag__003.jpg"),new byte[]{8});
            nestedScan=RenameCore.scan(tempRoot,new AtomicBoolean(false),null);
            nestedMoves=PresetCore.preview(tempRoot,nestedScan,nestedCategory);
            nestedPlan=PresetCore.plan(tempRoot,nestedScan,nestedMoves);
            ok(!nestedPlan.okay(),"existing file in nested destination blocks Save");
            ok(Files.exists(tempRoot.resolve("Year1/deep/collision__mag__003.jpg")),
                "invalid plan does not move colliding source file");

            // Source and destination cannot be the exact same root.
            nestedCategory.destinationParent=tempRoot;
            boolean sameRootRejected=false;
            try{PresetCore.preview(tempRoot,nestedScan,nestedCategory);}
            catch(IOException expected){sameRootRejected=true;}
            ok(sameRootRejected,"same source and destination parent rejected");
            nestedCategory.destinationParent=nestedOutput;

            // Segment-aware paths: FB2 must not be excluded with FB.
            Files.createDirectory(tempRoot.resolve("FB2"));
            Files.write(tempRoot.resolve("FB2/other__sun__004.jpg"),new byte[]{10});
            nestedScan=RenameCore.scan(tempRoot,new AtomicBoolean(false),null);
            nestedMoves=PresetCore.preview(tempRoot,nestedScan,nestedCategory);
            ok(nestedMoves.stream().anyMatch(p->p.entry.path.startsWith("FB2/")),
                "sibling FB2 remains sortable when FB is destination");

            // A destination nested under the source is supported, but identical roots are not.
            category.destinationParent=groupInput.resolve("2024");
            badGroup=false;
            try{PresetCore.preview(groupInput,categoryScan,category);}catch(IOException expected){badGroup=true;}
            ok(!badGroup,"destination nested inside the source is supported");
            category.destinationParent=groupDest;
            category.filterFullPath=true;
            category.filter="^(2024)/deep/";
            categoryMoves=PresetCore.preview(groupInput,categoryScan,category);
            ok(categoryMoves.stream().anyMatch(p->p.target.equals(
                groupDest.resolve("2024/unmatched.jpg"))),"optional full-relative-path capture into folder");

        } finally {
            Files.walk(sandbox).sorted(Comparator.reverseOrder()).forEach(path->{try{Files.deleteIfExists(path);}catch(IOException ignored){}});
        }
        System.out.println("PASS: "+assertions+" preset & template assertions");
    }
}
