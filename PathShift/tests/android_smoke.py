#!/usr/bin/env python3
"""Exercise read-only Find, then regex Preview and Save on a disposable Android emulator."""
import pathlib
import atexit
import re
import subprocess
import time
import xml.etree.ElementTree as ET

ROOT=pathlib.Path(__file__).resolve().parents[1]
OUTPUT=ROOT/'device-proof'
OUTPUT.mkdir(exist_ok=True)

@atexit.register
def gather_diagnostics():
    try:
        with (OUTPUT/'android-runtime-all.txt').open('w') as log:
            subprocess.run(['adb','logcat','-d','-s','AndroidRuntime:E','ActivityTaskManager:W','WindowManager:W'],
                           stdout=log,stderr=subprocess.DEVNULL,timeout=20)
        with (OUTPUT/'last-screen.png').open('wb') as screenshot:
            subprocess.run(['adb','exec-out','screencap','-p'],
                           stdout=screenshot,stderr=subprocess.DEVNULL,timeout=20)
    except Exception:
        pass


def adb(*args, check=True):
    x=subprocess.run(['adb',*args],capture_output=True,text=True,check=check,timeout=180 if args[0]=='install' else 60)
    return x.stdout.strip()


def wait_for_shared_storage(folder):
    """Emulator boot_completed can precede the shared-storage FUSE mount."""
    end=time.time()+150
    while time.time()<end:
        boot=adb('shell','getprop','sys.boot_completed',check=False)
        mounted=subprocess.run(['adb','shell','ls','/sdcard/Download'],capture_output=True,text=True,timeout=20)
        if boot.strip()=='1' and mounted.returncode==0:
            subprocess.run(['adb','shell','mkdir','-p',folder],capture_output=True,timeout=20)
            probe=subprocess.run(['adb','shell','ls',folder],capture_output=True,timeout=20)
            if probe.returncode==0:return
        time.sleep(3)
    raise RuntimeError('Android emulator shared storage was not usable after boot')


def push_fixture(local,remote):
    last=''
    for attempt in range(10):
        result=subprocess.run(['adb','push',str(local),remote],capture_output=True,text=True,timeout=30)
        if result.returncode==0:return
        last=(result.stdout+' '+result.stderr).strip()
        time.sleep(2)
    raise RuntimeError('Could not write emulator fixture after retries: '+last)

def xml():
    adb('shell','uiautomator','dump','/sdcard/window.xml')
    raw=adb('exec-out','cat','/sdcard/window.xml')
    (OUTPUT/'ui-hierarchy.xml').write_text(raw)
    return ET.fromstring(raw)


def nodes(root): return list(root.iter('node'))


