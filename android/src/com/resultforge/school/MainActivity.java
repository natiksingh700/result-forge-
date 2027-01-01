package com.resultforge.school;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Service;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import android.content.Intent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.location.LocationManager;
import android.location.Location;
import android.location.LocationListener;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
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
    private static final int CAMERA=101, PICK=102, SAVE=103, LOCATION=104, NATIVE_LOCATION=105, DRIVER_PERMISSIONS=106;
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
    private final Handler gpsHandler=new Handler(Looper.getMainLooper());
    private LocationManager gpsManager;
    private LocationListener gpsListener;
    private WebMessagePort gpsPort;
    private String gpsWatchId;
    private boolean gpsForeground;
    private final Runnable gpsDeadline=()->finishGps(3,"GPS fix timed out. Move outdoors at school and retry.");
    private WebMessagePort driverPermissionPort;
    private String driverPermissionId,driverPermissionToken,driverPermissionEndpoint;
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
        main.postWebMessage(new WebMessage("resultforge-native-v3",new WebMessagePort[]{ports[1]}),Uri.parse(ORIGIN));
    }
    private void closePort(){stopGps();clearDriverPermission();if(port!=null){try{port.close();}catch(Exception ignored){}port=null;}if(!saving)clearExport();}
    private void ack(WebMessagePort p,String id,boolean ok,String error){
        try{JSONObject j=new JSONObject();j.put("id",id).put("ok",ok);if(error!=null)j.put("error",error);p.postMessage(new WebMessage(j.toString()));}catch(Exception ignored){}
    }
    private void ackData(WebMessagePort p,String id,JSONObject data){
        try{p.postMessage(new WebMessage(new JSONObject().put("id",id).put("ok",true).put("data",data).toString()));}catch(Exception ignored){}
    }
    private String driverEndpoint()throws IOException{
        if(!own(main.getUrl()))throw new IOException("Open your staff portal.");
        Uri u=Uri.parse(main.getUrl());String path=u.getPath();
        if(!"staff".equals(u.getQueryParameter("role"))||path==null||!path.matches("(?:/school/[a-z0-9][a-z0-9-]{0,47})?/role-portal\\.html"))throw new IOException("Open your driver login first.");
        return ORIGIN+path.substring(0,path.length()-"/role-portal.html".length())+"/api/portal/driver-location/";
    }
    private void clearDriverPermission(){driverPermissionPort=null;driverPermissionId=driverPermissionToken=driverPermissionEndpoint=null;}
    private boolean driverNotificationsAllowed(){
        NotificationManager nm=(NotificationManager)getSystemService(Context.NOTIFICATION_SERVICE);
        if(nm==null)return false;
        if(Build.VERSION.SDK_INT>=24&&!nm.areNotificationsEnabled())return false;
        if(Build.VERSION.SDK_INT>=26){NotificationChannel ch=nm.getNotificationChannel(DriverLocationService.CHANNEL);if(ch!=null&&ch.getImportance()==NotificationManager.IMPORTANCE_NONE)return false;}
        return true;
    }
    private void beginDriverSharing(WebMessagePort p,String id,JSONObject j)throws Exception{
        if(!gpsForeground||p!=port||popup!=null||!j.optBoolean("consent"))throw new IOException("Start duty sharing while the app is visible.");
        String token=j.getString("token"),endpoint=driverEndpoint();
        if(!token.matches("[A-Za-z0-9_-]{43}"))throw new IOException("Sign in to your driver portal again.");
        if(driverPermissionPort!=null)throw new IOException("Finish the location permission prompt first.");
        if(!deviceLocationEnabled())throw new IOException("Turn on device Location, then tap Start sharing.");
        ArrayList<String> needed=new ArrayList<>();
        if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED){needed.add(Manifest.permission.ACCESS_FINE_LOCATION);needed.add(Manifest.permission.ACCESS_COARSE_LOCATION);}
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)needed.add(Manifest.permission.POST_NOTIFICATIONS);
        if(!needed.isEmpty()){
            driverPermissionPort=p;driverPermissionId=id;driverPermissionToken=token;driverPermissionEndpoint=endpoint;
            requestPermissions(needed.toArray(new String[0]),DRIVER_PERMISSIONS);return;
        }
        launchDriverService(p,id,token,endpoint);
    }
    private void launchDriverService(WebMessagePort p,String id,String token,String endpoint)throws Exception{
        if(p!=port||!endpoint.equals(driverEndpoint())||!gpsForeground||isFinishing())throw new IOException("Return to your driver portal and tap Start sharing.");
        if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED||!driverNotificationsAllowed())throw new IOException("Allow precise location and driver sharing notifications to continue.");
        DriverLocationService.start(this,token,endpoint);ackData(p,id,DriverLocationService.status(token));
    }
    private void handle(WebMessagePort p,String message){
        String id="";
        try{
            if(message==null || message.length()>280000)throw new IOException("Invalid message");
            JSONObject j=new JSONObject(message);id=j.optString("id");String type=j.getString("type");
            switch(type){
                case "print": print(j.optBoolean("popup"));break;
                case "driver-sharing-start":beginDriverSharing(p,id,j);return;
                case "driver-sharing-status":driverEndpoint();ackData(p,id,DriverLocationService.status(j.optString("token")));return;
                case "driver-sharing-stop":
                    String stopToken=j.optString("token");
                    if(driverPermissionPort!=null&&stopToken.equals(driverPermissionToken)){
                        ack(driverPermissionPort,driverPermissionId,false,"Duty sharing cancelled.");clearDriverPermission();
                    }
                    DriverLocationService.requestStop(this,stopToken);ackData(p,id,DriverLocationService.status(stopToken));return;
                case "location-start":
                    startGps(p,j.getString("watchId"));
                    break;
                case "location-stop":
                    if(p==gpsPort && j.optString("watchId").equals(gpsWatchId))stopGps();
                    break;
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
    // Read actual Android location providers in the foreground, rather
    // than relying entirely on the WebView's sometimes coarse network fix.
    // No location or sample is persisted, and no permission is requested
    // until the user starts an attendance/location check.
    private void startGps(WebMessagePort p,String watchId)throws IOException{
        if(!watchId.matches("[0-9]{1,15}"))throw new IOException("Invalid location request.");
        if(!gpsForeground || p!=port || !own(main.getUrl()) || popup!=null)throw new IOException("Open the school app to check location.");
        stopGps();gpsPort=p;gpsWatchId=watchId;gpsHandler.postDelayed(gpsDeadline,48000);
        if(!deviceLocationEnabled()){finishGps(1,"Turn on device Location and retry.");showLocationSettings(false);return;}
        if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION},NATIVE_LOCATION);
            return;
        }
        requestGpsProviders();
    }
    private void requestGpsProviders(){
        if(gpsPort==null || !gpsForeground || gpsPort!=port || !own(main.getUrl())){stopGps();return;}
        try{
            gpsManager=(LocationManager)getSystemService(Context.LOCATION_SERVICE);
            if(gpsManager==null){finishGps(2,"Device location is unavailable.");return;}
            gpsListener=new LocationListener(){
                @Override public void onLocationChanged(Location fix){
                    if(gpsListener!=this || gpsPort==null || !gpsForeground || gpsPort!=port || !own(main.getUrl()))return;
                    if(fix==null || !fix.hasAccuracy() || fix.getAccuracy()<=0 || Float.isInfinite(fix.getAccuracy()) || Float.isNaN(fix.getAccuracy()))return;
                    long age=SystemClock.elapsedRealtimeNanos()-fix.getElapsedRealtimeNanos();
                    if(age<0 || age>15_000_000_000L)return;
                    if(fix.isFromMockProvider()){finishGps(1,"Mock location is not accepted. Turn off mock location and retry.");return;}
                    try{
                        JSONObject coords=new JSONObject().put("latitude",fix.getLatitude()).put("longitude",fix.getLongitude()).put("accuracy",fix.getAccuracy());
                        JSONObject sample=new JSONObject().put("coords",coords).put("timestamp",fix.getTime());
                        gpsPort.postMessage(new WebMessage(new JSONObject().put("type","native-location").put("watchId",gpsWatchId).put("position",sample).toString()));
                    }catch(Exception ignored){stopGps();}
                }
                @Override public void onStatusChanged(String provider,int status,Bundle extras){}
                @Override public void onProviderEnabled(String provider){}
                @Override public void onProviderDisabled(String provider){}
            };
            boolean requested=false;
            // GPS gets a satellite fix, fused/system network can provide an
            // earlier reading. The web/server still require the real accuracy.
            for(String provider:new String[]{LocationManager.GPS_PROVIDER,"fused",LocationManager.NETWORK_PROVIDER}){
                try{if(gpsManager.isProviderEnabled(provider)){
                    gpsManager.requestLocationUpdates(provider,500L,0f,gpsListener,Looper.getMainLooper());requested=true;
                }}catch(IllegalArgumentException ignored){}
            }
            if(!requested)finishGps(2,"No location provider is available. Enable precise Location and retry.");
        }catch(SecurityException e){finishGps(1,"Allow precise location in Android app settings and retry.");}
        catch(Exception e){finishGps(2,"Could not start device GPS. Move outside and retry.");}
    }
    private void finishGps(int code,String message){
        WebMessagePort p=gpsPort;String watchId=gpsWatchId;stopGps();
        if(p==null || p!=port || !own(main.getUrl()))return;
        try{p.postMessage(new WebMessage(new JSONObject().put("type","native-location").put("watchId",watchId)
            .put("error",new JSONObject().put("code",code).put("message",message)).toString()));}catch(Exception ignored){}
    }
    private void stopGps(){
        gpsHandler.removeCallbacks(gpsDeadline);
        LocationManager manager=gpsManager;LocationListener listener=gpsListener;
        gpsManager=null;gpsListener=null;gpsPort=null;gpsWatchId=null;
        if(manager!=null && listener!=null)try{manager.removeUpdates(listener);}catch(Exception ignored){}
    }
    @Override protected void onStop(){gpsForeground=false;stopGps();super.onStop();}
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
        super.onResume();gpsForeground=true;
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
        if(request==DRIVER_PERMISSIONS&&driverPermissionPort!=null){
            WebMessagePort p=driverPermissionPort;String id=driverPermissionId,token=driverPermissionToken,endpoint=driverPermissionEndpoint;clearDriverPermission();
            try{launchDriverService(p,id,token,endpoint);}catch(Exception e){ack(p,id,false,e.getMessage());}
        }
        if(request==NATIVE_LOCATION && gpsPort!=null){
            if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED)requestGpsProviders();
            else{finishGps(1,"Allow precise location in Android app settings and retry.");showLocationSettings(true);}
        }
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
    /**
     * Explicit duty sharing only. Start while the activity is visible, use a
     * location foreground service and persistent Stop notification, and never
     * persist the bearer, restart on boot, or collect outside a duty session.
     * The existing 90-second server lease independently hides stale pins.
     */
    public static final class DriverLocationService extends Service {
        static final String CHANNEL="rf_driver_location";
        private static final String STOP="com.resultforge.driver.STOP";
        private static final int NOTIFY=407;
        private static final long MAX_DUTY=13L*60*60*1000;
        private static volatile Share active;
        private static volatile String lastMessage="Location sharing is off.";
        private static class Share {
            final String token,endpoint,id=UUID.randomUUID().toString();
            final long started=SystemClock.elapsedRealtime(),dutyStartedAt=System.currentTimeMillis();
            volatile boolean stopping=false;
            volatile String message="Waiting for a fresh GPS location…";
            volatile boolean confirmed=false;
            volatile long lastSuccess=0;
            Share(String t,String e){token=t;endpoint=e;}
        }
        private final Handler handler=new Handler(Looper.getMainLooper());
        private final ExecutorService executor=Executors.newSingleThreadExecutor();
        private LocationManager manager;
        private LocationListener listener;
        private Share share;
        private Location latest;
        private long lastSample=0,lastAttempt=0;
        private boolean busy=false,finished=false;
        static synchronized void start(Context ctx,String token,String endpoint)throws IOException{
            if(active!=null){if(active.token.equals(token)&&!active.stopping)return;throw new IOException("Another duty share is active on this device. Stop it using the notification first.");}
            Share s=new Share(token,endpoint);active=s;
            try{
                Intent i=new Intent(ctx,DriverLocationService.class);
                if(Build.VERSION.SDK_INT>=26)ctx.startForegroundService(i);else ctx.startService(i);
            }catch(Exception e){active=null;throw new IOException("Could not start duty sharing. Open the driver portal and retry.");}
        }
        static JSONObject status(String token)throws Exception{
            Share s=active;boolean own=s!=null&&s.token.equals(token);
            return new JSONObject().put("active",own&&!s.stopping).put("confirmed",own&&s.confirmed&&!s.stopping&&SystemClock.elapsedRealtime()-s.lastSuccess<90000)
              .put("message",own?s.message:lastMessage);
        }
        static void requestStop(Context ctx,String token){
            Share s=active;if(s==null||!s.token.equals(token))return;
            s.stopping=true;
            try{ctx.startService(new Intent(ctx,DriverLocationService.class).setAction(STOP).putExtra("share",s.id));}catch(Exception ignored){}
        }
        @Override public IBinder onBind(Intent intent){return null;}
        @Override public int onStartCommand(Intent intent,int flags,int startId){
            Share s=active;
            if(intent!=null&&STOP.equals(intent.getAction())){
                if(s!=null&&s.id.equals(intent.getStringExtra("share"))){share=s;finish("Location sharing stopped.");}
                else if(s==null)stopSelf();
                return START_NOT_STICKY;
            }
            if(s==null){stopSelf();return START_NOT_STICKY;}
            if(share==s&&!finished)return START_NOT_STICKY;
            share=s;finished=false;
            try{
                NotificationManager nm=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
                if(Build.VERSION.SDK_INT>=26){NotificationChannel channel=new NotificationChannel(CHANNEL,"Driver duty location",NotificationManager.IMPORTANCE_LOW);channel.setDescription("Visible while you share duty GPS with your school admin.");nm.createNotificationChannel(channel);}
                Notification n=notification(s);
                if(Build.VERSION.SDK_INT>=29)startForeground(NOTIFY,n,ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);else startForeground(NOTIFY,n);
                if(s.stopping){finish("Location sharing stopped.");return START_NOT_STICKY;}
                manager=(LocationManager)getSystemService(LOCATION_SERVICE);
                if(manager==null)throw new IOException("Location is unavailable.");
                listener=new LocationListener(){
                    public void onLocationChanged(Location fix){
                        if(finished||share!=s||s.stopping||fix==null||!fix.hasAccuracy()||fix.getAccuracy()<=0||Float.isInfinite(fix.getAccuracy())||Float.isNaN(fix.getAccuracy()))return;
                        if(fix.isFromMockProvider()){finish("Mock location detected. Sharing stopped.");return;}
                        long age=SystemClock.elapsedRealtimeNanos()-fix.getElapsedRealtimeNanos();
                        if(age>=0&&age<15_000_000_000L)latest=new Location(fix);
                    }
                    public void onProviderEnabled(String provider){}
                    public void onProviderDisabled(String provider){}
                    public void onStatusChanged(String provider,int status,Bundle extras){}
                };
                boolean requested=false;
                for(String provider:new String[]{LocationManager.GPS_PROVIDER,"fused",LocationManager.NETWORK_PROVIDER})try{
                    if(manager.isProviderEnabled(provider)){manager.requestLocationUpdates(provider,2000L,0f,listener,Looper.getMainLooper());requested=true;}
                }catch(IllegalArgumentException ignored){}
                if(!requested)throw new IOException("Turn on device Location before sharing.");
                handler.post(tick);
            }catch(Exception e){finish("Location service could not start. Check precise location and notifications.");}
            return START_NOT_STICKY;
        }
        private Notification notification(Share s){
            Intent stop=new Intent(this,DriverLocationService.class).setAction(STOP).putExtra("share",s.id);
            PendingIntent end=PendingIntent.getService(this,71,stop,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
            Intent open=new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent launch=PendingIntent.getActivity(this,72,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,CHANNEL):new Notification.Builder(this);
            return b.setSmallIcon(android.R.drawable.ic_menu_mylocation).setContentTitle("Driver duty location sharing")
                .setContentText(s.message).setStyle(new Notification.BigTextStyle().bigText(s.message+" Your school admin only. Tap Stop when duty ends."))
                .setContentIntent(launch).setOngoing(true).setOnlyAlertOnce(true).setPriority(Notification.PRIORITY_LOW)
                .setVisibility(Notification.VISIBILITY_PRIVATE).addAction(android.R.drawable.ic_menu_close_clear_cancel,"Stop sharing",end).build();
        }
        private void report(Share s,String message){
            if(finished||share!=s||s.stopping)return;
            s.message=message;
            try{((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).notify(NOTIFY,notification(s));}catch(Exception ignored){}
        }
        private final Runnable tick=new Runnable(){@Override public void run(){
            Share s=share;if(s==null||finished)return;
            long now=SystemClock.elapsedRealtime();
            if(s.stopping||now-s.started>=MAX_DUTY){finish("Duty sharing ended.");return;}
            if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED){finish("Location permission removed. Sharing stopped.");return;}
            NotificationManager nm=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
            if(Build.VERSION.SDK_INT>=24&&nm!=null&&!nm.areNotificationsEnabled()){finish("Sharing notification disabled. Sharing stopped.");return;}
            if(Build.VERSION.SDK_INT>=26&&nm!=null){NotificationChannel ch=nm.getNotificationChannel(CHANNEL);if(ch!=null&&ch.getImportance()==NotificationManager.IMPORTANCE_NONE){finish("Sharing notification disabled. Sharing stopped.");return;}}
            if((!s.confirmed&&now-s.started>90000)||(s.confirmed&&now-s.lastSuccess>90000)){
                String waiting="Duty sharing ON · waiting for network/GPS. Automatically resumes during this duty.";
                if(!waiting.equals(s.message))report(s,waiting);
            }
            Location fix=latest;
            if(!busy&&fix!=null&&fix.getTime()>lastSample&&now-lastAttempt>=8000&&System.currentTimeMillis()-fix.getTime()<45000){
                busy=true;lastAttempt=now;lastSample=fix.getTime();final boolean first=!s.confirmed;
                final Location point=new Location(fix);
                executor.execute(()->{
                    int code=0;boolean success=false;
                    try{
                        JSONObject body=new JSONObject().put("shareId",s.id).put("consent",first).put("resumeAfterOffline",true).put("dutyStartedAt",s.dutyStartedAt).put("latitude",point.getLatitude()).put("longitude",point.getLongitude()).put("accuracy",point.getAccuracy()).put("timestamp",point.getTime());
                        if(!s.stopping){code=post(s,first?"start":"update",body);success=code>=200&&code<300;}
                    }catch(Exception ignored){}
                    final int status=code;final boolean ok=success;
                    handler.post(()->{
                        busy=false;if(finished||share!=s||s.stopping)return;
                        if(ok){s.confirmed=true;s.lastSuccess=SystemClock.elapsedRealtime();report(s,"Live GPS sharing ON · accuracy "+(int)Math.ceil(point.getAccuracy())+" m");}
                        else if(status==401||status==403||status==409||status==423){finish("School login or duty sharing expired. Sharing stopped.");}
                        else report(s,"Duty sharing ON · waiting for network/GPS. Automatically resumes during this duty.");
                    });
                });
            }
            handler.postDelayed(this,2000);
        }};
        private static int post(Share s,String endpoint,JSONObject body)throws Exception{
            HttpURLConnection c=(HttpURLConnection)new URL(s.endpoint+endpoint).openConnection();
            // Endpoint is constructed from the verified portal origin, not
            // supplied by callers. Never follow redirects with a bearer.
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(10000);c.setReadTimeout(10000);c.setRequestMethod("POST");
            c.setRequestProperty("Authorization","Bearer "+s.token);c.setRequestProperty("Content-Type","application/json");c.setDoOutput(true);
            try{byte[] bytes=body.toString().getBytes(StandardCharsets.UTF_8);c.setFixedLengthStreamingMode(bytes.length);try(OutputStream out=c.getOutputStream()){out.write(bytes);}return c.getResponseCode();}
            finally{c.disconnect();}
        }
        private void finish(String message){
            if(finished)return;finished=true;Share s=share;
            handler.removeCallbacksAndMessages(null);
            if(manager!=null&&listener!=null)try{manager.removeUpdates(listener);}catch(Exception ignored){}
            manager=null;listener=null;latest=null;lastMessage=message;
            if(s!=null){s.stopping=true;s.message=message;
                // Queue STOP after any in-flight START/UPDATE. A stopped share
                // ID cannot recreate or cancel another active duty session.
                try{executor.execute(()->{try{post(s,"stop",new JSONObject().put("shareId",s.id));}catch(Exception ignored){}});}catch(Exception ignored){}
            }
            stopForeground(true);
            synchronized(DriverLocationService.class){if(active==s)active=null;}
            stopSelf();
        }
        // The driver explicitly started this duty share and has a persistent
        // Stop notification. Swiping the UI task away is not a Stop action.
        // The service is not restarted after force-stop, process death or
        // reboot; normal destruction still performs best-effort cleanup.
        @Override public void onTaskRemoved(Intent rootIntent){super.onTaskRemoved(rootIntent);}
        @Override public void onDestroy(){finish("Duty sharing stopped.");executor.shutdown();super.onDestroy();}
    }

}
