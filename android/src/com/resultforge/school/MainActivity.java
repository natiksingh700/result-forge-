package com.resultforge.school;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.location.LocationManager;
import android.provider.Settings;
import android.os.Bundle;
import android.os.Build;
import android.os.Message;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.util.Base64;
import android.view.View;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.*;
import org.json.JSONObject;
import java.io.*;

public final class MainActivity extends Activity {
    private static final String ORIGIN="https://result-forge.onrender.com";
    private static final String HOME=ORIGIN+"/";
    private static final int CAMERA=101, PICK=102, SAVE=103, LOCATION=104;
    private static final long MAX_EXPORT=100L*1024*1024;
    private FrameLayout frame;
    private LinearLayout root, popupContainer, errorPanel;
    private ProgressBar progress;
    private WebView main, popup;
    private WebMessagePort port;
    private PermissionRequest cameraRequest;
    private GeolocationPermissions.Callback locationCallback;
    private String locationOrigin;
    private int locationSettingsPending=0;
    private ValueCallback<Uri[]> filePicker;
    private File exportFile;
    private FileOutputStream exportStream;
    private String exportName, exportMime;
    private long exportExpected, exportWritten;
    private boolean saving, failed;

    private static boolean own(String value) {
        if(value==null)return false;
        Uri u=Uri.parse(value);
        return "https".equals(u.getScheme()) && "result-forge.onrender.com".equalsIgnoreCase(u.getHost())
            && (u.getPort()==-1 || u.getPort()==443) && u.getUserInfo()==null;
    }
    private static boolean ownPopup(String value) {
        return value==null || "about:blank".equals(value) || own(value) || (value.startsWith("blob:")&&own(value.substring(5)));
    }
    private int dp(int n){return Math.round(getResources().getDisplayMetrics().density*n);}
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        // Protect every app screen, including the WebView and its popup views,
        // from Android screenshots, MediaProjection recording and recents previews.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setStatusBarColor(Color.rgb(20,55,98));
        getWindow().setNavigationBarColor(Color.rgb(20,55,98));
        root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setBackgroundColor(Color.rgb(245,248,252));
        progress=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);progress.setMax(100);
        root.addView(progress,new LinearLayout.LayoutParams(-1,dp(3)));
        frame=new FrameLayout(this);root.addView(frame,new LinearLayout.LayoutParams(-1,0,1));
        setContentView(root);
        main=new WebView(this);init(main,false);frame.addView(main,new FrameLayout.LayoutParams(-1,-1));
        if(state==null || main.restoreState(state)==null)main.loadUrl(HOME);
    }
    private void init(WebView w,boolean child){
        WebSettings s=w.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
        s.setSupportMultipleWindows(true);s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setGeolocationEnabled(!child);
        s.setSupportZoom(true);s.setBuiltInZoomControls(true);s.setDisplayZoomControls(false);
        s.setUseWideViewPort(true);s.setLoadWithOverviewMode(false);
        // Report the actual installed signed package version; otherwise the
        // update prompt would reappear forever after successful installation.
        String installedVersion="1.0.0";
        try {String v=getPackageManager().getPackageInfo(getPackageName(),0).versionName;if(v!=null&&v.matches("[0-9]+(\\.[0-9]+)*"))installedVersion=v;}catch(PackageManager.NameNotFoundException ignored){}
        s.setUserAgentString(s.getUserAgentString()+" ResultForgeAndroid/"+installedVersion);
        CookieManager.getInstance().setAcceptCookie(true);CookieManager.getInstance().setAcceptThirdPartyCookies(w,false);
        if(Build.VERSION.SDK_INT>=26)s.setSafeBrowsingEnabled(true);
        w.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest r){
                if(!r.isForMainFrame())return !own(r.getUrl().toString());
                return intercept(r.getUrl().toString(),child,r.hasGesture());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view,String url){return intercept(url,child,true);}
            @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap icon){
                if(!child){denyPendingLocation();closePort();failed=false;clearError();progress.setVisibility(View.VISIBLE);}
            }
            @Override public void onPageFinished(WebView view,String url){
                if(!child && own(url) && !failed){connect();progress.setVisibility(View.GONE);}
                CookieManager.getInstance().flush();
            }
            @Override public void onReceivedError(WebView view,WebResourceRequest req,WebResourceError err){
                if(!child && req.isForMainFrame()){showError();}
            }
            @Override public void onReceivedHttpError(WebView view,WebResourceRequest req,WebResourceResponse resp){
                if(!child && req.isForMainFrame() && resp.getStatusCode()>=400)showError();
            }
            @Override public void onReceivedSslError(WebView view,SslErrorHandler handler,SslError err){
                handler.cancel();if(!child)showError();
            }
        });
        w.setWebChromeClient(new WebChromeClient(){
            @Override public void onProgressChanged(WebView v,int value){if(!child){progress.setProgress(value);progress.setVisibility(value==100?View.GONE:View.VISIBLE);}}
            @Override public boolean onCreateWindow(WebView v,boolean dialog,boolean gesture,Message result){
                if(child || popup!=null || !own(main.getUrl()))return false;
                showPopup();WebView.WebViewTransport transport=(WebView.WebViewTransport)result.obj;
                transport.setWebView(popup);result.sendToTarget();return true;
            }
            @Override public void onCloseWindow(WebView view){if(view==popup)closePopup();}
            @Override public void onPermissionRequest(PermissionRequest req){
                runOnUiThread(()->{
                    if(child || !own(req.getOrigin().toString()) || !own(main.getUrl())){req.deny();return;}
                    boolean video=false;for(String r:req.getResources())if(PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r))video=true;
                    if(!video || cameraRequest!=null){req.deny();return;}
                    if(checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED)
                        req.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                    else {cameraRequest=req;requestPermissions(new String[]{Manifest.permission.CAMERA},CAMERA);}
                });
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest req){if(cameraRequest==req)cameraRequest=null;}
            @Override public void onGeolocationPermissionsShowPrompt(String origin,GeolocationPermissions.Callback callback){
                if(child || !own(origin) || !own(main.getUrl()) || locationCallback!=null){callback.invoke(origin,false,false);return;}
                if(!deviceLocationEnabled()){
                    callback.invoke(origin,false,false);showLocationSettings(false);return;
                }
                if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED){
                    callback.invoke(origin,true,false);return;
                }
                locationOrigin=origin;locationCallback=callback;
                // Android 12+ offers the Precise / Approximate selector when
                // both permissions are requested together.
                requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION},LOCATION);
            }
            @Override public void onGeolocationPermissionsHidePrompt(){if(!child)denyPendingLocation();}

            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> cb,FileChooserParams params){
                if(child || !own(main.getUrl()) || saving){cb.onReceiveValue(null);return true;}
                if(filePicker!=null)filePicker.onReceiveValue(null);filePicker=cb;
                try{startActivityForResult(params.createIntent(),PICK);}catch(ActivityNotFoundException e){filePicker=null;cb.onReceiveValue(null);toast("No file picker available.");}
                return true;
            }
        });
        w.setDownloadListener((url,ua,disposition,mime,len)->{
            if(!child && own(main.getUrl()) && (url.startsWith("blob:")||url.startsWith("data:"))){
                String name=URLUtil.guessFileName(url,disposition,mime);
                main.evaluateJavascript("window.RFAndroidDownload && window.RFAndroidDownload("+JSONObject.quote(url)+","+JSONObject.quote(name)+")",null);
            }else if(own(url)){external(url);}
            else toast("This download is not available in the app.");
        });
    }
    private boolean intercept(String url,boolean child,boolean gesture){
        if(own(url) || (child && ownPopup(url)))return false;
        if(gesture && "https".equals(Uri.parse(url).getScheme()))external(url);
        return true;
    }
    private void external(String url){
        try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)));}catch(ActivityNotFoundException e){toast("No browser available.");}
    }
    private void showError(){
        if(failed)return;failed=true;progress.setVisibility(View.GONE);closePort();
        errorPanel=new LinearLayout(this);errorPanel.setOrientation(LinearLayout.VERTICAL);errorPanel.setGravity(android.view.Gravity.CENTER);
        errorPanel.setPadding(dp(24),dp(24),dp(24),dp(24));errorPanel.setBackgroundColor(Color.rgb(245,248,252));
        TextView t=new TextView(this);t.setText("ResultForge could not connect.\nCheck your internet connection and try again.");t.setTextSize(18);t.setTextColor(Color.rgb(20,55,98));t.setGravity(android.view.Gravity.CENTER);errorPanel.addView(t);
        Button retry=new Button(this);retry.setText("Retry");retry.setOnClickListener(v->{clearError();main.loadUrl(HOME);});errorPanel.addView(retry);
        frame.addView(errorPanel,new FrameLayout.LayoutParams(-1,-1));
    }
    private void clearError(){if(errorPanel!=null){frame.removeView(errorPanel);errorPanel=null;}}
    private void showPopup(){
        popupContainer=new LinearLayout(this);popupContainer.setOrientation(LinearLayout.VERTICAL);popupContainer.setBackgroundColor(Color.WHITE);
        LinearLayout bar=new LinearLayout(this);Button close=new Button(this);close.setText("Close");close.setOnClickListener(v->closePopup());bar.addView(close,new LinearLayout.LayoutParams(0,dp(48),1));
        Button print=new Button(this);print.setText("Print / Save PDF");print.setOnClickListener(v->print(true));bar.addView(print,new LinearLayout.LayoutParams(0,dp(48),2));
        popupContainer.addView(bar);popup=new WebView(this);init(popup,true);
        popupContainer.addView(popup,new LinearLayout.LayoutParams(-1,0,1));frame.addView(popupContainer,new FrameLayout.LayoutParams(-1,-1));
    }
    private void closePopup(){if(popup==null)return;frame.removeView(popupContainer);popup.stopLoading();popup.destroy();popup=null;popupContainer=null;}
    private void print(boolean child){
        WebView w=child?popup:main;if(w==null || !own(main.getUrl()) || (child&&!ownPopup(w.getUrl())))return;
        try{
            PrintManager pm=(PrintManager)getSystemService(Context.PRINT_SERVICE);
            pm.print("ResultForge document",w.createPrintDocumentAdapter("ResultForge document"),new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
        }catch(Exception e){toast("Printing is unavailable on this device.");}
    }
    // A message port is delivered only to the exact HTTPS top-level origin.
    // No addJavascriptInterface is exposed to embedded frames or other sites.
    private void connect(){
        closePort();if(!own(main.getUrl()))return;
        WebMessagePort[] ports=main.createWebMessageChannel();port=ports[0];final WebMessagePort bound=port;
        bound.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort p,WebMessage m){
                if(port==bound && own(main.getUrl()))handle(p,m.getData());
            }
        });
        main.postWebMessage(new WebMessage("resultforge-native-v1",new WebMessagePort[]{ports[1]}),Uri.parse(ORIGIN));
    }
    private void closePort(){if(port!=null){try{port.close();}catch(Exception ignored){}port=null;}if(!saving)clearExport();}
    private void ack(WebMessagePort p,String id,boolean ok,String error){
        try{JSONObject j=new JSONObject();j.put("id",id).put("ok",ok);if(error!=null)j.put("error",error);p.postMessage(new WebMessage(j.toString()));}catch(Exception ignored){}
    }
    private void handle(WebMessagePort p,String message){
        String id="";
        try{
            if(message==null || message.length()>280000)throw new IOException("Invalid message");
            JSONObject j=new JSONObject(message);id=j.optString("id");String type=j.getString("type");
            switch(type){
                case "print": print(j.optBoolean("popup"));break;
                case "export-begin":
                    if(saving || exportStream!=null || filePicker!=null)throw new IOException("Finish the previous download first.");
                    exportExpected=j.getLong("size");if(exportExpected<0 || exportExpected>MAX_EXPORT)throw new IOException("File exceeds the 100 MB app download limit.");
                    exportName=j.optString("name","ResultForge-download").replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]","_");
                    if(exportName.isEmpty())exportName="ResultForge-download";if(exportName.length()>180)exportName=exportName.substring(0,180);
                    exportMime=j.optString("mime","application/octet-stream").split(";")[0];if(!exportMime.matches("[a-zA-Z0-9.+_-]+/[a-zA-Z0-9.+_-]+"))exportMime="application/octet-stream";
                    exportFile=File.createTempFile("rf-export-",".tmp",getCacheDir());exportStream=new FileOutputStream(exportFile);exportWritten=0;break;
                case "export-chunk":
                    if(exportStream==null)throw new IOException("No active download.");
                    byte[] bytes=Base64.decode(j.getString("data"),Base64.DEFAULT);
                    if(bytes.length>192*1024 || exportWritten+bytes.length>exportExpected)throw new IOException("Download size mismatch.");
                    exportStream.write(bytes);exportWritten+=bytes.length;break;
                case "export-end":
                    if(exportStream==null||exportWritten!=exportExpected)throw new IOException("Download incomplete.");
                    exportStream.close();exportStream=null;saving=true;
                    Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(exportMime).putExtra(Intent.EXTRA_TITLE,exportName);
                    try{startActivityForResult(save,SAVE);}catch(Exception e){saving=false;throw new IOException("No file saving application available.");}break;
                case "export-cancel": if(!saving)clearExport();break;
                default:throw new IOException("Unsupported app action.");
            }
            ack(p,id,true,null);
        }catch(Exception e){if(!saving&&!messageContainsBegin(message))clearExport();ack(p,id,false,e.getMessage()==null?"App action failed.":e.getMessage());}
    }
    private boolean messageContainsBegin(String message){return message!=null&&message.contains("\"type\":\"export-begin\"");}
    private void clearExport(){try{if(exportStream!=null)exportStream.close();}catch(Exception ignored){}exportStream=null;if(exportFile!=null)exportFile.delete();exportFile=null;exportWritten=0;}
    @Override protected void onActivityResult(int request,int result,Intent intent){
        super.onActivityResult(request,result,intent);
        if(request==PICK && filePicker!=null){ValueCallback<Uri[]> cb=filePicker;filePicker=null;cb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,intent));}
        if(request==SAVE){final File source=exportFile;final Uri dst=result==RESULT_OK&&intent!=null?intent.getData():null;
            if(source==null||dst==null){saving=false;clearExport();return;}
            new Thread(()->{
                boolean ok=false;
                try(InputStream in=new FileInputStream(source);OutputStream out=getContentResolver().openOutputStream(dst,"w")){
                    if(out==null)throw new IOException("Could not open destination");
                    byte[] buf=new byte[32768];int n;while((n=in.read(buf))!=-1)out.write(buf,0,n);ok=true;
                }catch(Exception ignored){}
                final boolean success=ok;runOnUiThread(()->{saving=false;clearExport();toast(success?"File saved.":"File could not be saved. Please retry.");});
            }).start();
        }
    }
    private boolean deviceLocationEnabled(){
        try{
            LocationManager manager=(LocationManager)getSystemService(Context.LOCATION_SERVICE);
            if(manager==null)return false;
            if(Build.VERSION.SDK_INT>=28)return manager.isLocationEnabled();
            return manager.isProviderEnabled(LocationManager.GPS_PROVIDER)||manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        }catch(Exception ignored){return false;}
    }
    private void showLocationSettings(boolean permission){
        if(isFinishing()||isDestroyed()||!own(main.getUrl()))return;
        new AlertDialog.Builder(this)
            .setTitle(permission?"Allow precise location":"Turn on device location")
            .setMessage(permission?"Choose Location, Allow only while using the app, and Use precise location. Return here to capture the school location.":"Turn on Location in device settings, then return here to capture the school location.")
            .setNegativeButton("Cancel",null)
            .setPositiveButton("Open settings",(dialog,which)->{
                try{
                    locationSettingsPending=permission?2:1;
                    Intent intent=permission?new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())):new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
                    startActivity(intent);
                }catch(ActivityNotFoundException e){locationSettingsPending=0;toast("Open Android Settings and allow precise location.");}
            }).show();
    }
    @Override protected void onResume(){
        super.onResume();
        int pending=locationSettingsPending;locationSettingsPending=0;
        if(pending!=0&&main!=null&&own(main.getUrl())&&deviceLocationEnabled()&&
           (pending==1||checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED)){
            // The web page only retries a school-location button the user had
            // already pressed. No background GPS or automatic attendance.
            main.postDelayed(()->main.evaluateJavascript("window.dispatchEvent(new Event('rf-native-location-settings-return'))",null),300);
        }
    }
    private void denyPendingLocation(){
        if(locationCallback!=null){GeolocationPermissions.Callback callback=locationCallback;String origin=locationOrigin;locationCallback=null;locationOrigin=null;callback.invoke(origin,false,false);}
    }
    @Override public void onRequestPermissionsResult(int request,String[] perms,int[] grants){
        super.onRequestPermissionsResult(request,perms,grants);
        if(request==LOCATION&&locationCallback!=null){
            GeolocationPermissions.Callback callback=locationCallback;String origin=locationOrigin;locationCallback=null;locationOrigin=null;
            boolean allowed=own(origin)&&own(main.getUrl())&&checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED;
            callback.invoke(origin,allowed,false);
            if(!allowed&&own(origin)&&own(main.getUrl()))showLocationSettings(true);
        }

        if(request==CAMERA && cameraRequest!=null){PermissionRequest req=cameraRequest;cameraRequest=null;
            if(grants.length>0&&grants[0]==PackageManager.PERMISSION_GRANTED&&own(main.getUrl()))req.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});else req.deny();}
    }
    private void toast(String text){Toast.makeText(this,text,Toast.LENGTH_SHORT).show();}
    @Override public void onBackPressed(){
        if(popup!=null){closePopup();return;}
        if(main.canGoBack()){main.goBack();return;}
        main.evaluateJavascript("Boolean(window.RFAndroidBack && window.RFAndroidBack())",value->{
            if(!"true".equals(value))new AlertDialog.Builder(this).setTitle("Exit ResultForge?").setMessage("You can reopen the app anytime.").setNegativeButton("Stay",null).setPositiveButton("Exit",(d,w)->finish()).show();
        });
    }
    @Override protected void onSaveInstanceState(Bundle state){main.saveState(state);super.onSaveInstanceState(state);}
    @Override protected void onDestroy(){denyPendingLocation();if(cameraRequest!=null)cameraRequest.deny();if(filePicker!=null)filePicker.onReceiveValue(null);closePort();closePopup();main.destroy();super.onDestroy();}
}