def center(n):
    nums=list(map(int,re.findall(r'\d+',n.attrib['bounds'])))
    assert len(nums)==4,nums
    return ((nums[0]+nums[2])//2,(nums[1]+nums[3])//2)


def tap(n):
    x,y=center(n)
    adb('shell','input','tap',str(x),str(y))
    time.sleep(0.4)


def by_text(text,wait=35):
    end=time.time()+wait
    while time.time()<end:
        root=xml()
        visible=[n.attrib.get('text','') for n in nodes(root)]
        hits=[n for n in nodes(root) if n.attrib.get('text','').casefold()==text.casefold()]
        if hits:return hits[0]
        if any("isn't responding" in t or "not responding" in t for t in visible):
            # Android emulator system launcher occasionally ANRs before PathShift draws.
            close=[n for n in nodes(root) if n.attrib.get('text')=='Close app']
            if close:
                tap(close[0])
                adb('shell','am','start','-W','-n','com.pathshift.app/.MainActivity',check=False)
                time.sleep(1)
                continue
            wait_nodes=[n for n in nodes(root) if n.attrib.get('text')=='Wait']
            if wait_nodes: tap(wait_nodes[0]); continue
        time.sleep(1)
    text_seen=[n.attrib.get('text','') for n in nodes(xml()) if n.attrib.get('text')]
    raise AssertionError(f'Could not find {text!r}. Visible text: {text_seen[:50]}')


def capture(name):
    with (OUTPUT/name).open('wb') as f:
        subprocess.run(['adb','exec-out','screencap','-p'],check=True,stdout=f,timeout=25)


print('Install/launch')
adb('install','-r',str(ROOT/'dist'/'PathShift-0.7.0.apk'))
wait_for_shared_storage('/sdcard/Download/PathShiftSmoke')
# The emulator may ignore the package-scoped appop when Android's shared-storage
# service has not finished booting. Grant the UID-scoped op and restart the app.
adb('shell','appops','set','--uid','com.pathshift.app','MANAGE_EXTERNAL_STORAGE','allow')
adb('shell','appops','set','com.pathshift.app','MANAGE_EXTERNAL_STORAGE','allow')
permission=adb('shell','appops','get','--uid','com.pathshift.app','MANAGE_EXTERNAL_STORAGE',check=False)
print('File management appop:', permission)
adb('shell','am','force-stop','com.pathshift.app',check=False)
fixture=OUTPUT/'ps_test_file.txt'
fixture.write_text('test-fixture')
push_fixture(fixture,'/sdcard/Download/PathShiftSmoke/ps_test_file.txt')
adb('shell','am','start','-W','-n','com.pathshift.app/.MainActivity')
by_text('Rename by regex')
capture('01-editor.png')

print('Select a small test folder')
tap(by_text('Browse'))
# Select Download, then PathShiftSmoke, and use it.
by_text('Download/')
tap(by_text('Download/'))
tap(by_text('PathShiftSmoke/'))
tap(by_text('Use this folder'))

print('Search without changing files')
tap(by_text('Find'))
by_text('Find files & folders')
page=xml()
edits=[n for n in nodes(page) if n.attrib.get('class')=='android.widget.EditText']
assert len(edits)>=1, 'Expected Find expression field'
tap(edits[0]);adb('shell','input','text','ps_test')
adb('shell','input','keyevent','4')
capture('02-find-editor.png')
tap(by_text('Find matches'))
by_text('Search results')
by_text('ps_test_file.txt')
assert not any(n.attrib.get('text','') == 'Save changes' for n in nodes(xml())), 'Find unexpectedly shows Save'
assert 'ps_test_file.txt' in adb('shell','ls','/sdcard/Download/PathShiftSmoke'), 'Find modified files!'
capture('02-find.png')

print('Transfer regex to Rename, then preview')
tap(by_text('Use in Rename'))
by_text('Rename by regex')
page=xml()
edits=[n for n in nodes(page) if n.attrib.get('class')=='android.widget.EditText']
assert len(edits)>=2, f'Expected 2 rename edit fields; found {len(edits)}'
assert edits[0].attrib.get('text') == 'ps_test', 'Find expression was not transferred to Rename'
tap(edits[1]);adb('shell','input','text','renamed')
adb('shell','input','keyevent','4')
tap(by_text('Preview changes'))
by_text('Review changes')
by_text('View all 1 affected paths')
by_text('→  renamed_file.txt')
assert 'ps_test_file.txt' in adb('shell','ls','/sdcard/Download/PathShiftSmoke'), 'Preview modified files!'
capture('03-preview.png')

print('Confirm Save')
tap(by_text('Save changes'))
tap(by_text('Save now'))
by_text('Saved')
files=adb('shell','ls','/sdcard/Download/PathShiftSmoke')
assert 'renamed_file.txt' in files, files
assert 'ps_test_file.txt' not in files, files
capture('04-saved.png')
tap(by_text('Done'))

print('Check AndroidRuntime fatal errors')
log=adb('logcat','-d','-s','AndroidRuntime:E')
(OUTPUT/'android-runtime.txt').write_text(log)
assert 'FATAL EXCEPTION' not in log, log[-5000:]

print('Preset: choose destination outside source root; preview without changing files')
fixture2=OUTPUT/'preset_file.txt'
fixture2.write_text('separate-test-fixture')
push_fixture(fixture2,'/sdcard/Download/PathShiftSmoke/preset_file.txt')
by_text('Rename by regex')
tap(by_text('Presets'))
by_text('Quick actions')
tap(by_text('Move into a new folder'))
by_text('Move into a new folder')
tap(by_text('Choose folder'))
tap(by_text('..   Go up'))
tap(by_text('Use this folder'))
capture('05-preset-editor.png')
tap(by_text('Preview changes'))
by_text('Review preset changes')
assert 'preset_file.txt' in adb('shell','ls','/sdcard/Download/PathShiftSmoke'), 'Preset preview moved a file!'
capture('06-preset-preview.png')
tap(by_text('Save changes'))
tap(by_text('Save now'))
by_text('Saved')
assert 'preset_file.txt' not in adb('shell','ls','/sdcard/Download/PathShiftSmoke'), 'Preset Save did not move file'
new_path=adb('shell','find','/sdcard/Download','-name','preset_file.txt')
assert 'New folder/preset_file.txt' in new_path, new_path
capture('07-preset-saved.png')
tap(by_text('Done'))

print('Regex-group preset: recursive source, existing and new destination folders')
adb('shell','mkdir','-p','/sdcard/Download/PathShiftSmoke/year/deep')
adb('shell','mkdir','-p','/sdcard/Download/PathShiftCategories/Mag')
regex_fixture=OUTPUT/'photo__mag__011.jpg'
regex_fixture.write_text('category-test-1')
push_fixture(regex_fixture,'/sdcard/Download/PathShiftSmoke/year/deep/photo__mag__011.jpg')
other_fixture=OUTPUT/'photo__sun__012.jpg'
other_fixture.write_text('category-test-2')
push_fixture(other_fixture,'/sdcard/Download/PathShiftSmoke/year/deep/photo__sun__012.jpg')
tap(by_text('‹ All presets'))
by_text('Quick actions')
tap(by_text('Sort by regex group'))
by_text('CATEGORY REGEX  •  $1 NAMES THE FOLDER')
tap(by_text('Choose folder'))
tap(by_text('PathShiftCategories/'))
tap(by_text('Use this folder'))
inputs=[n for n in nodes(xml()) if n.attrib.get('class')=='android.widget.EditText']
assert len(inputs)>=1, 'Category regex field missing'
tap(inputs[0])
# The Android shell needs its parentheses protected; check the resulting actual text.
adb('shell','input','text',"'__([a-z]+)__'")
entered=[n for n in nodes(xml()) if n.attrib.get('class')=='android.widget.EditText']
assert entered[0].attrib.get('text')=='__([a-z]+)__', 'Regex typing failed: '+repr(entered[0].attrib.get('text'))
adb('shell','input','keyevent','4')
capture('08-regex-group-editor.png')
tap(by_text('Preview changes'))
by_text('Review preset changes')
assert 'photo__mag__011.jpg' in adb('shell','ls','/sdcard/Download/PathShiftSmoke/year/deep'), 'Preview modified Mag file'
assert 'photo__sun__012.jpg' in adb('shell','ls','/sdcard/Download/PathShiftSmoke/year/deep'), 'Preview modified Sun file'
assert not adb('shell','ls','/sdcard/Download/PathShiftCategories').splitlines().__contains__('sun'), 'Preview created missing category'
capture('09-regex-group-preview.png')
tap(by_text('Save changes'))
tap(by_text('Save now'))
by_text('Saved')
assert 'photo__mag__011.jpg' in adb('shell','ls','/sdcard/Download/PathShiftCategories/Mag')
assert 'photo__sun__012.jpg' in adb('shell','ls','/sdcard/Download/PathShiftCategories/sun')
assert 'photo__mag__011.jpg' not in adb('shell','ls','/sdcard/Download/PathShiftSmoke/year/deep')
assert 'photo__sun__012.jpg' not in adb('shell','ls','/sdcard/Download/PathShiftSmoke/year/deep')
capture('10-regex-group-saved.png')
tap(by_text('Done'))

print('Nested destination: source parent includes the output FB directory')
adb('shell','mkdir','-p','/sdcard/Download/PathShiftSmoke/FB/Mag')
adb('shell','mkdir','-p','/sdcard/Download/PathShiftSmoke/year/deep')
already=OUTPUT/'old__mag__099.jpg'
already.write_text('existing-destination-content')
push_fixture(already,'/sdcard/Download/PathShiftSmoke/FB/Mag/old__mag__099.jpg')
new_mag=OUTPUT/'new__mag__021.jpg'
new_mag.write_text('nested-source-mag')
push_fixture(new_mag,'/sdcard/Download/PathShiftSmoke/year/deep/new__mag__021.jpg')
new_sun=OUTPUT/'new__sun__022.jpg'
new_sun.write_text('nested-source-sun')
push_fixture(new_sun,'/sdcard/Download/PathShiftSmoke/year/deep/new__sun__022.jpg')
# The source folder remains PathShiftSmoke. Choose its own FB child
# as the category parent, instead of PathShiftCategories.
tap(by_text('Choose folder'))
tap(by_text('..   Go up'))
tap(by_text('PathShiftSmoke/'))
tap(by_text('FB/'))
tap(by_text('Use this folder'))
capture('11-nested-destination-settings.png')
tap(by_text('Preview changes'))
by_text('Review preset changes')
assert 'new__mag__021.jpg' in adb('shell','ls','/sdcard/Download/PathShiftSmoke/year/deep')
assert 'new__sun__022.jpg' in adb('shell','ls','/sdcard/Download/PathShiftSmoke/year/deep')
assert 'old__mag__099.jpg' in adb('shell','ls','/sdcard/Download/PathShiftSmoke/FB/Mag')
capture('12-nested-destination-preview.png')
tap(by_text('Save changes'))
tap(by_text('Save now'))
by_text('Saved')
assert 'new__mag__021.jpg' in adb('shell','ls','/sdcard/Download/PathShiftSmoke/FB/Mag')
assert 'new__sun__022.jpg' in adb('shell','ls','/sdcard/Download/PathShiftSmoke/FB/sun')
assert 'old__mag__099.jpg' in adb('shell','ls','/sdcard/Download/PathShiftSmoke/FB/Mag')
assert 'new__mag__021.jpg' not in adb('shell','ls','/sdcard/Download/PathShiftSmoke/year/deep')
assert 'new__sun__022.jpg' not in adb('shell','ls','/sdcard/Download/PathShiftSmoke/year/deep')
capture('13-nested-destination-saved.png')
print('PASS: Find/Rename, external destination, nested source/destination FB category sorting; no writes before Save')



# Full absolute path editor, exactly two switches, partial saves and persistent undo.
print('Simple Rename: full absolute path regex, safe partial saves, and History')
tap(by_text('Done'))
adb('shell','mkdir','-p','/sdcard/Download/PathShiftSmoke/SimpleSmoke')
for name in ('simple_photo.jpg','blocked_photo.jpg','late_photo.jpg'):
    fixture=OUTPUT/name;fixture.write_text('source-'+name)
    push_fixture(fixture,'/sdcard/Download/PathShiftSmoke/SimpleSmoke/'+name)
adb('shell','am','start','-W','-n','com.pathshift.app/.SimpleRenameActivity')
by_text('Rename files')
capture('14-simple-editor.png')
def input_paths(find,replacement):
    for index,value in enumerate([find,replacement]):
        fields=[n for n in nodes(xml()) if n.attrib.get('class')=='android.widget.EditText']
        assert len(fields)==2
        tap(fields[index])
        adb('shell','input','keyevent','123')
        old=fields[index].attrib.get('text','')
        if old.startswith('/storage/') and old not in (r'/storage/emulated/0/Download/(.*)\.jpg','/storage/emulated/0/Download/$1.png'):
            for _ in old: adb('shell','input','keyevent','67')
        adb('shell','input','text',"'"+value+"'")
        adb('shell','input','keyevent','4')
    values=[n.attrib.get('text') for n in nodes(xml()) if n.attrib.get('class')=='android.widget.EditText']
    assert values==[find,replacement], values
def contains_text(part):
    for _ in range(20):
        found=[n for n in nodes(xml()) if part in n.attrib.get('text','')]
        if found:return found[0]
        time.sleep(0.4)
    raise AssertionError('Missing text: '+part)
prefix='/storage/emulated/0/Download/PathShiftSmoke/'
src='/sdcard/Download/PathShiftSmoke/SimpleSmoke/'
out='/sdcard/Download/PathShiftSmoke/SimpleDestination/'
find=prefix+'SimpleSmoke/(SIMPLE_PHOTO|BLOCKED_PHOTO|LATE_PHOTO)[.]JPG'
dest=prefix+'SimpleDestination/$1/$1.jpg'
input_paths(find,dest)
switches=[n for n in nodes(xml()) if n.attrib.get('class')=='android.widget.Switch']
assert len(switches)==2
assert switches[0].attrib.get('checked')=='false' and switches[1].attrib.get('checked')=='true'
tap(switches[0]);tap(by_text('Preview changes'))
by_text('Review changes')
by_text('No file paths would change. Adjust the regex or replacement.')
tap(by_text('Save changes'));by_text('Cannot save yet')
by_text('No file paths would change. Adjust the regex or replacement and preview again.')
tap(by_text('OK'));tap(by_text('Edit regex'))
switches=[n for n in nodes(xml()) if n.attrib.get('class')=='android.widget.Switch']
tap(switches[0])
switches=[n for n in nodes(xml()) if n.attrib.get('class')=='android.widget.Switch']
tap(switches[1]);tap(by_text('Preview changes'));by_text('Review changes')
tap(by_text('Save changes'));by_text('Cannot save yet')
contains_text('Destination folder does not exist')
capture('15a-blocked-save-feedback.png')
tap(by_text('OK'))
assert not adb('shell','ls',out,check=False)
tap(by_text('Edit regex'))
# Create an occupied destination before preview. Other rows must remain savable.
adb('shell','mkdir','-p',out+'blocked_photo')
blocker=OUTPUT/'blocker.txt';blocker.write_text('existing-destination')
push_fixture(blocker,out+'blocked_photo/blocked_photo.jpg')
switches=[n for n in nodes(xml()) if n.attrib.get('class')=='android.widget.Switch']
tap(switches[1]);tap(by_text('Preview changes'));by_text('Review changes')
contains_text('2 ready to save. 1 problem file(s) will be skipped.')
assert 'simple_photo.jpg' in adb('shell','ls',src)
assert not adb('shell','ls',out+'simple_photo',check=False)
capture('15-simple-partial-preview.png')
tap(by_text('Select none'));by_text('Select at least one change to save.')
tap(by_text('Save changes'));by_text('Cannot save yet');by_text('Select at least one change to save.')
tap(by_text('OK'));tap(by_text('Select all'))
contains_text('2 ready to save. 1 problem file(s) will be skipped.')
tap(by_text('Save changes'));by_text('Save 2 file changes?');tap(by_text('Keep reviewing'))
assert 'simple_photo.jpg' in adb('shell','ls',src)
# A new unrelated file and a new destination collision after preview must not
# block the independent valid move. Previously excluded rows remain excluded.
extra=OUTPUT/'extra_after_preview.txt';extra.write_text('unrelated')
push_fixture(extra,src+'extra_after_preview.txt')
adb('shell','mkdir','-p',out+'late_photo')
push_fixture(blocker,out+'late_photo/late_photo.jpg')
tap(by_text('Save changes'));tap(by_text('Save now'));by_text('Saved')
contains_text('1 file(s) renamed or moved.')
contains_text('2 file(s) skipped.')
assert 'simple_photo.jpg' in adb('shell','ls',out+'simple_photo')
assert 'simple_photo.jpg' not in adb('shell','ls',src)
assert 'blocked_photo.jpg' in adb('shell','ls',src)
assert 'late_photo.jpg' in adb('shell','ls',src)
assert adb('shell','cat',out+'blocked_photo/blocked_photo.jpg')=='existing-destination'
assert adb('shell','cat',out+'late_photo/late_photo.jpg')=='existing-destination'
capture('16-simple-partial-saved.png')
tap(by_text('Done'))
adb('shell','am','force-stop','com.pathshift.app')
adb('shell','am','start','-W','-n','com.pathshift.app/.SimpleRenameActivity')
tap(by_text('History'));by_text('Operation History')
entry=[]
for attempt in range(15):
    entry=[n for n in nodes(xml()) if 'Saved  ·  1 selected' in n.attrib.get('text','')]
    if entry:break
    time.sleep(1)
assert entry,'History entry missing'
tap(entry[0]);by_text('Operation details')
contains_text('1 selected · 2 skipped')
tap(by_text('Preview undo through this operation'));by_text('Review undo')
assert 'simple_photo.jpg' in adb('shell','ls',out+'simple_photo')
capture('17-history-undo-preview.png')
tap(by_text('Undo changes'));tap(by_text('Undo now'));by_text('Done')
assert 'simple_photo.jpg' in adb('shell','ls',src),'Undo did not restore original'
assert not adb('shell','ls',out+'simple_photo',check=False),'Undo did not clean empty created folder'
assert adb('shell','cat',out+'blocked_photo/blocked_photo.jpg')=='existing-destination'
assert adb('shell','cat',out+'late_photo/late_photo.jpg')=='existing-destination'
capture('18-history-undo-saved.png')
print('PASS: blocked Save feedback, partial preview, late collision skip, history persistence and undo')

# Separate maintenance tools; no changes to regex or rename history.
print('Empty-folder cleanup and duplicate finder')
tap(by_text('OK'))
adb('shell','am','force-stop','com.pathshift.app')
adb('shell','am','start','-W','-n','com.pathshift.app/.SimpleRenameActivity')
by_text('Rename files')
maint='/sdcard/Download/MaintenanceSmoke/'
adb('shell','mkdir','-p',maint+'empty/deep',maint+'leaf',maint+'late',maint+'files/sub')
same=OUTPUT/'same.bin';same.write_text('same-content')
diff=OUTPUT/'diff.bin';diff.write_text('diff-content')
push_fixture(same,maint+'files/one.bin')
push_fixture(same,maint+'files/sub/two.jpg')
push_fixture(diff,maint+'files/sub/different.bin')
push_fixture(same,maint+'files/.hidden')
tap(by_text('More'));tap(by_text('Find empty folders'));by_text('Choose parent folder')
tap(by_text('Choose parent folder'))
# Starting folder may be the last Simple Rename root. Select internal storage
# explicitly to make the test independent of saved paths.
tap(by_text('Storage'));tap(by_text('/storage/emulated/0'))
tap(by_text('Download/'));tap(by_text('MaintenanceSmoke/'));tap(by_text('Use this folder'))
tap(by_text('Preview empty folders'));by_text('Review empty folders')
contains_text('4 empty subfolder(s)')
assert adb('shell','ls',maint+'empty')=='deep'
capture('19-empty-folders-preview.png')
# A newly arrived file cannot be deleted or cause other folders to be skipped.
push_fixture(diff,maint+'late/arrived.bin')
tap(by_text('Delete selected'));by_text('Delete 4 empty folder(s)?');tap(by_text('Delete now'))
by_text('Cleanup results');by_text('3 deleted · 1 skipped')
assert not adb('shell','ls',maint+'empty',check=False)
assert not adb('shell','ls',maint+'leaf',check=False)
assert adb('shell','cat',maint+'late/arrived.bin')=='diff-content'
assert adb('shell','cat',maint+'files/.hidden')=='same-content'
capture('20-cleanup-results.png')
tap(by_text('Done'));tap(by_text('Cleanup history'));by_text('Cleanup history');contains_text('3 deleted · 1 skipped')
tap(contains_text('3 deleted · 1 skipped'));by_text('Cleanup details')
tap(by_text('Back'));contains_text('3 deleted · 1 skipped')
tap(by_text('Back'));by_text('Choose parent folder')
tap(by_text('Back'));by_text('Rename files')
tap(by_text('More'));tap(by_text('Find duplicate files'));by_text('Choose parent folder')
tap(by_text('Find duplicates'));by_text('Duplicate files')
# same-content occurs three times; diff-content occurs twice after late arrival.
by_text('2 duplicate group(s) · 5 files')
assert adb('shell','cat',maint+'files/one.bin')=='same-content'
assert adb('shell','cat',maint+'files/sub/two.jpg')=='same-content'
assert adb('shell','cat',maint+'files/sub/different.bin')=='diff-content'
capture('21-duplicates-results.png')
print('PASS: read-only empty-folder preview, late nonempty skip, cleanup log, recursive SHA-256 duplicate groups')
