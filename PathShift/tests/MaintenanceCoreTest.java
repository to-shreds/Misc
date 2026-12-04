import com.pathshift.app.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

public final class MaintenanceCoreTest {
    static int n;
    static void check(boolean ok,String msg){n++;if(!ok)throw new AssertionError(msg);}
    static void write(Path p,String value)throws IOException{
        Files.createDirectories(p.getParent());Files.write(p,value.getBytes(StandardCharsets.UTF_8));
    }
    static String read(Path p)throws IOException{return new String(Files.readAllBytes(p),StandardCharsets.UTF_8);}
    static Set<Path> paths(MaintenanceCore.EmptyResult r){
        Set<Path> p=new HashSet<>();for(MaintenanceCore.Folder f:r.folders)p.add(f.path);return p;
    }
    static void fails(IO task,String msg)throws Exception{
        boolean failed=false;try{task.run();}catch(IOException e){failed=true;}check(failed,msg);
    }
    interface IO{void run()throws Exception;}
    public static void main(String[] args)throws Exception{
        Path temp=Files.createTempDirectory("pathshift-maintenance-");
        try{
            Path root=Files.createDirectory(temp.resolve("parent")),logs=temp.resolve("logs");
            Path nested=Files.createDirectories(root.resolve("empty/a/b"));
            Path leaf=Files.createDirectory(root.resolve("leaf"));
            Path late=Files.createDirectory(root.resolve("late"));
            Path no=Files.createDirectory(root.resolve("not-selected"));
            Path hidden=root.resolve("hidden/.nomedia");write(hidden,"");
            write(root.resolve("occupied/child/a.txt"),"keep");
            Path stage=Files.createDirectories(root.resolve("reserved/.pathshift-stage-test/empty"));
            Path linkParent=Files.createDirectories(root.resolve("linked"));
            Files.createSymbolicLink(linkParent.resolve("shortcut"),leaf);
            MaintenanceCore.EmptyResult r=MaintenanceCore.findEmpty(root,new AtomicBoolean(),m->{});
            Set<Path> found=paths(r);
            check(found.size()==6,"six candidates: nested tree, leaf, late and deselected");
            check(found.contains(nested)&&found.contains(nested.getParent())&&found.contains(nested.getParent().getParent()),"empty ancestors included");
            check(!found.contains(root),"root never included");
            check(!found.contains(hidden.getParent()),"hidden file protects folder");
            check(!found.contains(root.resolve("occupied"))&&!found.contains(root.resolve("occupied/child")),"files protect ancestors");
            check(!found.contains(linkParent),"symbolic link protects parent");
            check(!found.contains(stage)&&!found.contains(root.resolve("reserved")),"staging tree preserved");
            check(!r.warnings.isEmpty(),"protected paths reported");
            check(Files.isDirectory(nested)&&Files.isDirectory(leaf),"scan does not delete");
            check(r.folders.get(0).path.equals(nested),"deepest first");
            for(MaintenanceCore.Folder f:r.folders)if(f.path.equals(no))f.selected=false;
            write(late.resolve("arrived.txt"),"late arrival");
            MaintenanceCore.CleanupResult cleaned=MaintenanceCore.cleanup(root,r.folders,logs,m->{});
            check(cleaned.deleted==4&&cleaned.skipped==1,"delete independent empty directories; late nonempty skipped");
            check(!Files.exists(root.resolve("empty"))&&!Files.exists(leaf),"entire selected empty tree deleted");
            check(Files.isDirectory(root)&&Files.isDirectory(no),"root and deselected folder kept");
            check(read(late.resolve("arrived.txt")).equals("late arrival")&&Files.exists(hidden),"new and hidden files untouched");
            check(Files.exists(stage)&&Files.isSymbolicLink(linkParent.resolve("shortcut")),"reserved folder and symlink kept");
            List<MaintenanceCore.CleanupRecord> records=MaintenanceCore.cleanupHistory(logs);
            check(records.size()==1&&records.get(0).complete,"completed cleanup log persisted");
            check(records.get(0).deleted==4&&records.get(0).skipped==1,"log counts");
            check(records.get(0).outcomes.stream().anyMatch(x->x.contains("not empty")&&x.contains("late")),"skip reason persisted");
            // Replacement with a file after preview must not delete the file.
            Path replaced=Files.createDirectory(root.resolve("replaced"));
            MaintenanceCore.EmptyResult next=MaintenanceCore.findEmpty(root,new AtomicBoolean(),m->{});
            Files.delete(replaced);write(replaced,"do not delete");
            for(MaintenanceCore.Folder f:next.folders)f.selected=f.path.equals(replaced);
            MaintenanceCore.CleanupResult skip=MaintenanceCore.cleanup(root,next.folders,logs,m->{});
            check(skip.deleted==0&&skip.skipped==1&&read(replaced).equals("do not delete"),"changed directory type safely skipped");
            // Deselect a nested child: its parent must stay because it is not empty.
            Path child=Files.createDirectories(root.resolve("keep-parent/child"));
            MaintenanceCore.EmptyResult selection=MaintenanceCore.findEmpty(root,new AtomicBoolean(),m->{});
            for(MaintenanceCore.Folder f:selection.folders)f.selected=f.path.equals(child.getParent());
            MaintenanceCore.CleanupResult retained=MaintenanceCore.cleanup(root,selection.folders,logs,m->{});
            check(retained.skipped==1&&Files.isDirectory(child),"deselected child protects parent");
            Path duplicateRoot=Files.createDirectory(temp.resolve("dups"));
            Path a=duplicateRoot.resolve("alpha.bin"),b=duplicateRoot.resolve("sub/beta.jpg"),c=duplicateRoot.resolve("sub/deep/gamma.txt");
            write(a,"same data");write(b,"same data");write(c,"same data");
            write(duplicateRoot.resolve("same-size.bin"),"diff data");
            write(duplicateRoot.resolve("sub/alpha.bin"),"different length");
            write(duplicateRoot.resolve("unique"),"only");
            write(duplicateRoot.resolve("zero1"),"");write(duplicateRoot.resolve("sub/zero2"),"");
            Files.createSymbolicLink(duplicateRoot.resolve("alias"),a);
            Path reserved=duplicateRoot.resolve(".pathshift-stage-abcd/a");write(reserved,"same data");
            MaintenanceCore.DuplicateResult duplicates=MaintenanceCore.findDuplicates(duplicateRoot,new AtomicBoolean(),m->{});
            check(duplicates.groups.size()==2&&duplicates.copies()==5,"exact-content groups including zero-byte files");
            check(duplicates.groups.get(0).paths.equals(Arrays.asList(a,b,c)),"cross-directory, different names/extensions matched");
            check(duplicates.groups.get(0).size==9,"actual size reported");
            check(duplicates.groups.get(1).size==0&&duplicates.groups.get(1).paths.size()==2,"zero-byte group");
            check(duplicates.filesChecked==8&&duplicates.filesHashed==6,"hash only equal-size candidates; links/staging ignored");
            check(read(a).equals("same data")&&read(b).equals("same data")&&Files.exists(reserved),"duplicate finder never changes content or paths");
            check(duplicates.warnings.stream().anyMatch(x->x.contains("Protected")),"excluded staging reported");
            AtomicBoolean canceled=new AtomicBoolean(true);
            fails(()->MaintenanceCore.findDuplicates(duplicateRoot,canceled,m->{}),"duplicate scan cancellation");
            fails(()->MaintenanceCore.findEmpty(root,canceled,m->{}),"empty scan cancellation");
            fails(()->MaintenanceCore.findEmpty(linkParent.resolve("shortcut"),new AtomicBoolean(),m->{}),"linked root rejected");
        }finally{
            try(java.util.stream.Stream<Path> stream=Files.walk(temp)){
                stream.sorted(Comparator.reverseOrder()).forEach(p->{try{Files.deleteIfExists(p);}catch(IOException ignored){}});
            }
        }
        System.out.println("PASS: "+n+" maintenance assertions");
    }
}
