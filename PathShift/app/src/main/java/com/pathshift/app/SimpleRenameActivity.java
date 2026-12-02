package com.pathshift.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.IOException;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/** Primary UI: one full-absolute-path regex, one replacement, one case toggle. */
public final class SimpleRenameActivity extends Activity {
    private static final int BG=Color.rgb(13,17,23);
    private static final int PANEL=Color.rgb(25,31,41);
    private static final int BORDER=Color.rgb(52,63,77);
    private static final int FG=Color.rgb(237,242,247);
    private static final int MUTED=Color.rgb(163,178,190);
    private static final int ACCENT=Color.rgb(109,225,201);
    private static final int DANGER=Color.rgb(255,165,145);

    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final AtomicBoolean cancelScan=new AtomicBoolean(false);
    private File sourceFolder;
    private String regex="";
    private String replacement="";
    private boolean ignoreCase=true;
    private boolean previewing=false;
    private boolean busy=false;
    private long revision=0;
    private LinearLayout rootView;
    private EditText regexField,replaceField;
    private Switch caseSwitch;
    private TextView sourceStatus,summary,problems;
    private Button saveButton,numberButton;
    private ListView results;
    private ChangeAdapter changeAdapter;
    private List<RenameCore.Entry> snapshot=new ArrayList<>();
    private List<PresetCore.Proposal> proposals=new ArrayList<>();
    private PresetCore.Plan currentPlan;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        String oldSource=getSharedPreferences("MainActivity",MODE_PRIVATE).getString("folder", "");
        String saved=getPreferences(MODE_PRIVATE).getString("source",oldSource);
        sourceFolder=saved.isEmpty()?Environment.getExternalStorageDirectory():new File(saved);
        if (!sourceFolder.isDirectory())sourceFolder=Environment.getExternalStorageDirectory();
        regex=getPreferences(MODE_PRIVATE).getString("find", "");
        replacement=getPreferences(MODE_PRIVATE).getString("replace", "");
        ignoreCase=getPreferences(MODE_PRIVATE).getBoolean("ignore_case",true);
        showEditor();
    }
    @Override public void onBackPressed() {
        if (busy) { toast("Finish the current operation before leaving.");return; }
        if (previewing) {showEditor();return;}
        super.onBackPressed();
    }
    @Override protected void onDestroy() {
        cancelScan.set(true);
        worker.shutdown();
        super.onDestroy();
    }

    private void showEditor() {
        previewing=false;
        rootView=vertical();rootView.setBackgroundColor(BG);
        displayRoot(0,0,0,0);
        ScrollView scroller=new ScrollView(this);
        scroller.setFillViewport(false);
        rootView.addView(scroller,new LinearLayout.LayoutParams(-1,0,1));
        LinearLayout body=vertical();body.setPadding(dp(20),dp(25),dp(20),dp(30));
        scroller.addView(body);
        LinearLayout brand=horizontal();
        TextView logo=label("PATHSHIFT",14,ACCENT,true);logo.setLetterSpacing(.18f);
        brand.addView(logo,new LinearLayout.LayoutParams(0,-2,1));
        Button more=button("More",false);brand.addView(more);
        more.setOnClickListener(v->new AlertDialog.Builder(this)
            .setTitle("Other tools")
            .setItems(new String[]{"Find, presets, and advanced tools"},(d,index)->{
                rememberInputs();startActivity(new Intent(this,MainActivity.class));
            })
            .setNegativeButton("Cancel",null).show());
        body.addView(brand);
        body.addView(label("Rename files",29,FG,true),spacing(dp(15),dp(4)));
        body.addView(label("Search and replace filenames or folder paths with a regular expression.",14,MUTED,false),spacing(0,dp(20)));

        LinearLayout folderCard=card();body.addView(folderCard,spacing(0,dp(20)));
        LinearLayout folderHeader=horizontal();
        folderHeader.addView(label("SEARCH IN",12,MUTED,true),new LinearLayout.LayoutParams(0,-2,1));
        Button browse=button("Browse",false);
        folderHeader.addView(browse);folderCard.addView(folderHeader);
        sourceStatus=label(sourceFolder.getAbsolutePath(),14,FG,false);
        sourceStatus.setTextIsSelectable(true);
        folderCard.addView(sourceStatus,spacing(dp(9),0));
        folderCard.addView(label("Includes files in all subfolders.",12,MUTED,false),spacing(dp(8),0));
        browse.setOnClickListener(v->browseFolders(sourceFolder,selected->{
            sourceFolder=selected;
            getPreferences(MODE_PRIVATE).edit().putString("source",selected.getAbsolutePath()).apply();
            sourceStatus.setText(selected.getAbsolutePath());
            snapshot=new ArrayList<>();proposals=new ArrayList<>();currentPlan=null;
        }));

        body.addView(label("FIND · REGEX",12,MUTED,true));
        regexField=edit(regex,"e.g. \\.jpg$");
        body.addView(regexField,spacing(dp(7),dp(17)));
        body.addView(label("REPLACE WITH",12,MUTED,true));
        replaceField=edit(replacement,"e.g. .jpeg");
        body.addView(replaceField,spacing(dp(7),dp(15)));

        LinearLayout switches=card();body.addView(switches,spacing(0,dp(18)));
        caseSwitch=new Switch(this);
        caseSwitch.setText("Ignore case");caseSwitch.setTextColor(FG);caseSwitch.setTextSize(15);
        caseSwitch.setChecked(ignoreCase);caseSwitch.setShowText(false);
        caseSwitch.setThumbTintList(ColorStateList.valueOf(ACCENT));
        switches.addView(caseSwitch);

        body.addView(label("Regex searches each file’s complete path, starting with /storage/… . "
            + "You can match or replace folder names and filenames in one expression. "
            + "Use $1, $2, etc. for capture groups.",13,MUTED,false));
        body.addView(label("Example: Find \\.jpg$ and replace with .png to change JPG extensions. "
            + "Nothing is changed until you review and Save.",12,MUTED,false),spacing(dp(12),0));

        LinearLayout footer=horizontal();footer.setPadding(dp(20),dp(8),dp(20),dp(14));
        Button permission=button("File access",false);
        permission.setOnClickListener(v->requestAccess());
        footer.addView(permission);
        Button preview=button("Preview changes",true);
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(0,dp(52),1);lp.leftMargin=dp(10);
        footer.addView(preview,lp);
        preview.setOnClickListener(v->beginPreview());
        rootView.addView(footer);
    }

    private void rememberInputs() {
        if (regexField!=null && !previewing) regex=regexField.getText().toString();
        if (replaceField!=null && !previewing) replacement=replaceField.getText().toString();
        if (caseSwitch!=null && !previewing) ignoreCase=caseSwitch.isChecked();
        getPreferences(MODE_PRIVATE).edit().putString("find",regex)
            .putString("replace",replacement).putBoolean("ignore_case",ignoreCase).apply();
    }

    private void beginPreview() {
        if (busy)return;
        rememberInputs();
        if (!hasFileAccess()) {requestAccess();return;}
        if (sourceFolder==null || !sourceFolder.isDirectory()) {error("Choose a folder to search.");return;}
        if (regex.isEmpty()) {regexField.setError("Enter a regular expression.");return;}
        final Path root=sourceFolder.toPath().toAbsolutePath().normalize();
        final String find=regex,replace=replacement;
        final boolean ci=ignoreCase;
        busy=true;cancelScan.set(false);
        final TextView progressLabel=label("Reading filenames…",15,FG,false);
        progressLabel.setPadding(dp(20),dp(20),dp(20),dp(20));
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Preparing preview")
            .setView(progressLabel).setNegativeButton("Cancel",(d,w)->cancelScan.set(true))
            .create();
        dialog.setCanceledOnTouchOutside(false);dialog.show();
        worker.execute(()->{
            try {
                BatchCommit.ensureNoUnfinishedBatch(root);
                List<RenameCore.Entry> scanned=RenameCore.scan(root,cancelScan,
                    count->main.post(()->progressLabel.setText("Scanned "+count+" paths…")));
                if(cancelScan.get())throw new IOException("Canceled.");
                List<PresetCore.Proposal> found=SimpleRenameCore.preview(root,scanned,find,replace,ci);
                PresetCore.Plan planned=SimpleRenameCore.plan(root,scanned,found);
                if(cancelScan.get())throw new IOException("Canceled.");
                main.post(()->{
                    busy=false;dialog.dismiss();
                    snapshot=scanned;proposals=found;currentPlan=planned;
                    showPreview();
                });
            } catch(Exception ex) {
                main.post(()->{
                    busy=false;dialog.dismiss();
                    if(!cancelScan.get())error("Cannot preview: "+ex.getMessage());
                });
            }
        });
    }

    private void showPreview() {
        previewing=true;++revision;
        rootView=vertical();rootView.setBackgroundColor(BG);
        displayRoot(dp(13),dp(8),dp(13),dp(9));
        LinearLayout toolbar=horizontal();
        Button back=button("Back",false);toolbar.addView(back);
        back.setOnClickListener(v->showEditor());
        TextView status=label("PREVIEW · NOT SAVED",12,ACCENT,true);
        status.setGravity(Gravity.CENTER_VERTICAL | Gravity.RIGHT);
        toolbar.addView(status,new LinearLayout.LayoutParams(0,dp(44),1));
        rootView.addView(toolbar);
        rootView.addView(label("Review changes",24,FG,true),spacing(dp(12),dp(5)));
        summary=label("",13,MUTED,false);rootView.addView(summary);
        problems=label("",13,DANGER,false);rootView.addView(problems,spacing(dp(8),dp(7)));
        LinearLayout buttons=horizontal();
        Button selectAll=button("Select all",false),none=button("Select none",false);
        buttons.addView(selectAll);
        LinearLayout.LayoutParams np=new LinearLayout.LayoutParams(-2,dp(45));np.leftMargin=dp(8);
        buttons.addView(none,np);
        numberButton=button("Number duplicates",false);
        LinearLayout.LayoutParams nb=new LinearLayout.LayoutParams(0,dp(45),1);nb.leftMargin=dp(8);
        buttons.addView(numberButton,nb);
        rootView.addView(buttons,spacing(dp(4),dp(9)));
        selectAll.setOnClickListener(v->{for(PresetCore.Proposal p:proposals)p.selected=true;replan();});
        none.setOnClickListener(v->{for(PresetCore.Proposal p:proposals)p.selected=false;replan();});
        numberButton.setOnClickListener(v->autoNumber());
        results=new ListView(this);results.setFastScrollEnabled(true);
        results.setDividerHeight(dp(8));results.setDivider(null);
        results.setClipToPadding(false);
        changeAdapter=new ChangeAdapter();results.setAdapter(changeAdapter);
        rootView.addView(results,new LinearLayout.LayoutParams(-1,0,1));
        LinearLayout footer=horizontal();
        Button edit=button("Edit regex",false);edit.setOnClickListener(v->showEditor());footer.addView(edit);
        saveButton=button("Save changes",true);
        LinearLayout.LayoutParams sp=new LinearLayout.LayoutParams(0,dp(52),1);sp.leftMargin=dp(8);
        footer.addView(saveButton,sp);
        saveButton.setOnClickListener(v->confirmSave());
        rootView.addView(footer,spacing(dp(8),0));
        displayPlan();
    }

    private void replan() {
        if (!previewing || busy) return;
        final long requested=++revision;
        final Path root=sourceFolder.toPath().toAbsolutePath().normalize();
        List<PresetCore.Proposal> copy=new ArrayList<>();
        for(PresetCore.Proposal p:proposals) {
            PresetCore.Proposal item=new PresetCore.Proposal(p.entry,p.originalTarget);
            item.target=p.target;item.selected=p.selected;
            copy.add(item);
        }
        saveButton.setEnabled(false);
        problems.setTextColor(MUTED);problems.setText("Checking destinations…");
        worker.execute(()->{
            PresetCore.Plan next=null;String reason=null;
            try { next=SimpleRenameCore.plan(root,snapshot,copy); }
            catch(Exception ex) { reason=ex.getMessage(); }
            final PresetCore.Plan finalPlan=next;
            final String fail=reason;
            main.post(()->{
                if(requested!=revision || busy || !previewing)return;
                if(fail!=null) {
                    problems.setTextColor(DANGER);
                    problems.setText("Cannot save: "+fail);
                    saveButton.setEnabled(false);
                } else {
                    currentPlan=finalPlan;
                    displayPlan();
                    changeAdapter.notifyDataSetChanged();
                }
            });
        });
    }

    private void autoNumber() {
        if(busy || currentPlan==null || currentPlan.conflicts.isEmpty())return;
        // The current preview is already staged. Numbering only adjusts in-memory proposals.
        int fixed=PresetCore.numberConflicts(sourceFolder.toPath(),snapshot,proposals);
        if(fixed==0){toast("No filenames could be numbered. Edit or deselect conflicting files.");return;}
        changeAdapter.notifyDataSetChanged();replan();
    }
    private void displayPlan() {
        if(currentPlan==null || summary==null)return;
        summary.setText(snapshot.size()+" paths checked · "+proposals.size()+" proposed · "
            +currentPlan.moves.size()+" selected");
        if(currentPlan.totalErrors>0) {
            problems.setTextColor(DANGER);
            int duplicates=currentPlan.conflicts.size();
            problems.setText("Cannot save: "+(duplicates>0?duplicates+" duplicate destination(s). ":"")
                +currentPlan.totalErrors+" problem(s). No existing files will be overwritten. "
                +"Edit or deselect the affected items."
                +(currentPlan.issues.isEmpty()?"":"\n"+currentPlan.issues.get(0)));
        } else if(currentPlan.moves.isEmpty()) {
            problems.setTextColor(MUTED);
            problems.setText(proposals.isEmpty()?"No file paths would change. Adjust the regex or replacement."
                :"Select at least one change to save.");
        } else {
            problems.setTextColor(ACCENT);
            problems.setText("Destinations are available. Nothing has been changed yet.");
        }
        numberButton.setVisibility(currentPlan.conflicts.isEmpty()?View.GONE:View.VISIBLE);
        saveButton.setEnabled(!busy && currentPlan.okay());
    }

    private class ChangeAdapter extends BaseAdapter {
        @Override public int getCount(){return proposals.size();}
        @Override public Object getItem(int index){return proposals.get(index);}
        @Override public long getItemId(int i){return i;}
        @Override public View getView(int index,View recycled,ViewGroup parent) {
            PresetCore.Proposal p=proposals.get(index);
            LinearLayout wrapper=horizontal();
            wrapper.setPadding(dp(6),dp(12),dp(8),dp(12));
            wrapper.setBackground(round(PANEL,BORDER,dp(11)));
            CheckBox enabled=new CheckBox(SimpleRenameActivity.this);
            enabled.setButtonTintList(ColorStateList.valueOf(ACCENT));
            enabled.setChecked(p.selected);wrapper.addView(enabled);
            enabled.setOnCheckedChangeListener((v,checked)->{p.selected=checked;replan();});
            LinearLayout content=vertical();
            content.addView(label(sourceFolder.toPath().resolve(p.entry.path).toString(),12,MUTED,false));
            content.addView(label("→  "+p.target,13,p.selected?ACCENT:MUTED,true),spacing(dp(5),0));
            if(currentPlan!=null) {
                String issue=currentPlan.itemErrors.get(p.entry.path);
                if(issue!=null)content.addView(label(issue,12,DANGER,false),spacing(dp(5),0));
            }
            wrapper.addView(content,new LinearLayout.LayoutParams(0,-2,1));
            Button edit=button("Edit",false);wrapper.addView(edit);
            edit.setOnClickListener(v->editTarget(p));
            content.setOnClickListener(v->editTarget(p));
            return wrapper;
        }
    }

    private void editTarget(PresetCore.Proposal p) {
        EditText value=edit(p.target.toString(),"Complete destination path");
        LinearLayout body=vertical();body.setPadding(dp(18),dp(9),dp(18),0);
        body.addView(label("ORIGINAL\n"+sourceFolder.toPath().resolve(p.entry.path)
            +"\n\nNEW COMPLETE PATH",12,MUTED,false));
        body.addView(value,spacing(dp(8),dp(2)));
        AlertDialog dlg=new AlertDialog.Builder(this).setTitle("Edit proposed destination")
            .setView(body).setNegativeButton("Cancel",null)
            .setNeutralButton("Reset",null).setPositiveButton("Update preview",null).create();
        dlg.setOnShowListener(d->{
            dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
                try{
                    Path updated=Paths.get(value.getText().toString());
                    SimpleRenameCore.validateDestination(sourceFolder.toPath(),updated);
                    p.target=updated.normalize();p.selected=true;dlg.dismiss();replan();
                }catch(Exception ex){value.setError(ex.getMessage());}
            });
            dlg.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v->{
                p.target=p.originalTarget;p.selected=true;dlg.dismiss();replan();
            });
        });
        dlg.show();
    }

    private void confirmSave() {
        if(busy || currentPlan==null || !currentPlan.okay())return;
        PresetCore.Plan toCommit=currentPlan;
        new AlertDialog.Builder(this).setTitle("Save "+toCommit.moves.size()+" file changes?")
            .setMessage("This will rename or move the selected files, creating destination "
                +"folders only where required. No existing files will be overwritten.\n\n"
                +"This is the first step that changes storage. A batch cannot be "
                +"guaranteed atomic if Android shuts down while saving.")
            .setNegativeButton("Keep reviewing",null)
            .setPositiveButton("Save now",(d,w)->performSave(toCommit)).show();
    }
    private void performSave(PresetCore.Plan toCommit) {
        busy=true;saveButton.setEnabled(false);
        TextView message=label("Checking files…",14,FG,false);
        message.setPadding(dp(20),dp(20),dp(20),dp(20));
        AlertDialog progress=new AlertDialog.Builder(this).setTitle("Saving")
            .setView(message).setMessage("Do not close the app while saving.")
            .setCancelable(false).create();
        progress.show();
        final Path root=sourceFolder.toPath();
        final List<RenameCore.Entry> original=snapshot;
        worker.execute(()->{
            try {
                PresetCommit.Result result=PresetCommit.commit(root,original,toCommit,
                    update->main.post(()->message.setText(update)));
                main.post(()->{
                    busy=false;progress.dismiss();snapshot=new ArrayList<>();
                    proposals=new ArrayList<>();currentPlan=null;
                    showEditor();
                    new AlertDialog.Builder(this).setTitle("Saved")
                        .setMessage(result.changed+" files renamed or moved.")
                        .setPositiveButton("Done",null).show();
                });
            }catch(Exception ex){main.post(()->{
                busy=false;progress.dismiss();saveButton.setEnabled(false);
                error("Unable to save: "+ex.getMessage()+"\n\nReview your files before trying again.");
            });}
        });
    }

    private boolean hasFileAccess() {
        return Build.VERSION.SDK_INT<30 || Environment.isExternalStorageManager();
    }
    private void requestAccess() {
        if(hasFileAccess()){toast("File access is enabled.");return;}
        new AlertDialog.Builder(this).setTitle("Allow file management")
            .setMessage("PathShift needs Android's All files access permission to rename "
                +"files within the folder you choose. It does not read file contents.")
            .setNegativeButton("Not now",null)
            .setPositiveButton("Open settings",(d,w)->{
                try {startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:"+getPackageName())));}
                catch(Exception ex) {startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));}
            }).show();
    }

    private void browseFolders(File start, Consumer<File> selection) {
        if(!hasFileAccess()){requestAccess();return;}
        File dir=start!=null && start.isDirectory()?start:Environment.getExternalStorageDirectory();
        showFolder(dir,selection);
    }
    private void showFolder(final File here, Consumer<File> onSelect) {
        File[] all=here.listFiles();
        if(all==null){toast("Cannot open folder.");return;}
        List<File> folders=new ArrayList<>();
        for(File f:all)if(f.isDirectory() && !f.getName().startsWith(RenameCore.STAGE_PREFIX))folders.add(f);
        Collections.sort(folders,(a,b)->a.getName().compareToIgnoreCase(b.getName()));
        List<String> names=new ArrayList<>();
        boolean up=here.getParentFile()!=null && withinStorage(here.getParentFile());
        if(up)names.add("..   Go up");
        for(File f:folders)names.add(f.getName()+"/");
        if(names.isEmpty())names.add("(No subfolders)");
        new AlertDialog.Builder(this).setTitle("Choose folder: "+here.getAbsolutePath())
            .setItems(names.toArray(new String[0]),(d,position)->{
                if(up && position==0){showFolder(here.getParentFile(),onSelect);return;}
                int offset=position-(up?1:0);
                if(offset>=0 && offset<folders.size())showFolder(folders.get(offset),onSelect);
            })
            .setNeutralButton("Storage",(d,w)->showStorageRoots(onSelect))
            .setNegativeButton("Cancel",null)
            .setPositiveButton("Use this folder",(d,w)->onSelect.accept(here)).show();
    }
    private boolean withinStorage(File dir){
        String path=dir.getAbsolutePath();return path.equals("/storage")||path.startsWith("/storage/");
    }
    private void showStorageRoots(Consumer<File> onSelect){
        List<File> volumes=new ArrayList<>();volumes.add(Environment.getExternalStorageDirectory());
        File[] files=getExternalFilesDirs(null);
        if(files!=null)for(File f:files)if(f!=null){
            String path=f.getAbsolutePath();int at=path.indexOf("/Android/");
            if(at>0){File volume=new File(path.substring(0,at));
                if(volume.isDirectory() && !volumes.contains(volume))volumes.add(volume);}
        }
        List<String> names=new ArrayList<>();for(File f:volumes)names.add(f.getAbsolutePath());
        new AlertDialog.Builder(this).setTitle("Storage locations")
            .setItems(names.toArray(new String[0]),(d,index)->showFolder(volumes.get(index),onSelect))
            .setNegativeButton("Cancel",null).show();
    }

    private void displayRoot(int left,int top,int right,int bottom){
        if(Build.VERSION.SDK_INT>=35)rootView.setOnApplyWindowInsetsListener((v,insets)->{
            android.graphics.Insets safe=insets.getInsets(android.view.WindowInsets.Type.systemBars()
                |android.view.WindowInsets.Type.ime());
            v.setPadding(left,top+safe.top,right,bottom+safe.bottom);
            return insets;
        });
        else rootView.setPadding(left,top,right,bottom);
        setContentView(rootView);
    }
    private void error(String msg){new AlertDialog.Builder(this).setTitle("PathShift")
        .setMessage(msg==null?"Unknown error":msg).setPositiveButton("OK",null).show();}
    private void toast(String text){Toast.makeText(this,text,Toast.LENGTH_LONG).show();}
    private int dp(float x){return (int)(x*getResources().getDisplayMetrics().density+.5f);}
    private LinearLayout vertical(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
    private LinearLayout horizontal(){LinearLayout l=vertical();l.setOrientation(LinearLayout.HORIZONTAL);
        l.setGravity(Gravity.CENTER_VERTICAL);return l;}
    private LinearLayout.LayoutParams spacing(int top,int bottom){LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.topMargin=top;p.bottomMargin=bottom;return p;}
    private GradientDrawable round(int fill,int stroke,int radius){GradientDrawable d=new GradientDrawable();
        d.setColor(fill);d.setCornerRadius(radius);d.setStroke(dp(1),stroke);return d;}
    private LinearLayout card(){LinearLayout l=vertical();l.setPadding(dp(14),dp(12),dp(14),dp(12));
        l.setBackground(round(PANEL,BORDER,dp(12)));return l;}
    private TextView label(String text,int sp,int color,boolean bold){TextView v=new TextView(this);
        v.setText(text);v.setTextColor(color);v.setTextSize(sp);if(bold)v.setTypeface(Typeface.DEFAULT,Typeface.BOLD);
        v.setBreakStrategy(android.text.Layout.BREAK_STRATEGY_SIMPLE);return v;}
    private EditText edit(String value,String hint){EditText f=new EditText(this);f.setSingleLine(true);
        f.setTextSize(16);f.setTextColor(FG);f.setHintTextColor(MUTED);
        f.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        f.setText(value);f.setHint(hint);f.setSelectAllOnFocus(false);
        f.setPadding(dp(12),dp(12),dp(12),dp(12));f.setBackground(round(PANEL,BORDER,dp(10)));return f;}
    private Button button(String label,boolean primary){Button b=new Button(this);b.setText(label);
        b.setAllCaps(false);b.setTextSize(13);b.setTextColor(primary?BG:FG);
        b.setBackground(round(primary?ACCENT:PANEL,primary?ACCENT:BORDER,dp(11)));
        b.setPadding(dp(13),dp(5),dp(13),dp(5));b.setMinimumHeight(dp(43));return b;}
}
