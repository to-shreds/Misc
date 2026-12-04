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
    private boolean createFolders=true;
    private int historyPage=0;
    private int maintenancePage=0;
    private boolean duplicateTool=false;
    private File maintenanceParent;
    private OperationHistory history;
    private boolean previewing=false;
    private boolean busy=false;
    private volatile long revision=0;
    private boolean checkingPlan=false,saveNeedsPreview=false;
    private String validationFailure=null;
    private LinearLayout rootView;
    private EditText regexField,replaceField;
    private Switch caseSwitch,folderSwitch;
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
        createFolders=getPreferences(MODE_PRIVATE).getBoolean("create_folders",true);
        history=new OperationHistory(getFilesDir().toPath().resolve("operation-history"));
        showEditor();
    }
    @Override public void onBackPressed() {
        if (busy) { toast("Finish the current operation before leaving.");return; }
        if(maintenancePage==4){showCleanupHistory();return;}
        if(maintenancePage>1){showMaintenanceEditor(duplicateTool);return;}
        if(maintenancePage==1){showEditor();return;}
        if(historyPage>1){showHistory();return;}
        if (previewing||historyPage==1) {showEditor();return;}
        super.onBackPressed();
    }
    @Override protected void onDestroy() {
        cancelScan.set(true);
        worker.shutdown();
        super.onDestroy();
    }

    private void showEditor() {
        previewing=false;historyPage=0;maintenancePage=0;++revision;
        snapshot=new ArrayList<>();proposals=new ArrayList<>();currentPlan=null;
        checkingPlan=false;saveNeedsPreview=false;validationFailure=null;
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
        Button historyButton=button("History",false);brand.addView(historyButton);
        historyButton.setOnClickListener(v->{rememberInputs();showHistory();});
        Button more=button("More",false);brand.addView(more);
        more.setOnClickListener(v->new AlertDialog.Builder(this)
            .setTitle("Other tools")
            .setItems(new String[]{"Find empty folders","Find duplicate files","Legacy tools (not recorded in History)"},(d,index)->{
                rememberInputs();
                if(index<2){
                    if(maintenanceParent==null){
                        String saved=getPreferences(MODE_PRIVATE).getString("maintenance_parent","");
                        maintenanceParent=saved.isEmpty()?sourceFolder:new File(saved);
                        if(maintenanceParent==null||!maintenanceParent.isDirectory())
                            maintenanceParent=Environment.getExternalStorageDirectory();
                    }
                    showMaintenanceEditor(index==1);
                }else{
                    try{history.checkReady();startActivity(new Intent(this,MainActivity.class));}
                    catch(IOException e){error(e.getMessage());}
                }
            })
            .setNegativeButton("Cancel",null).show());
        body.addView(brand);
        body.addView(label("Rename files",29,FG,true),spacing(dp(15),dp(4)));
        body.addView(label("Search and replace filenames or folder paths with a regular expression.",14,MUTED,false),spacing(0,dp(20)));

        LinearLayout findHeader=horizontal();
        findHeader.addView(label("FIND · REGEX",12,MUTED,true),new LinearLayout.LayoutParams(0,-2,1));
        Button browse=button("Insert folder path",false);findHeader.addView(browse);body.addView(findHeader);
        regexField=edit(regex,"/storage/emulated/0/Download/(.*)\\.jpg");
        regexField.setSingleLine(false);regexField.setMinLines(2);regexField.setMaxLines(4);
        body.addView(regexField,spacing(dp(7),dp(17)));
        browse.setOnClickListener(v->browseFolders(sourceFolder,selected->{
            sourceFolder=selected;
            getPreferences(MODE_PRIVATE).edit().putString("source",selected.getAbsolutePath()).apply();
            String prefix=AbsolutePathCore.folderPrefix(selected.toPath());
            regexField.setText(prefix);regexField.setSelection(prefix.length());
        }));
        body.addView(label("REPLACE WITH",12,MUTED,true));
        replaceField=edit(replacement,"/storage/emulated/0/Download/$1.png");
        replaceField.setSingleLine(false);replaceField.setMinLines(2);replaceField.setMaxLines(4);
        body.addView(replaceField,spacing(dp(7),dp(15)));

        LinearLayout switches=card();body.addView(switches,spacing(0,dp(18)));
        caseSwitch=new Switch(this);
        caseSwitch.setText("Case sensitive");caseSwitch.setTextColor(FG);caseSwitch.setTextSize(15);
        caseSwitch.setChecked(!ignoreCase);caseSwitch.setShowText(false);
        caseSwitch.setThumbTintList(ColorStateList.valueOf(ACCENT));switches.addView(caseSwitch);
        folderSwitch=new Switch(this);
        folderSwitch.setText("Create new folders if needed");folderSwitch.setTextColor(FG);
        folderSwitch.setTextSize(15);folderSwitch.setChecked(createFolders);folderSwitch.setShowText(false);
        folderSwitch.setThumbTintList(ColorStateList.valueOf(ACCENT));switches.addView(folderSwitch,spacing(dp(9),0));
        body.addView(label("Find must match the complete absolute path. Replace with is the complete new path. Subfolders are searched automatically. Use $1, $2, etc. for capture groups.",13,MUTED,false));
        body.addView(label("Preview first. Nothing changes until you confirm Save.",12,MUTED,false),spacing(dp(9),0));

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
        if (caseSwitch!=null && !previewing) ignoreCase=!caseSwitch.isChecked();
        if(folderSwitch!=null && !previewing)createFolders=folderSwitch.isChecked();
        getPreferences(MODE_PRIVATE).edit().putString("find",regex)
            .putString("replace",replacement).putBoolean("ignore_case",ignoreCase)
            .putBoolean("create_folders",createFolders).apply();
    }

    private void beginPreview() {
        if (busy)return;
        rememberInputs();
        if (!hasFileAccess()) {requestAccess();return;}
        if (regex.isEmpty()) {regexField.setError("Enter a regular expression.");return;}
        View focused=getCurrentFocus();
        if(focused!=null){
            android.view.inputmethod.InputMethodManager ime=(android.view.inputmethod.InputMethodManager)getSystemService(INPUT_METHOD_SERVICE);
            if(ime!=null)ime.hideSoftInputFromWindow(focused.getWindowToken(),0);
            focused.clearFocus();
        }
        final String find=regex,replace=replacement;
        final boolean ci=ignoreCase,mkdir=createFolders;
        final List<Path> volumes=storagePaths();
        busy=true;cancelScan.set(false);
        final TextView progressLabel=label("Reading filenames…",15,FG,false);
        progressLabel.setPadding(dp(20),dp(20),dp(20),dp(20));
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Preparing preview")
            .setView(progressLabel).setNegativeButton("Cancel",(d,w)->cancelScan.set(true))
            .create();
        dialog.setCanceledOnTouchOutside(false);dialog.show();
        worker.execute(()->{
            try {
                history.checkReady();
                Path root=AbsolutePathCore.searchRoot(find,ci,volumes);
                BatchCommit.ensureNoUnfinishedBatch(root);
                List<RenameCore.Entry> scanned=RenameCore.scan(root,cancelScan,
                    count->main.post(()->progressLabel.setText("Scanned "+count+" paths…")));
                if(cancelScan.get())throw new IOException("Canceled.");
                List<PresetCore.Proposal> found=AbsolutePathCore.preview(root,scanned,find,replace,ci);
                PresetCore.Plan planned=AbsolutePathCore.partialPlan(root,scanned,found,mkdir);
                if(cancelScan.get())throw new IOException("Canceled.");
                main.post(()->{
                    busy=false;dialog.dismiss();
                    sourceFolder=root.toFile();snapshot=scanned;proposals=found;currentPlan=planned;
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
        checkingPlan=false;saveNeedsPreview=false;validationFailure=null;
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
        summary=label("",13,MUTED,false);summary.setMaxLines(3);
        summary.setEllipsize(android.text.TextUtils.TruncateAt.END);rootView.addView(summary);
        problems=label("",13,DANGER,false);problems.setMaxLines(4);
        problems.setEllipsize(android.text.TextUtils.TruncateAt.END);
        problems.setOnClickListener(v->{if(!canSave())showSaveBlocker();else if(!currentPlan.itemErrors.isEmpty())showSkippedDetails();});
        rootView.addView(problems,spacing(dp(8),dp(7)));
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

    private List<PresetCore.Proposal> copyProposals() {
        List<PresetCore.Proposal> copy=new ArrayList<>();
        for(PresetCore.Proposal p:proposals) {
            PresetCore.Proposal item=new PresetCore.Proposal(p.entry,p.originalTarget);
            item.target=p.target;item.selected=p.selected;item.skipReason=p.skipReason;copy.add(item);
        }
        return copy;
    }
    private boolean canSave() {
        return previewing && !busy && !checkingPlan && !saveNeedsPreview
            && validationFailure==null && currentPlan!=null && !currentPlan.moves.isEmpty();
    }
    private void updateSaveAppearance() {
        if(saveButton==null)return;
        boolean ready=canSave();
        // A blocked button remains tappable to explain why. Never bypass validation.
        saveButton.setEnabled(true);
        saveButton.setTextColor(ready?BG:MUTED);
        saveButton.setBackground(round(ready?ACCENT:PANEL,ready?ACCENT:BORDER,dp(11)));
        saveButton.setContentDescription(ready?"Save changes":"Save changes (tap for reason)");
    }
    private void replan() {
        if (!previewing || busy) return;
        if(saveNeedsPreview){updateSaveAppearance();return;}
        final long requested=++revision;
        final Path root=sourceFolder.toPath().toAbsolutePath().normalize();
        final List<PresetCore.Proposal> copy=copyProposals();
        final List<RenameCore.Entry> scanned=snapshot;
        final boolean mkdir=createFolders;
        currentPlan=null;validationFailure=null;checkingPlan=true;
        numberButton.setVisibility(View.GONE);
        problems.setTextColor(MUTED);problems.setText("Checking destinations…");
        updateSaveAppearance();
        worker.execute(()->{
            // Drop queued obsolete validations, especially during rapid selection edits.
            if(requested!=revision)return;
            PresetCore.Plan next=null;String reason=null;
            try { next=AbsolutePathCore.partialPlan(root,scanned,copy,mkdir); }
            catch(Exception ex) { reason=ex.getMessage()==null?ex.getClass().getSimpleName():ex.getMessage(); }
            final PresetCore.Plan finalPlan=next;
            final String fail=reason;
            main.post(()->{
                if(requested!=revision || busy || !previewing)return;
                checkingPlan=false;validationFailure=fail;currentPlan=finalPlan;
                if(fail!=null) {
                    problems.setTextColor(DANGER);
                    problems.setText("Cannot save: "+fail);
                    updateSaveAppearance();
                } else {
                    displayPlan();
                    changeAdapter.notifyDataSetChanged();
                }
            });
        });
    }

    private void showSaveBlocker() {
        if(busy){toast("An operation is already running.");return;}
        AlertDialog.Builder dialog=new AlertDialog.Builder(this).setTitle("Cannot save yet");
        String reason;
        if(saveNeedsPreview) {
            reason="The last save attempt did not finish successfully. Run a new preview before saving again."
                +(validationFailure==null?"":"\n\n"+validationFailure)
                +"\n\nIf History shows an interrupted operation, recover it first.";
            dialog.setNegativeButton("OK",null).setPositiveButton("Preview again",(d,w)->{
                showEditor();beginPreview();
            });
        } else {
            if(checkingPlan)reason="PathShift is checking the selected destinations. Once the check finishes, review the result and tap Save changes again.";
            else if(validationFailure!=null)reason="The destination check failed:\n"+validationFailure
                +"\n\nEdit the regex or run another preview.";
            else if(currentPlan==null)reason="There is no current validated preview. Run Preview changes again.";
            else if(currentPlan.totalErrors>0){
                StringBuilder details=new StringBuilder("No valid selected changes remain. "
                    +"Edit the affected paths or select another file. No existing file will be overwritten.\n\n");
                for(String issue:currentPlan.issues)details.append(issue).append("\n\n");
                if(currentPlan.itemErrors.size()>currentPlan.issues.size())details.append("See the individual preview rows for additional problems.");
                reason=details.toString();
            } else if(currentPlan.moves.isEmpty())reason=proposals.isEmpty()
                ?"No file paths would change. Adjust the regex or replacement and preview again."
                :"Select at least one change to save.";
            else reason="Run a fresh preview and check the proposed changes.";
            dialog.setPositiveButton("OK",null);
        }
        dialog.setMessage(reason).show();
    }

    private void autoNumber() {
        if(busy || currentPlan==null || currentPlan.conflicts.isEmpty())return;
        // The current preview is already staged. Numbering only adjusts in-memory proposals.
        int fixed=PresetCore.numberConflicts(sourceFolder.toPath(),snapshot,proposals);
        if(fixed==0){toast("No filenames could be numbered. Edit or deselect conflicting files.");return;}
        changeAdapter.notifyDataSetChanged();replan();
    }
    private void showSkippedDetails(){
        if(currentPlan==null||currentPlan.itemErrors.isEmpty())return;
        StringBuilder details=new StringBuilder("These files will be left unchanged. You can edit them or save the other files.\n\n");
        for(String issue:currentPlan.issues)details.append(issue).append("\n\n");
        if(currentPlan.itemErrors.size()>currentPlan.issues.size())
            details.append("The remaining reasons appear on the individual preview rows.");
        new AlertDialog.Builder(this).setTitle(currentPlan.itemErrors.size()+" problem file(s)")
            .setMessage(details.toString()).setPositiveButton("OK",null).show();
    }
    private void displayPlan() {
        if(currentPlan==null || summary==null)return;
        int ready=currentPlan.moves.size(),blocked=currentPlan.itemErrors.size();
        summary.setText("Searched: "+sourceFolder.getAbsolutePath()+"\n"+snapshot.size()+" paths checked · "+proposals.size()+" proposed\n"
            +ready+" ready · "+blocked+" problems · "+Math.max(0,proposals.size()-ready-blocked)+" not selected");
        if(blocked>0) {
            problems.setTextColor(DANGER);
            problems.setText((ready>0?ready+" ready to save. "+blocked+" problem file(s) will be skipped."
                :"No valid selected changes. "+blocked+" problem file(s).")
                +" Tap for details."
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
        updateSaveAppearance();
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
            String issue=currentPlan==null?null:currentPlan.itemErrors.get(p.entry.path);
            content.addView(label("→  "+p.target,13,issue!=null?DANGER:p.selected?ACCENT:MUTED,true),spacing(dp(5),0));
            if(issue!=null)content.addView(label("SKIPPED: "+issue,12,DANGER,true),spacing(dp(5),0));
            else if(!p.selected)content.addView(label("Not selected",12,MUTED,false),spacing(dp(5),0));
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
        if(!canSave()){showSaveBlocker();return;}
        final long approvedRevision=revision;
        final PresetCore.Plan toCommit=currentPlan;
        final List<PresetCore.Proposal> approved=copyProposals();
        java.util.Set<String> valid=new java.util.HashSet<>();
        for(PresetCore.Proposal p:toCommit.moves)valid.add(p.entry.path);
        for(PresetCore.Proposal p:approved)if(!valid.contains(p.entry.path)){
            p.skipReason=p.selected?toCommit.itemErrors.get(p.entry.path):"Not selected";
            p.selected=false;
        }
        final int omitted=approved.size()-toCommit.moves.size();
        new AlertDialog.Builder(this).setTitle("Save "+toCommit.moves.size()+" file changes?")
            .setMessage("Only the valid, selected changes shown in the preview will be attempted."
                +(omitted>0?"\n\n"+omitted+" file(s) will be skipped.":"")
                +"\n\nNew folders are created only if enabled. Existing files are never overwritten."
                +" If a file becomes blocked during saving, it and dependent moves will be skipped if safe to do so."
                +"\n\nResults and skip reasons are recorded in History.")
            .setNegativeButton("Keep reviewing",null)
            .setPositiveButton("Save now",(d,w)->{
                if(revision!=approvedRevision || !canSave()){
                    new AlertDialog.Builder(this).setTitle("Preview changed")
                        .setMessage("Review the current preview and tap Save changes again.")
                        .setPositiveButton("OK",null).show();
                    return;
                }
                performSave(approved);
            }).show();
    }
    private void performSave(List<PresetCore.Proposal> approved) {
        busy=true;updateSaveAppearance();
        TextView message=label("Checking files…",14,FG,false);
        message.setPadding(dp(20),dp(20),dp(20),dp(20));
        AlertDialog progress=new AlertDialog.Builder(this).setTitle("Saving")
            .setView(message).setMessage("Do not close the app while saving.")
            .setCancelable(false).create();
        progress.show();
        final Path root=sourceFolder.toPath();
        final List<RenameCore.Entry> original=snapshot;
        final String find=regex,replace=replacement;
        final boolean ci=ignoreCase,mkdir=createFolders;
        worker.execute(()->{
            try {
                final long[] lastUpdate={0};
                OperationHistory.Batch result=history.savePartial(root,original,approved,find,replace,ci,mkdir,
                    update->{
                        long now=android.os.SystemClock.elapsedRealtime();
                        if(now-lastUpdate[0]>=80){
                            lastUpdate[0]=now;main.post(()->message.setText(update));
                        }
                    });
                main.post(()->{
                    busy=false;progress.dismiss();snapshot=new ArrayList<>();
                    proposals=new ArrayList<>();currentPlan=null;
                    showEditor();
                    new AlertDialog.Builder(this).setTitle(result.selectedCount()>0?"Saved":"No files changed")
                        .setMessage(result.selectedCount()+" file(s) renamed or moved.\n"
                            +result.skippedCount()+" file(s) skipped.\n\n"
                            +"See History for the original paths, successful changes, and individual skip reasons.")
                        .setNeutralButton("View history",(d,w)->showHistory())
                        .setPositiveButton("Done",null).show();
                });
            }catch(Exception ex){main.post(()->{
                busy=false;progress.dismiss();saveNeedsPreview=true;currentPlan=null;
                validationFailure=ex.getMessage()==null?ex.getClass().getSimpleName():ex.getMessage();
                problems.setTextColor(DANGER);problems.setText("Save failed. Preview again.\n"+validationFailure);
                updateSaveAppearance();
                new AlertDialog.Builder(this).setTitle("Unable to save")
                    .setMessage(validationFailure+"\n\nReview your files before trying again. Run a fresh preview, or open History if recovery is required.")
                    .setPositiveButton("OK",null).show();
            });}
        });
    }

    private List<Path> storagePaths() {
        List<Path> volumes=new ArrayList<>();
        volumes.add(Environment.getExternalStorageDirectory().toPath().toAbsolutePath().normalize());
        File[] files=getExternalFilesDirs(null);
        if(files!=null)for(File f:files)if(f!=null){
            String path=f.getAbsolutePath();int at=path.indexOf("/Android/");
            if(at>0){Path volume=Paths.get(path.substring(0,at));
                if(java.nio.file.Files.isDirectory(volume)&&!volumes.contains(volume))volumes.add(volume);}
        }
        return volumes;
    }
    private String date(long time){
        return java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM,
            java.text.DateFormat.SHORT).format(new java.util.Date(time));
    }
    private void historyFrame(String heading,int page) {
        previewing=false;historyPage=page;++revision;
        rootView=vertical();rootView.setBackgroundColor(BG);displayRoot(dp(14),dp(8),dp(14),dp(12));
        LinearLayout bar=horizontal();Button back=button("Back",false);
        back.setOnClickListener(v->{if(busy)return;if(page==1)showEditor();else showHistory();});
        bar.addView(back);bar.addView(label(heading,22,FG,true),new LinearLayout.LayoutParams(0,-2,1));
        rootView.addView(bar,spacing(0,dp(10)));
    }
    private ListView textRows(List<String> entries,Consumer<Integer> tap) {
        ListView list=new ListView(this);list.setDivider(null);list.setDividerHeight(dp(7));
        list.setFastScrollEnabled(true);
        list.setAdapter(new BaseAdapter(){
            public int getCount(){return entries.size();}
            public Object getItem(int i){return entries.get(i);}
            public long getItemId(int i){return i;}
            public View getView(int i,View old,ViewGroup parent){
                TextView text=label(entries.get(i),14,FG,false);
                text.setPadding(dp(12),dp(12),dp(12),dp(12));
                text.setBackground(round(PANEL,BORDER,dp(10)));return text;
            }
        });
        if(tap!=null)list.setOnItemClickListener((p,v,i,id)->tap.accept(i));
        rootView.addView(list,new LinearLayout.LayoutParams(-1,0,1));
        return list;
    }
    private void showHistory(){
        if(busy)return;
        historyFrame("Operation History",1);
        rootView.addView(label("Loading saved operations…",14,MUTED,false));
        busy=true;
        worker.execute(()->{
            try{
                List<OperationHistory.Batch> all=history.list();
                main.post(()->{busy=false;renderHistory(all);});
            }catch(Exception e){main.post(()->{busy=false;error("Cannot read History: "+e.getMessage());});}
        });
    }
    private String status(OperationHistory.Batch b,java.util.Set<String> undone){
        if(undone.contains(b.id))return "Undone";
        if(b.status.equals("Completed"))return b.undoOf.isEmpty()?"Saved":"Undo completed";
        return b.status.equals("Interrupted")?"Interrupted • recovery needed":"Failed • restored";
    }
    private void renderHistory(List<OperationHistory.Batch> all){
        historyFrame("Operation History",1);
        java.util.Set<String> undone=OperationHistory.undone(all);
        List<String> labels=new ArrayList<>();
        for(OperationHistory.Batch b:all)labels.add(date(b.time)+"\n"+status(b,undone)
            +"  ·  "+b.selectedCount()+" selected  ·  "+b.skippedCount()+" skipped"
            +"\n"+(b.undoOf.isEmpty()?b.find:"Reversal of an earlier operation"));
        if(all.isEmpty())rootView.addView(label("No recorded operations yet. New saves from this screen will appear here. Earlier app versions and legacy tools are not recorded.",14,MUTED,false));
        else rootView.addView(label("Tap any operation to see its paths, reuse its expressions, or undo it. Undo runs newest first.",13,MUTED,false),spacing(0,dp(8)));
        textRows(labels,i->showHistoryDetail(all,all.get(i)));
        Button export=button("Export history (JSON)",false);export.setOnClickListener(v->{
            Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);intent.setType("application/json");
            intent.putExtra(Intent.EXTRA_TITLE,"PathShift-history.json");
            startActivityForResult(intent,810);
        });rootView.addView(export);
    }
    private void showHistoryDetail(List<OperationHistory.Batch> all,OperationHistory.Batch b){
        historyFrame("Operation details",2);
        java.util.Set<String> undone=OperationHistory.undone(all);
        rootView.addView(label(date(b.time)+"  ·  "+status(b,undone),15,ACCENT,true));
        rootView.addView(label(b.selectedCount()+" selected · "+b.skippedCount()+" skipped\nFind: "+b.find
            +"\nReplace: "+b.replacement,13,MUTED,false),spacing(dp(6),dp(8)));
        List<String> rows=new ArrayList<>();
        for(OperationHistory.Row r:b.rows)rows.add((!r.selected?"Skipped":b.status.equals("Completed")?"Changed":
            r.pending>=0?"Location uncertain":r.state==1?"Staged":r.state==2?"Moved":"Original")
            +"\n"+r.from+"\n→  "+r.to+(r.skipReason.isEmpty()?"":"\nReason: "+r.skipReason));
        for(Path p:b.created.keySet())rows.add("Created folder\n"+p);
        for(String n:b.notes)rows.add("Log\n"+n);
        if(b.status.equals("Interrupted"))rows.add("Recovery staging folder\n"+b.stage);
        textRows(rows,null);
        if(b.status.equals("Interrupted")){
            Button recovery=button("Preview recovery",true);rootView.addView(recovery);
            recovery.setOnClickListener(v->showRecoveryPreview(b));
        }else if(b.status.equals("Completed")&&b.undoOf.isEmpty()&&!undone.contains(b.id)&&b.selectedCount()>0){
            Button undo=button("Preview undo through this operation",true);rootView.addView(undo);
            undo.setOnClickListener(v->previewUndo(b.id));
        }
        if(b.undoOf.isEmpty()){
            Button reuse=button("Use expressions again",false);rootView.addView(reuse);
            reuse.setOnClickListener(v->{regex=b.find;replacement=b.replacement;ignoreCase=b.ignoreCase;
                createFolders=b.createFolders;showEditor();rememberInputs();});
        }
    }
    private void previewUndo(String id){
        if(busy)return;busy=true;
        worker.execute(()->{
            try{
                List<OperationHistory.Batch> todo=history.undoThrough(id);
                String problem=null;
                try{history.validateUndoSequence(todo);}catch(IOException e){problem=e.getMessage();}
                final String blocker=problem;
                main.post(()->{busy=false;showUndoPreview(todo,blocker);});
            }catch(Exception e){main.post(()->{busy=false;error(e.getMessage());});}
        });
    }
    private void showUndoPreview(List<OperationHistory.Batch> todo,String blocker){
        historyFrame("Review undo",3);
        rootView.addView(label(todo.size()+" operation(s), newest first. Paths are checked in advance and again before each reversal. If anything changes, the remaining operations stop. No existing file will be overwritten.",13,MUTED,false),spacing(0,dp(7)));
        if(blocker!=null)rootView.addView(label("Cannot undo: "+blocker,14,DANGER,true),spacing(0,dp(7)));
        List<String> rows=new ArrayList<>(),ids=new ArrayList<>();
        for(OperationHistory.Batch b:todo){
            ids.add(b.id);
            rows.add("Reverse operation from "+date(b.time));
            for(OperationHistory.Row r:b.rows)if(r.selected)rows.add(r.to+"\n→  "+r.from);
            for(Path p:b.created.keySet())rows.add("Remove if still empty and unchanged\n"+p);
        }
        textRows(rows,null);
        Button undo=button("Undo changes",true);undo.setEnabled(blocker==null);rootView.addView(undo);
        undo.setOnClickListener(v->new AlertDialog.Builder(this).setTitle("Undo these operations?")
            .setMessage("Reverse the displayed operations, newest first. No overwrite is allowed. Each reversal is itself recorded.")
            .setNegativeButton("Keep reviewing",null).setPositiveButton("Undo now",(d,w)->{
                runHistoryAction("Undoing",listener->history.undo(ids,listener)+" file moves reversed.");
            }).show());
    }
    private void showRecoveryPreview(OperationHistory.Batch b){
        historyFrame("Review recovery",3);
        rootView.addView(label("Recovery attempts to restore the original paths of this interrupted operation. Ambiguous or changed files block recovery instead of being overwritten.",13,MUTED,false));
        List<String> rows=new ArrayList<>();
        for(int i=0;i<b.rows.size();i++){
            OperationHistory.Row r=b.rows.get(i);
            if(!r.selected)continue;
            rows.add((r.pending>=0?"Verify interrupted move:\n"+b.location(i,r.state)+" OR "+b.location(i,r.pending)
                :b.location(i,r.state).toString())+"\n→  "+r.from);
        }
        textRows(rows,null);
        Button restore=button("Restore originals",true);rootView.addView(restore);
        restore.setOnClickListener(v->new AlertDialog.Builder(this).setTitle("Recover interrupted operation?")
            .setMessage("Restore files without overwriting existing files.")
            .setNegativeButton("Cancel",null).setPositiveButton("Recover now",(d,w)->{
                runHistoryAction("Recovering",listener->{history.recover(b.id,listener);return "Original paths restored.";});
            }).show());
    }
    private interface HistoryWork {String run(PresetCommit.Listener listener)throws IOException;}
    private void runHistoryAction(String title,HistoryWork action){
        if(busy)return;if(!hasFileAccess()){requestAccess();return;}
        busy=true;TextView msg=label("Verifying paths…",14,FG,false);msg.setPadding(dp(20),dp(20),dp(20),dp(20));
        AlertDialog progress=new AlertDialog.Builder(this).setTitle(title).setView(msg).setCancelable(false).create();
        progress.show();
        worker.execute(()->{
            try{
                String result=action.run(update->main.post(()->msg.setText(update)));
                main.post(()->{busy=false;progress.dismiss();showHistory();new AlertDialog.Builder(this)
                    .setTitle("Done").setMessage(result).setPositiveButton("OK",null).show();});
            }catch(Exception e){main.post(()->{busy=false;progress.dismiss();showHistory();error(e.getMessage());});}
        });
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request!=810||result!=RESULT_OK||data==null||data.getData()==null)return;
        Uri uri=data.getData();busy=true;
        worker.execute(()->{
            try(java.io.OutputStream out=getContentResolver().openOutputStream(uri,"w")){
                if(out==null)throw new IOException("Could not open export file.");
                history.export(out);
                main.post(()->{busy=false;toast("History exported.");});
            }catch(Exception e){main.post(()->{busy=false;error("Export failed: "+e.getMessage());});}
        });
    }


    private Path cleanupLogDir(){return getFilesDir().toPath().resolve("cleanup-history");}
    private void maintenanceFrame(String heading,int page){
        previewing=false;historyPage=0;maintenancePage=page;++revision;
        rootView=vertical();rootView.setBackgroundColor(BG);displayRoot(dp(16),dp(10),dp(16),dp(12));
        LinearLayout bar=horizontal();Button back=button("Back",false);
        bar.addView(back);back.setOnClickListener(v->{if(!busy)onBackPressed();});
        TextView title=label(heading,22,FG,true);title.setPadding(dp(10),0,0,0);
        bar.addView(title,new LinearLayout.LayoutParams(0,-2,1));rootView.addView(bar,spacing(0,dp(14)));
    }
    private void showMaintenanceEditor(boolean duplicates){
        duplicateTool=duplicates;
        maintenanceFrame(duplicates?"Find duplicate files":"Find empty folders",1);
        rootView.addView(label("PARENT FOLDER",12,MUTED,true));
        LinearLayout folder=card();
        TextView selected=label(maintenanceParent.getAbsolutePath(),14,FG,false);selected.setTextIsSelectable(true);
        folder.addView(selected);Button choose=button("Choose parent folder",false);folder.addView(choose,spacing(dp(8),0));
        choose.setOnClickListener(v->browseFolders(maintenanceParent,p->{
            maintenanceParent=p;
            getPreferences(MODE_PRIVATE).edit().putString("maintenance_parent",p.getAbsolutePath()).apply();
            selected.setText(p.getAbsolutePath());
        }));
        rootView.addView(folder,spacing(dp(8),dp(16)));
        rootView.addView(label(duplicates?
            "Search the selected folder and every subfolder for identical contents, regardless of filename or extension. Same-size files are compared locally with SHA-256. Nothing is deleted.":
            "Find empty subfolders at any depth, including folders that will become empty after their empty children are removed. The selected parent stays. Files, links, protected folders, and unreadable folders are preserved.",14,MUTED,false));
        rootView.addView(new View(this),new LinearLayout.LayoutParams(1,0,1));
        if(!duplicates){
            Button logs=button("Cleanup history",false);logs.setOnClickListener(v->showCleanupHistory());
            rootView.addView(logs,spacing(0,dp(8)));
        }
        Button scan=button(duplicates?"Find duplicates":"Preview empty folders",true);
        rootView.addView(scan,new LinearLayout.LayoutParams(-1,dp(52)));
        scan.setOnClickListener(v->beginMaintenance());
    }
    private boolean allowedMaintenanceRoot(Path root){
        for(Path volume:storagePaths())if(root.startsWith(volume.toAbsolutePath().normalize()))return true;
        return false;
    }
    private MaintenanceCore.Progress maintenanceProgress(TextView message){
        final long[] last={0};
        return update->{long now=android.os.SystemClock.elapsedRealtime();
            if(now-last[0]>=100){last[0]=now;main.post(()->message.setText(update));}
        };
    }
    private void beginMaintenance(){
        if(busy)return;
        if(!hasFileAccess()){requestAccess();return;}
        final Path parent=maintenanceParent.toPath().toAbsolutePath().normalize();
        if(!allowedMaintenanceRoot(parent)){error("Choose a folder within an accessible storage volume.");return;}
        final boolean duplicates=duplicateTool;
        busy=true;cancelScan.set(false);
        TextView message=label("Scanning folders…",14,FG,false);message.setPadding(dp(20),dp(20),dp(20),dp(20));
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle(duplicates?"Finding duplicates":"Finding empty folders")
            .setView(message).setNegativeButton("Cancel",(d,w)->cancelScan.set(true)).create();
        dialog.setCanceledOnTouchOutside(false);dialog.setOnCancelListener(d->cancelScan.set(true));dialog.show();
        worker.execute(()->{
            try{
                if(duplicates){
                    MaintenanceCore.DuplicateResult result=MaintenanceCore.findDuplicates(parent,cancelScan,maintenanceProgress(message));
                    main.post(()->{busy=false;dialog.dismiss();if(!cancelScan.get())showDuplicateResults(result);});
                }else{
                    MaintenanceCore.EmptyResult result=MaintenanceCore.findEmpty(parent,cancelScan,maintenanceProgress(message));
                    main.post(()->{busy=false;dialog.dismiss();if(!cancelScan.get())showEmptyPreview(result);});
                }
            }catch(Exception ex){main.post(()->{busy=false;dialog.dismiss();
                if(!cancelScan.get())error("Scan failed: "+ex.getMessage());});}
        });
    }
    private void showWarnings(List<String> warnings){
        if(warnings.isEmpty())return;
        Button details=button(warnings.size()+" scan warning(s) — view",false);
        details.setTextColor(DANGER);
        details.setOnClickListener(v->new AlertDialog.Builder(this).setTitle("Scan warnings")
            .setItems(warnings.toArray(new String[0]),null).setPositiveButton("OK",null).show());
        rootView.addView(details,spacing(dp(6),dp(6)));
    }
    private void showEmptyPreview(MaintenanceCore.EmptyResult result){
        maintenanceFrame("Review empty folders",2);
        TextView count=label("",14,FG,true);rootView.addView(count);
        rootView.addView(label("Parent (kept): "+result.root+"\nOnly empty directories will be removed, deepest first.",12,MUTED,false),spacing(dp(5),dp(7)));
        showWarnings(result.warnings);
        LinearLayout controls=horizontal();Button all=button("Select all",false),none=button("Select none",false);
        controls.addView(all,new LinearLayout.LayoutParams(0,-2,1));controls.addView(none,new LinearLayout.LayoutParams(0,-2,1));
        if(!result.folders.isEmpty())rootView.addView(controls,spacing(0,dp(7)));
        ListView list=new ListView(this);list.setDivider(null);list.setDividerHeight(dp(6));list.setFastScrollEnabled(true);
        Button delete=button("Delete selected",true);
        Runnable refresh=()->{
            int selectedCount=0;for(MaintenanceCore.Folder f:result.folders)if(f.selected)selectedCount++;
            count.setText(result.folders.size()+" empty subfolder(s) · "+selectedCount+" selected");
            delete.setEnabled(selectedCount>0);delete.setAlpha(selectedCount>0?1f:0.45f);
        };
        BaseAdapter adapter=new BaseAdapter(){
            public int getCount(){return result.folders.size();}
            public Object getItem(int i){return result.folders.get(i);}
            public long getItemId(int i){return i;}
            public View getView(int i,View old,ViewGroup parent){
                MaintenanceCore.Folder f=result.folders.get(i);
                LinearLayout row=horizontal();row.setPadding(dp(8),dp(8),dp(8),dp(8));row.setBackground(round(PANEL,BORDER,dp(9)));
                CheckBox check=new CheckBox(SimpleRenameActivity.this);check.setChecked(f.selected);
                check.setButtonTintList(ColorStateList.valueOf(ACCENT));row.addView(check);
                TextView path=label(f.path.toString(),13,FG,false);row.addView(path,new LinearLayout.LayoutParams(0,-2,1));
                check.setOnCheckedChangeListener((v,checked)->{f.selected=checked;refresh.run();});
                path.setOnClickListener(v->check.setChecked(!check.isChecked()));
                return row;
            }
        };
        list.setAdapter(adapter);
        rootView.addView(list,new LinearLayout.LayoutParams(-1,0,1));
        if(result.folders.isEmpty())rootView.addView(label("No empty subfolders found.",14,MUTED,false),spacing(0,dp(10)));
        all.setOnClickListener(v->{for(MaintenanceCore.Folder f:result.folders)f.selected=true;adapter.notifyDataSetChanged();refresh.run();});
        none.setOnClickListener(v->{for(MaintenanceCore.Folder f:result.folders)f.selected=false;adapter.notifyDataSetChanged();refresh.run();});
        rootView.addView(delete,new LinearLayout.LayoutParams(-1,dp(52)));refresh.run();
        delete.setOnClickListener(v->{
            List<MaintenanceCore.Folder> approved=new ArrayList<>();
            for(MaintenanceCore.Folder f:result.folders)if(f.selected)approved.add(new MaintenanceCore.Folder(f.path,f.key));
            if(approved.isEmpty())return;
            new AlertDialog.Builder(this).setTitle("Delete "+approved.size()+" empty folder(s)?")
                .setMessage("Only the selected directories will be checked and removed if still empty. "
                    +"The selected parent and all files will stay. A folder that becomes nonempty or cannot be removed will be skipped. "
                    +"Cleanup paths and outcomes are recorded separately in Cleanup history; folder deletion is not part of rename Undo.")
                .setNegativeButton("Keep reviewing",null).setPositiveButton("Delete now",(d,w)->performCleanup(result.root,approved)).show();
        });
    }
    private void performCleanup(Path parent,List<MaintenanceCore.Folder> approved){
        if(busy)return;if(!hasFileAccess()){requestAccess();return;}
        busy=true;TextView message=label("Checking selected folders…",14,FG,false);
        message.setPadding(dp(20),dp(20),dp(20),dp(20));
        AlertDialog progress=new AlertDialog.Builder(this).setTitle("Removing empty folders").setView(message)
            .setCancelable(false).create();progress.show();
        worker.execute(()->{
            try{
                history.checkReady();
                MaintenanceCore.CleanupResult result=MaintenanceCore.cleanup(parent,approved,cleanupLogDir(),maintenanceProgress(message));
                main.post(()->{busy=false;progress.dismiss();showCleanupResult(result);});
            }catch(Exception ex){main.post(()->{busy=false;progress.dismiss();showMaintenanceEditor(false);
                error("Cleanup stopped: "+ex.getMessage()+"\nReview Cleanup history for any folders already removed.");});}
        });
    }
    private void showCleanupResult(MaintenanceCore.CleanupResult result){
        maintenanceFrame("Cleanup results",2);
        rootView.addView(label(result.deleted+" deleted · "+result.skipped+" skipped",18,FG,true),spacing(0,dp(8)));
        rootView.addView(label("Only empty folders were removed. All outcomes are in Cleanup history.",13,MUTED,false),spacing(0,dp(8)));
        textRows(result.outcomes,null);
        Button done=button("Done",true);done.setOnClickListener(v->showMaintenanceEditor(false));rootView.addView(done);
    }
    private void showCleanupHistory(){
        if(busy)return;
        maintenanceFrame("Cleanup history",3);busy=true;
        rootView.addView(label("Loading cleanup logs…",14,MUTED,false));
        worker.execute(()->{
            try{
                List<MaintenanceCore.CleanupRecord> all=MaintenanceCore.cleanupHistory(cleanupLogDir());
                main.post(()->{
                    busy=false;maintenanceFrame("Cleanup history",3);
                    List<String> rows=new ArrayList<>();
                    for(MaintenanceCore.CleanupRecord r:all)rows.add(date(r.time)+"\n"+r.root+"\n"
                        +r.deleted+" deleted · "+r.skipped+" skipped"+(r.complete?"":" · interrupted"));
                    if(rows.isEmpty())rootView.addView(label("No empty-folder cleanups recorded yet.",14,MUTED,false));
                    textRows(rows,i->showCleanupRecord(all.get(i)));
                });
            }catch(Exception e){main.post(()->{busy=false;error("Cannot read cleanup logs: "+e.getMessage());});}
        });
    }
    private void showCleanupRecord(MaintenanceCore.CleanupRecord r){
        maintenanceFrame("Cleanup details",4);
        rootView.addView(label(date(r.time)+"\n"+r.root+"\n"+r.deleted+" deleted · "+r.skipped+" skipped"
            +(r.complete?"":" · "+r.unknown+" unconfirmed"),14,FG,true),spacing(0,dp(7)));
        textRows(r.outcomes,null);
    }
    private String humanBytes(long n){
        if(n<1024)return n+" B";
        double size=n;String[] units={"B","KB","MB","GB","TB"};int i=0;
        while(size>=1024&&i<units.length-1){size/=1024;i++;}
        return String.format(Locale.ROOT,"%.1f %s",size,units[i]);
    }
    private void showDuplicateResults(MaintenanceCore.DuplicateResult result){
        maintenanceFrame("Duplicate files",2);
        rootView.addView(label(result.groups.size()+" duplicate group(s) · "+result.copies()+" files",18,FG,true),spacing(0,dp(7)));
        rootView.addView(label(result.filesChecked+" files checked · "+result.filesHashed+" contents compared\nSHA-256 matches, regardless of filename. Tap a file to copy its full path. Nothing was deleted.",13,MUTED,false),spacing(0,dp(7)));
        showWarnings(result.warnings);
        List<String> rows=new ArrayList<>();List<Path> paths=new ArrayList<>();int group=0;
        for(MaintenanceCore.DuplicateGroup g:result.groups){
            rows.add("GROUP "+(++group)+" · "+g.paths.size()+" identical files · "+humanBytes(g.size)+" each");paths.add(null);
            for(Path p:g.paths){rows.add(p.toString());paths.add(p);}
        }
        if(rows.isEmpty())rootView.addView(label("No duplicate files found.",14,MUTED,false),spacing(dp(7),0));
        textRows(rows,i->{
            Path path=paths.get(i);if(path==null)return;
            android.content.ClipboardManager clipboard=(android.content.ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
            if(clipboard!=null){clipboard.setPrimaryClip(android.content.ClipData.newPlainText("File path",path.toString()));toast("File path copied.");}
        });
        Button done=button("Done",true);done.setOnClickListener(v->showMaintenanceEditor(true));rootView.addView(done);
    }

    private boolean hasFileAccess() {
        return Build.VERSION.SDK_INT<30 || Environment.isExternalStorageManager();
    }
    private void requestAccess() {
        if(hasFileAccess()){toast("File access is enabled.");return;}
        new AlertDialog.Builder(this).setTitle("Allow file management")
            .setMessage("PathShift needs Android's All files access permission to rename "
                +"files within the folder you choose. Renaming and folder cleanup use paths and metadata only; the duplicate finder reads candidate files locally to compare their contents.")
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
            v.setPadding(left+safe.left,top+safe.top,right+safe.right,bottom+safe.bottom);
            return insets;
        });
        else rootView.setPadding(left,top,right,bottom);
        setContentView(rootView);
        rootView.requestApplyInsets();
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
