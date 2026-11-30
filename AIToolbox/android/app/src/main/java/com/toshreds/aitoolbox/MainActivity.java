package com.toshreds.aitoolbox;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.*;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.text.InputType;
import android.util.Base64;
import android.view.View;
import android.webkit.*;
import android.widget.*;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.JavaScriptReplyProxy;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://aitoolbox.local";
    private static final String PAGE = ORIGIN + "/index.html";
    private static final String SOURCE = "https://raw.githubusercontent.com/to-shreds/Misc/main/AIToolbox/web/index.html";
    private static final String API = "https://api.1min.ai";
    private static final String KEY_ALIAS = "aitoolbox.api.v1";
    private static final int PICK = 42;
    private static final int MAX_JSON = 12 * 1024 * 1024;
    private final ExecutorService io = Executors.newFixedThreadPool(3);
    private final Map<String,Uri> files = new ConcurrentHashMap<>();
    private final Set<String> results = ConcurrentHashMap.newKeySet();
    private final Map<String,Uri> savedOutputs = new ConcurrentHashMap<>();
    private final JSONArray shared = new JSONArray();
    private WebView web;
    private volatile byte[] html;
    private volatile String pageSource = "bundled";
    private volatile boolean refreshing;
    private JavaScriptReplyProxy pickReply;
    private String pickId;
    private boolean pickerOpen;
    private final Object vaultLock = new Object();

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().setStatusBarColor(Color.rgb(16,23,36));
        getWindow().setNavigationBarColor(Color.rgb(16,23,36));
        web = new WebView(this);
        web.setWebChromeClient(new WebChromeClient());
        setContentView(web);
        web.setBackgroundColor(Color.rgb(16,23,36));
        web.setOnApplyWindowInsetsListener((v,insets)-> {
            if(android.os.Build.VERSION.SDK_INT>=30) {
                android.graphics.Insets bars=insets.getInsets(android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout());
                v.setPadding(bars.left,bars.top,bars.right,bars.bottom);
            }
            return insets;
        });
        WebSettings s=web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false); s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(true);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !PAGE.equals(r.getUrl().toString()) || !r.isForMainFrame();
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                String u=r.getUrl().toString();
                if(PAGE.equals(u) && html!=null) {
                    Map<String,String> headers=new HashMap<>();
                    headers.put("Content-Security-Policy","default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data: blob:; media-src https: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
                    headers.put("Cache-Control","no-store"); headers.put("Referrer-Policy","no-referrer");
                    return new WebResourceResponse("text/html","UTF-8",200,"OK",headers,new ByteArrayInputStream(html));
                }
                if("GET".equals(r.getMethod()) && results.contains(u) && safeResultUrl(u)) return null;
                return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
        });
        if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)){
            new AlertDialog.Builder(this).setTitle("Update Android System WebView").setMessage("A current WebView is required for the secure API bridge.").setPositiveButton("Close",(d,w)->finish()).show();
            return;
        }
        WebViewCompat.addWebMessageListener(web,"Native",Collections.singleton(ORIGIN),(view,message,origin,isMainFrame,reply)->{
            if(!isMainFrame || !ORIGIN.equals(origin.toString())) return;
            try {
                JSONObject req=new JSONObject(message.getData());
                String id=req.getString("id"), op=req.getString("op");
                JSONObject args=req.optJSONObject("args"); if(args==null)args=new JSONObject();
                try{dispatch(id,op,args,reply);}catch(Exception e){send(reply,id,null,safeError(e));}
            } catch(Exception ignored) { /* malformed bridge message */ }
        });
        captureShare(getIntent());
        refreshPage();
    }
    @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);captureShare(intent);web.evaluateJavascript("window.refreshShared && window.refreshShared()",null);}
    private void captureShare(Intent intent) {
        if(intent==null)return;
        try {
            if(Intent.ACTION_SEND.equals(intent.getAction())) {
                Uri uri=intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if(uri!=null)shared.put(register(uri));
                else if(intent.hasExtra(Intent.EXTRA_TEXT))shared.put(new JSONObject().put("text",String.valueOf(intent.getCharSequenceExtra(Intent.EXTRA_TEXT))));
            } else if(Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                ArrayList<Uri> uris=intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if(uris!=null)for(Uri u:uris)shared.put(register(u));
            }
        } catch(Exception e){Toast.makeText(this,"Could not read shared input",Toast.LENGTH_LONG).show();}
    }
    private void refreshPage() {
        if(refreshing)return; refreshing=true;
        io.execute(()->{
            byte[] candidate=null;
            String source="bundled";
            try {
                HttpURLConnection c=connection(SOURCE,15000);
                c.setRequestProperty("Cache-Control","no-cache");
                try {
                    if(c.getResponseCode()!=200)throw new IOException("HTTP "+c.getResponseCode());
                    candidate=readLimited(c.getInputStream(),2*1024*1024);
                    if(!validHtml(candidate))throw new IOException("Invalid interface");
                    File cache=new File(getFilesDir(),"interface.html");
                    File temp=new File(getFilesDir(),"interface.tmp");
                    try(FileOutputStream f=new FileOutputStream(temp)){f.write(candidate);}
                    if(!temp.renameTo(cache))temp.delete();
                    source="GitHub";
                }finally{c.disconnect();}
            }catch(Exception e){
                candidate=null;
                try(FileInputStream f=new FileInputStream(new File(getFilesDir(),"interface.html"))){
                    byte[] cached=readLimited(f,2*1024*1024);
                    if(validHtml(cached)){candidate=cached;source="cached GitHub";}
                }catch(Exception ignored){}
            }
            if(candidate==null)try(InputStream f=getAssets().open("index.html")){candidate=readLimited(f,2*1024*1024);}catch(Exception ignored){}
            final byte[] loaded=candidate; final String from=source;
            runOnUiThread(()->{
                refreshing=false;
                if(loaded==null||!validHtml(loaded)){
                    new AlertDialog.Builder(this).setTitle("Interface unavailable").setMessage("No valid cached or bundled interface.").setPositiveButton("Retry",(d,w)->refreshPage()).setNegativeButton("Close",(d,w)->finish()).show();return;
                }
                html=loaded; pageSource=from;web.loadUrl(PAGE);
            });
        });
    }
    private static boolean validHtml(byte[] b){return b!=null && new String(b,StandardCharsets.UTF_8).contains("AI_TOOLBOX_BRIDGE_V1");}
    private void dispatch(String id,String op,JSONObject a,JavaScriptReplyProxy reply)throws Exception{
        switch(op){
            case "info": send(reply,id,new JSONObject().put("keySet",keyPresent()).put("source",pageSource).put("version","0.2.0"),null);return;
            case "keySettings": editKey(id,reply);return;
            case "refresh": send(reply,id,new JSONObject().put("ok",true),null);refreshPage();return;
            case "pick":
                if(pickerOpen){send(reply,id,null,"A file picker is already open");return;}
                pickerOpen=true;pickReply=reply;pickId=id;
                try{
                    Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT);i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType(a.optString("mime","*/*"));i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,a.optBoolean("multiple",false));
                    startActivityForResult(i,PICK);
                }catch(Exception e){pickerOpen=false;pickReply=null;pickId=null;send(reply,id,null,"File picker unavailable");}
                return;
            case "takeShared":
                JSONArray out=new JSONArray(shared.toString());
                while(shared.length()>0)shared.remove(shared.length()-1);
                send(reply,id,out,null);return;
            case "copy":
                ((android.content.ClipboardManager)getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("AI Toolbox",a.getString("text")));
                send(reply,id,new JSONObject().put("ok",true),null);return;
            case "openOutput":
                Uri output=savedOutputs.get(a.getString("token"));
                if(output==null)throw new IOException("Open the saved file in your Downloads folder.");
                Intent viewer=new Intent(Intent.ACTION_VIEW).setDataAndType(output,getContentResolver().getType(output));
                viewer.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(Intent.createChooser(viewer,"Open generated file"));
                send(reply,id,new JSONObject().put("ok",true),null);return;
            case "docs":
                String url=a.optString("url");
                if(!url.startsWith("https://docs.1min.ai/")&&!url.equals("https://1min.ai/credit-calculator"))throw new SecurityException("Link not allowed");
                startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)));send(reply,id,new JSONObject().put("ok",true),null);return;
            default:
                io.execute(()->{
                    try {
                        Object result;
                        switch(op){
                            case "request":result=request(a);break;
                            case "readDocs":result=readDocs(a.getString("path"));break;
                            case "upload":result=upload(a.getString("token"));break;
                            case "download":result=download(a.getString("url"),a.optString("name"));break;
                            case "saveText":result=saveText(a.optString("name","result.txt"),a.getString("text"));break;
                            default:throw new IllegalArgumentException("Unknown operation");
                        }
                        send(reply,id,result,null);
                    } catch(Exception e){send(reply,id,null,safeError(e));}
                });
        }
    }
    private void send(JavaScriptReplyProxy reply,String id,Object value,String error) {
        runOnUiThread(()->{
            try{
                JSONObject r=new JSONObject().put("id",id).put("ok",error==null);
                if(error!=null)r.put("error",error);else r.put("value",value==null?JSONObject.NULL:value);
                reply.postMessage(r.toString());
            }catch(Exception ignored){}
        });
    }
    private boolean keyPresent(){return getPreferences(MODE_PRIVATE).contains("encryptedKey");}
    private javax.crypto.SecretKey vaultKey()throws Exception{
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        if(!ks.containsAlias(KEY_ALIAS)){
            KeyGenerator kg=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
            kg.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
            kg.generateKey();
        }
        return (javax.crypto.SecretKey)ks.getKey(KEY_ALIAS,null);
    }
    private void storeKey(String value)throws Exception{
        synchronized(vaultLock){
            Cipher c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.ENCRYPT_MODE,vaultKey());
            byte[] encoded=c.doFinal(value.getBytes(StandardCharsets.UTF_8));
            if(!getPreferences(MODE_PRIVATE).edit().putString("encryptedKey",Base64.encodeToString(encoded,Base64.NO_WRAP))
               .putString("keyIv",Base64.encodeToString(c.getIV(),Base64.NO_WRAP)).commit())throw new IOException("Key could not be saved");
        }
    }
    private String key()throws Exception{
        synchronized(vaultLock){
            String encrypted=getPreferences(MODE_PRIVATE).getString("encryptedKey",null);
            if(encrypted==null)throw new IOException("Set your 1min.AI API key in Settings first.");
            try{
                Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.DECRYPT_MODE,vaultKey(),new GCMParameterSpec(128,Base64.decode(getPreferences(MODE_PRIVATE).getString("keyIv",""),Base64.NO_WRAP)));
                return new String(c.doFinal(Base64.decode(encrypted,Base64.NO_WRAP)),StandardCharsets.UTF_8);
            }catch(Exception e){throw new IOException("Saved key cannot be decrypted. Replace it in Settings.");}
        }
    }
    private void editKey(String id,JavaScriptReplyProxy reply){
        EditText entry=new EditText(this);entry.setSingleLine(true);
        entry.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        entry.setHint(keyPresent()?"Enter replacement key":"Paste 1min.AI API key");
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("1min.AI API key").setMessage("Stored on this device. Never inserted into the hosted HTML.")
          .setView(entry).setPositiveButton("Save",null).setNeutralButton("Clear",(d,w)->{
              synchronized(vaultLock){getPreferences(MODE_PRIVATE).edit().remove("encryptedKey").remove("keyIv").commit();}
              try{send(reply,id,new JSONObject().put("keySet",false),null);}catch(Exception ignored){}
          }).setNegativeButton("Cancel",(d,w)->{
              try{send(reply,id,new JSONObject().put("keySet",keyPresent()),null);}catch(Exception ignored){}
          }).create();
        dialog.setOnCancelListener(d->{try{send(reply,id,new JSONObject().put("keySet",keyPresent()),null);}catch(Exception ignored){}});
        dialog.setOnShowListener(d->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            String k=entry.getText().toString().trim();
            if(k.isEmpty()||k.contains("\n")||k.contains("\r")){entry.setError("Enter a valid key");return;}
            try{storeKey(k);send(reply,id,new JSONObject().put("keySet",true),null);dialog.dismiss();}
            catch(Exception e){entry.setError("Could not save key");}
        }));dialog.show();
    }
    private JSONObject register(Uri uri)throws Exception{
        if(!"content".equals(uri.getScheme()))throw new IOException("Only Android content files are supported");
        String name="file"; long size=-1;
        try(Cursor c=getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){
            if(c!=null&&c.moveToFirst()){if(!c.isNull(0))name=c.getString(0);if(!c.isNull(1))size=c.getLong(1);}
        }catch(Exception ignored){}
        String token=UUID.randomUUID().toString(); files.put(token,uri);
        String mime=getContentResolver().getType(uri);
        return new JSONObject().put("token",token).put("name",name).put("size",size).put("mime",mime==null?"application/octet-stream":mime);
    }
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data){
        super.onActivityResult(requestCode,resultCode,data);
        if(requestCode!=PICK)return;
        JavaScriptReplyProxy reply=pickReply;String id=pickId;pickerOpen=false;pickReply=null;pickId=null;
        if(reply==null)return;
        try{
            JSONArray selected=new JSONArray();
            if(resultCode==RESULT_OK&&data!=null){
                if(data.getClipData()!=null){
                    for(int j=0;j<data.getClipData().getItemCount();j++)selected.put(register(data.getClipData().getItemAt(j).getUri()));
                }else if(data.getData()!=null)selected.put(register(data.getData()));
            }
            send(reply,id,selected,null);
        }catch(Exception e){send(reply,id,null,safeError(e));}
    }
    private static HttpURLConnection connection(String url,int timeout)throws Exception{
        URL u=new URL(url);
        if(!"https".equals(u.getProtocol())||u.getUserInfo()!=null||u.getPort()!=-1&&u.getPort()!=443)throw new SecurityException("Only HTTPS is allowed");
        HttpURLConnection c=(HttpURLConnection)u.openConnection();
        c.setInstanceFollowRedirects(false);c.setConnectTimeout(Math.min(timeout,20000));c.setReadTimeout(timeout);
        c.setUseCaches(false);return c;
    }
    private static byte[] readLimited(InputStream in,int max)throws IOException{
        try(InputStream input=in;ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] b=new byte[16384];int n,total=0;
            while((n=input.read(b))!=-1){total+=n;if(total>max)throw new IOException("Response exceeds size limit");out.write(b,0,n);}
            return out.toByteArray();
        }
    }
    private Object readDocs(String path)throws Exception{
        if(!path.equals("/sitemap.xml")&&!path.matches("/docs/api/[A-Za-z0-9._/-]{1,350}")||path.contains(".."))throw new SecurityException("Documentation path not allowed");
        HttpURLConnection c=connection("https://docs.1min.ai"+path,25000);
        try {
            if(c.getResponseCode()!=200)throw new IOException("Documentation HTTP "+c.getResponseCode());
            return new String(readLimited(c.getInputStream(),8*1024*1024),StandardCharsets.UTF_8);
        }finally{c.disconnect();}
    }
    private Object request(JSONObject a)throws Exception{
        String path=a.getString("path"), method=a.optString("method","GET");
        boolean compatible=path.equals("/openai/v1/models")||path.equals("/openai/v1/chat/completions");
        boolean allowed=(method.equals("GET")&&(path.equals("/openai/v1/models")||path.matches("/api/results/[A-Za-z0-9_-]{1,100}")))||
            (method.equals("POST")&&(path.equals("/openai/v1/chat/completions")||path.equals("/api/features")||path.equals("/api/chat-with-ai")||path.equals("/api/conversations")));
        if(!allowed)throw new SecurityException("Endpoint not allowed");
        String secret=key();
        HttpURLConnection c=connection(API+path,150000);
        try{
            c.setRequestMethod(method);
            c.setRequestProperty(compatible?"Authorization":"API-KEY",compatible?"Bearer "+secret:secret);
            c.setRequestProperty("Accept",compatible?"application/json":"application/json, audio/*, image/*, video/*, application/octet-stream");
            if(method.equals("POST")){
                JSONObject body=a.getJSONObject("body");byte[] bytes=body.toString().getBytes(StandardCharsets.UTF_8);
                if(bytes.length>2*1024*1024)throw new IOException("Request is too large");
                c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json");c.setFixedLengthStreamingMode(bytes.length);
                try(OutputStream out=c.getOutputStream()){out.write(bytes);}
            }
            int code=c.getResponseCode();
            String mime=c.getContentType();
            if(mime!=null)mime=mime.split(";")[0].trim().toLowerCase(Locale.ROOT);
            if(code>=200&&code<300&&method.equals("POST")&&path.equals("/api/features")&&mime!=null&&
                (mime.startsWith("audio/")||mime.startsWith("image/")||mime.startsWith("video/")||mime.equals("application/pdf")||mime.equals("application/zip")||mime.equals("application/octet-stream"))){
                final String mediaType=mime;
                String ext=MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
                if(ext==null)ext=mime.equals("audio/wav")||mime.equals("audio/x-wav")?"wav":mime.equals("audio/mpeg")?"mp3":"bin";
                return new JSONObject().put("localFile",save("ai-output-"+System.currentTimeMillis()+"."+ext,mediaType,out->{try(InputStream in=c.getInputStream()){copy(in,out,1024L*1024*1024);}}));
            }
            return response(c,secret);
        }finally{c.disconnect();}
    }
    private Object upload(String token)throws Exception{
        Uri uri=files.get(token);if(uri==null)throw new IOException("Select the file again");
        String secret=key(),mime=getContentResolver().getType(uri);
        if(mime==null||!mime.matches("[A-Za-z0-9.+_-]+/[A-Za-z0-9.+_-]+"))mime="application/octet-stream";
        String name="upload";long size=-1;
        try(Cursor c=getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){
            if(c!=null&&c.moveToFirst()){if(!c.isNull(0))name=c.getString(0);if(!c.isNull(1))size=c.getLong(1);}
        }catch(Exception ignored){}
        if(size>500L*1024*1024)throw new IOException("File exceeds the app's 500 MB upload limit");
        String boundary="toolbox-"+UUID.randomUUID();
        byte[] prefix=("--"+boundary+"\r\nContent-Disposition: form-data; name=\"asset\"; filename=\""+safeName(name)+"\"\r\nContent-Type: "+mime+"\r\n\r\n").getBytes(StandardCharsets.UTF_8);
        byte[] suffix=("\r\n--"+boundary+"--\r\n").getBytes(StandardCharsets.UTF_8);
        HttpURLConnection c=connection(API+"/api/assets",150000);
        try{
            c.setRequestMethod("POST");c.setDoOutput(true);c.setRequestProperty("API-KEY",secret);
            c.setRequestProperty("Content-Type","multipart/form-data; boundary="+boundary);
            if(size>=0)c.setFixedLengthStreamingMode(prefix.length+size+suffix.length);else c.setChunkedStreamingMode(65536);
            try(InputStream in=getContentResolver().openInputStream(uri);OutputStream out=c.getOutputStream()){
                if(in==null)throw new IOException("File unavailable");out.write(prefix);
                copy(in,out,500L*1024*1024);out.write(suffix);
            }
            return response(c,secret);
        }finally{c.disconnect();}
    }
    private Object response(HttpURLConnection c,String secret)throws Exception{
        int code=c.getResponseCode();InputStream input=code>=200&&code<300?c.getInputStream():c.getErrorStream();
        String raw=input==null?"":new String(readLimited(input,MAX_JSON),StandardCharsets.UTF_8);
        if(!secret.isEmpty())raw=raw.replace(secret,"[redacted]");
        String trace=c.getHeaderField("x-request-id");
        if(code<200||code>=300)throw new IOException("HTTP "+code+(trace==null?"":" ("+trace+")")+": "+raw.substring(0,Math.min(raw.length(),1500)));
        if(raw.trim().isEmpty())return new JSONObject();
        try {
            Object parsed=new JSONTokener(raw).nextValue();
            rememberResultUrls(parsed,false);return parsed;
        }catch(JSONException e){throw new IOException("Unexpected non-JSON API response. No automatic retry.");}
    }
    private void rememberResultUrls(Object node,boolean inside){
        if(node instanceof JSONObject){
            JSONObject obj=(JSONObject)node;Iterator<String> keys=obj.keys();
            while(keys.hasNext()){String k=keys.next();rememberResultUrls(obj.opt(k),inside||k.equals("temporaryUrl")||k.equals("temporaryUrls")||k.equals("resultObject"));}
        }else if(node instanceof JSONArray){JSONArray a=(JSONArray)node;for(int i=0;i<a.length();i++)rememberResultUrls(a.opt(i),inside);}
        else if(inside&&node instanceof String&&safeResultUrl((String)node))results.add((String)node);
    }
    private static boolean safeResultUrl(String url){
        try{
            URI u=new URI(url);String host=u.getHost();
            if(!"https".equals(u.getScheme())||host==null||u.getUserInfo()!=null||u.getPort()!=-1&&u.getPort()!=443)return false;
            return host.equals("storage.1min.ai")||host.equals("asset.1min.ai")||host.matches("asset(?:-staging)?\\.1min\\.ai\\.s3\\.[a-z0-9-]+\\.amazonaws\\.com")||
                (host.matches("s3[.-][a-z0-9-]+\\.amazonaws\\.com")||host.equals("s3.amazonaws.com"))&&u.getPath().matches("/asset(?:-staging)?\\.1min\\.ai/.+");
        }catch(Exception e){return false;}
    }
    private static String safeName(String name){
        String n=name.replaceAll("[^\\p{L}\\p{N}._ -]","_").replaceAll("^\\.+","");
        return n.trim().isEmpty()?"output":n.substring(0,Math.min(n.length(),120));
    }
    private static void copy(InputStream in,OutputStream out,long limit)throws IOException{
        byte[] b=new byte[65536];int n;long total=0;
        while((n=in.read(b))!=-1){total+=n;if(total>limit)throw new IOException("File exceeds size limit");out.write(b,0,n);}
    }
    private interface Writer{void write(OutputStream out)throws Exception;}
    private JSONObject save(String name,String mime,Writer writer)throws Exception{
        name=safeName(name);
        ContentValues v=new ContentValues();v.put(MediaStore.MediaColumns.DISPLAY_NAME,name);
        v.put(MediaStore.MediaColumns.MIME_TYPE,mime);v.put(MediaStore.MediaColumns.RELATIVE_PATH,"Download/AI Toolbox");
        v.put(MediaStore.MediaColumns.IS_PENDING,1);
        Uri uri=getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,v);
        if(uri==null)throw new IOException("Cannot create output");
        try{
            try(OutputStream out=getContentResolver().openOutputStream(uri)){
                if(out==null)throw new IOException("Cannot write output");writer.write(out);
            }
            ContentValues done=new ContentValues();done.put(MediaStore.MediaColumns.IS_PENDING,0);
            if(getContentResolver().update(uri,done,null,null)!=1)throw new IOException("Cannot finish saving");
            String actual=name;
            try(Cursor c=getContentResolver().query(uri,new String[]{MediaStore.MediaColumns.DISPLAY_NAME},null,null,null)){if(c!=null&&c.moveToFirst())actual=c.getString(0);}
            catch(Exception ignored){}
            String token=UUID.randomUUID().toString();savedOutputs.put(token,uri);
            return new JSONObject().put("name",actual).put("folder","Download/AI Toolbox").put("token",token).put("mime",mime);
        }catch(Exception e){getContentResolver().delete(uri,null,null);throw e;}
    }
    private Object saveText(String name,String text)throws Exception{
        return save(name,name.endsWith(".json")?"application/json":"text/plain",out->out.write(text.getBytes(StandardCharsets.UTF_8)));
    }
    private Object download(String url,String name)throws Exception{
        if(!results.contains(url)||!safeResultUrl(url))throw new IOException("Result link unavailable. Refresh the record and try again.");
        HttpURLConnection c=connection(url,150000);
        try{
            int code=c.getResponseCode();if(code!=200)throw new IOException("Download HTTP "+code+". Refresh result link.");
            String mime=c.getContentType();if(mime==null)mime="application/octet-stream";mime=mime.split(";")[0].trim();
            if(mime.equals("text/html")||mime.equals("application/xhtml+xml"))throw new IOException("Unexpected HTML instead of generated file");
            if(name.trim().isEmpty())name=Uri.parse(url).getLastPathSegment();if(name==null||name.trim().isEmpty())name="output";
            if(!name.matches(".*\\.[a-zA-Z0-9]{1,8}$")){String ext=MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);if(ext!=null)name+="."+ext;}
            final String f=name;
            return save(f,mime,out->{try(InputStream in=c.getInputStream()){copy(in,out,1024L*1024*1024);}});
        }finally{c.disconnect();}
    }
    private static String safeError(Exception e){
        String s=e.getMessage();return s==null||s.trim().isEmpty()?"Operation failed":s.substring(0,Math.min(s.length(),1800));
    }
    @Override protected void onDestroy(){super.onDestroy();io.shutdownNow();if(web!=null){web.destroy();}}
}
