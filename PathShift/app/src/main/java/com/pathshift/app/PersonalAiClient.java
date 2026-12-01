package com.pathshift.app;

import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.io.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** Sends only an explicit instruction and a static tool description. No filesystem access. */
final class PersonalAiClient {
    static final String ENDPOINT="https://jon-apps-ai.vercel.app/api/assist";
    static JSONObject request(String token,String instruction) throws Exception {
        if(token.length()<24||token.length()>260||instruction.trim().isEmpty()||instruction.length()>2500)
            throw new IllegalArgumentException("Enter a valid access token and instruction.");
        JSONObject body=new JSONObject();
        body.put("task","rename");body.put("instruction",instruction);
        body.put("context","PathShift: Java regex; replacement uses Java capture groups or the app's filename template tokens. Source and destination folders are chosen locally.");body.put("consent",true);
        HttpsURLConnection conn=(HttpsURLConnection)new URL(ENDPOINT).openConnection();
        try {
            conn.setRequestMethod("POST");conn.setConnectTimeout(15000);conn.setReadTimeout(75000);
            conn.setInstanceFollowRedirects(false);conn.setDoOutput(true);
            conn.setRequestProperty("Authorization","Bearer "+token);
            conn.setRequestProperty("Content-Type","application/json; charset=UTF-8");
            byte[] data=body.toString().getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(data.length);
            try(OutputStream out=conn.getOutputStream()){out.write(data);}
            int status=conn.getResponseCode();
            if(status!=200)throw new IOException("AI gateway returned HTTP "+status+". Check token, provider configuration or connectivity.");
            ByteArrayOutputStream buf=new ByteArrayOutputStream();
            try(InputStream in=conn.getInputStream()){byte[] chunk=new byte[4096];int n;while((n=in.read(chunk))!=-1){if(buf.size()+n>200000)throw new IOException("Response too large.");buf.write(chunk,0,n);}}
            return new JSONObject(new String(buf.toByteArray(),StandardCharsets.UTF_8)).getJSONObject("result");
        } finally {conn.disconnect();}
    }
}
