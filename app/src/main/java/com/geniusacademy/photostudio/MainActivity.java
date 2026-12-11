package com.geniusacademy.photostudio;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebSettings;
import android.webkit.WebResourceResponse;
import android.widget.Toast;
import android.util.Base64;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.webkit.WebViewAssetLoader;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Locale;

public class MainActivity extends Activity {
    private WebView webView;
    private PermissionRequest pendingWebPermission;
    private ValueCallback<Uri[]> fileCallback;
    private ActivityResultLauncher<String[]> permissionLauncher;
    private ActivityResultLauncher<String> filePicker;

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        permissionLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(), result -> {
                if (pendingWebPermission != null) {
                    boolean granted = checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
                    if (granted) pendingWebPermission.grant(pendingWebPermission.getResources());
                    else pendingWebPermission.deny();
                    pendingWebPermission = null;
                }
            });

        filePicker = registerForActivityResult(new ActivityResultContracts.GetContent(), uri -> {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(uri == null ? new Uri[0] : new Uri[]{uri});
                fileCallback = null;
            }
        });

        WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new OfflineAssetsHandler())
            .build();

        webView = new WebView(this);
        setContentView(webView);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setBlockNetworkLoads(true); // الوضع Offline: لا شيء يخرج إلى الإنترنت

        webView.addJavascriptInterface(new PhotoBridge(), "AndroidPhotoStudio");
        webView.setWebViewClient(new WebViewClient() {
            @Override public android.webkit.WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse r = assetLoader.shouldInterceptRequest(request.getUrl());
                if (r != null) return r;
                // أي طلب غير محلي يُرفض بدل أن يخرج للشبكة
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> {
                    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(request.getResources());
                    } else {
                        pendingWebPermission = request;
                        permissionLauncher.launch(new String[]{Manifest.permission.CAMERA});
                    }
                });
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                fileCallback = callback;
                filePicker.launch("image/*");
                return true;
            }
        });
        webView.loadUrl("https://appassets.androidplatform.net/assets/index.html");
    }

    // يقدّم ملفات assets مع MIME صحيح (خصوصاً .wasm) ويضمن عمل محرك MediaPipe محلياً.
    private class OfflineAssetsHandler implements WebViewAssetLoader.PathHandler {
        @Override public WebResourceResponse handle(String path) {
            try {
                if (path.startsWith("mediapipe/")) {
                    File f = new File(getFilesDir(), path);
                    if (f.isFile()) {
                        String m = mimeFor(path);
                        return new WebResourceResponse(m, m.contains("javascript") ? "utf-8" : null, new FileInputStream(f));
                    }
                }
                InputStream in = getAssets().open(path);
                return new WebResourceResponse(mimeFor(path), mimeFor(path).startsWith("text/") || mimeFor(path).contains("javascript") ? "utf-8" : null, in);
            } catch (Exception e) {
                return null;
            }
        }
    }

    private static String mimeFor(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "application/javascript";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        return "application/octet-stream"; // .tflite / .binarypb
    }

    private static final String[] ENGINE_FILES = {
        "selfie_segmentation.js", "selfie_segmentation.binarypb", "selfie_segmentation.tflite",
        "selfie_segmentation_landscape.tflite", "selfie_segmentation_solution_simd_wasm_bin.js",
        "selfie_segmentation_solution_simd_wasm_bin.wasm", "selfie_segmentation_solution_wasm_bin.js",
        "selfie_segmentation_solution_wasm_bin.wasm"};
    private static final String[] ENGINE_BASES = {
        "https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation@0.1.1675465747/",
        "https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/"};
    private volatile boolean downloading = false;

    private boolean engineFilePresent(String name) {
        if (new File(getFilesDir(), "mediapipe/" + name).isFile()) return true;
        try (InputStream in = getAssets().open("mediapipe/" + name)) { return true; } catch (Exception e) { return false; }
    }

    private void js(String code) { runOnUiThread(() -> { if (webView != null) webView.evaluateJavascript(code, null); }); }

    private class PhotoBridge {
        @JavascriptInterface public boolean engineReady() {
            for (String f : ENGINE_FILES) if (!engineFilePresent(f)) return false;
            return true;
        }

        // تحميل المحرك مرة واحدة فقط إلى تخزين التطبيق، وبعدها يعمل بدون إنترنت.
        @JavascriptInterface public void downloadEngine() {
            if (downloading) return;
            downloading = true;
            new Thread(() -> {
                boolean ok = true; String msg = "";
                try {
                    File dir = new File(getFilesDir(), "mediapipe");
                    dir.mkdirs();
                    for (int i = 0; i < ENGINE_FILES.length; i++) {
                        String name = ENGINE_FILES[i];
                        File out = new File(dir, name);
                        if (!(out.isFile() && out.length() > 1000)) {
                            boolean got = false; Exception last = new Exception("unknown");
                            for (String base : ENGINE_BASES) {
                                File tmp = new File(dir, name + ".part");
                                try {
                                    HttpURLConnection c = (HttpURLConnection) new URL(base + name).openConnection();
                                    c.setConnectTimeout(20000); c.setReadTimeout(60000);
                                    if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
                                    try (InputStream in = c.getInputStream(); FileOutputStream fo = new FileOutputStream(tmp)) {
                                        byte[] buf = new byte[16384]; int n;
                                        while ((n = in.read(buf)) > 0) fo.write(buf, 0, n);
                                    }
                                    if (tmp.length() < 1000) throw new Exception("ملف غير صالح");
                                    if (!tmp.renameTo(out)) throw new Exception("تعذر حفظ الملف");
                                    got = true; break;
                                } catch (Exception e) { last = e; tmp.delete(); }
                            }
                            if (!got) throw last;
                        }
                        js("window.onEngineProgress&&window.onEngineProgress(" + (i + 1) + "," + ENGINE_FILES.length + ")");
                    }
                } catch (Exception e) { ok = false; msg = String.valueOf(e.getMessage()); }
                downloading = false;
                js("window.onEngineDone&&window.onEngineDone(" + ok + "," + JSONObject.quote(msg) + ")");
            }).start();
        }

        @JavascriptInterface public void saveImage(String dataUrl) {
            try {
                String payload = dataUrl.substring(dataUrl.indexOf(",") + 1);
                byte[] bytes = Base64.decode(payload, Base64.DEFAULT);
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, "GENIUS-PHOTO-" + System.currentTimeMillis() + ".jpg");
                values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                if (Build.VERSION.SDK_INT >= 29) {
                    values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/GENIUS AI PHOTO STUDIO");
                    values.put(MediaStore.Images.Media.IS_PENDING, 1);
                }
                Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new Exception("تعذر إنشاء ملف الصورة");
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    if (out == null) throw new Exception("تعذر فتح ملف الصورة");
                    out.write(bytes);
                    out.flush();
                }
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues ready = new ContentValues();
                    ready.put(MediaStore.Images.Media.IS_PENDING, 0);
                    getContentResolver().update(uri, ready, null, null);
                }
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "تم حفظ الصورة في معرض الهاتف", Toast.LENGTH_LONG).show());
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "تعذر حفظ الصورة: " + e.getMessage(), Toast.LENGTH_LONG).show());
            }
        }
    }

    @Override public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override protected void onDestroy() {
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
