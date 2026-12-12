package com.geniusacademy.photostudio;

import android.Manifest;
import androidx.activity.ComponentActivity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.ContentUris;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import java.io.ByteArrayOutputStream;
import org.json.JSONArray;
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
import android.util.Size;
import android.graphics.Matrix;
import android.hardware.display.DisplayManager;
import androidx.camera.core.AspectRatioStrategy;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageCapture;
import androidx.camera.core.ImageCaptureException;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.core.resolutionselector.ResolutionStrategy;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.core.content.ContextCompat;
import com.google.common.util.concurrent.ListenableFuture;
import java.nio.ByteBuffer;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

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

public class MainActivity extends ComponentActivity {
    private WebView webView;
    private PermissionRequest pendingWebPermission;
    private ValueCallback<Uri[]> fileCallback;
    private ActivityResultLauncher<String[]> permissionLauncher;
    private ActivityResultLauncher<String> filePicker;

    // ---- CameraX: معاينة خفيفة (ImageAnalysis) + التقاط نهائي بدقة الحساس (ImageCapture) ----
    private ProcessCameraProvider cameraProvider;
    private ImageAnalysis analysis;
    private ImageCapture capture;
    private final ExecutorService camExec = Executors.newSingleThreadExecutor();
    private final Object frameLock = new Object();
    private final ByteArrayOutputStream frameBos = new ByteArrayOutputStream(128 * 1024);
    private byte[] latestJpeg;
    private int frameSeq = 0, servedSeq = -1;
    private volatile byte[] stillJpeg;
    private String pendingCamFacing;
    private DisplayManager.DisplayListener displayListener;

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        permissionLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(), result -> {
                if (pendingWebPermission != null) {
                    java.util.List<String> ok = new java.util.ArrayList<>();
                    for (String r : pendingWebPermission.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) ok.add(r);
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) ok.add(r);
                    }
                    if (ok.isEmpty()) pendingWebPermission.deny();
                    else pendingWebPermission.grant(ok.toArray(new String[0]));
                    pendingWebPermission = null;
                }
                if (pendingCamFacing != null) {
                    String f = pendingCamFacing; pendingCamFacing = null;
                    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) bindCamera(f);
                    else js("window.onCamReady&&window.onCamReady(false,0,0," + JSONObject.quote("إذن الكاميرا مرفوض") + ")");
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
            .addPathHandler("/frame/", new LiveFrameHandler())      // آخر إطار معاينة (JPEG صغير)
            .addPathHandler("/capture/", new StillHandler())        // آخر صورة نهائية بدقة الحساس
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
                    java.util.List<String> need = new java.util.ArrayList<>();
                    for (String r : request.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.CAMERA);
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.RECORD_AUDIO);
                    }
                    if (need.isEmpty()) {
                        request.grant(request.getResources());
                    } else {
                        pendingWebPermission = request;
                        permissionLauncher.launch(need.toArray(new String[0]));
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

        // يبقي اتجاه الصور صحيحاً عند تدوير الشاشة (بما فيه 180° الذي لا يُطلق onConfigurationChanged)
        displayListener = new DisplayManager.DisplayListener() {
            @Override public void onDisplayAdded(int id) {}
            @Override public void onDisplayRemoved(int id) {}
            @Override public void onDisplayChanged(int id) { applyRotation(); }
        };
        ((DisplayManager) getSystemService(DISPLAY_SERVICE)).registerDisplayListener(displayListener, null);
    }

    // ===================== CameraX =====================
    @SuppressWarnings("deprecation")
    private int displayRotation() { return getWindowManager().getDefaultDisplay().getRotation(); }

    private void applyRotation() {
        int r = displayRotation();
        if (analysis != null) analysis.setTargetRotation(r);
        if (capture != null) capture.setTargetRotation(r);
    }

    private void camFail(String event, String msg) {
        js("window." + event + "&&window." + event + "(false,0,0," + JSONObject.quote(String.valueOf(msg)) + ")");
    }

    private void bindCamera(String facing) {
        final ListenableFuture<ProcessCameraProvider> fut = ProcessCameraProvider.getInstance(this);
        fut.addListener(() -> {
            try {
                cameraProvider = fut.get();
                cameraProvider.unbindAll();
                synchronized (frameLock) { latestJpeg = null; frameSeq = 0; servedSeq = -1; }
                stillJpeg = null;
                int rot = displayRotation();

                // معاينة: ~640×480 تكفي لدقة العزل الحي (480px) وتُبقي النقل سريعاً
                ResolutionSelector analysisSel = new ResolutionSelector.Builder()
                    .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
                    .setResolutionStrategy(new ResolutionStrategy(new Size(640, 480), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
                    .build();
                analysis = new ImageAnalysis.Builder()
                    .setResolutionSelector(analysisSel)
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                    .setTargetRotation(rot).build();
                analysis.setAnalyzer(camExec, this::onAnalysisFrame);

                // نهائي: 4:3 (كامل منطقة الحساس) بأعلى دقة متاحة وأعلى جودة
                ResolutionSelector captureSel = new ResolutionSelector.Builder()
                    .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
                    .setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY)
                    .build();
                capture = new ImageCapture.Builder()
                    .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
                    .setResolutionSelector(captureSel)
                    .setJpegQuality(97)
                    .setTargetRotation(rot).build();

                // بلا Preview عمداً: المعاينة تُرسم في الـ WebView بعد العزل. تركيبة YUV(تحليل)+JPEG(أقصى) مضمونة على كل الأجهزة.
                CameraSelector sel = "environment".equals(facing) ? CameraSelector.DEFAULT_BACK_CAMERA : CameraSelector.DEFAULT_FRONT_CAMERA;
                cameraProvider.bindToLifecycle(this, sel, analysis, capture);

                int w = 0, h = 0;
                if (capture.getResolutionInfo() != null) { w = capture.getResolutionInfo().getResolution().getWidth(); h = capture.getResolutionInfo().getResolution().getHeight(); }
                js("window.onCamReady&&window.onCamReady(true," + w + "," + h + ",'')");
            } catch (Throwable t) {
                analysis = null; capture = null;
                camFail("onCamReady", t.getClass().getSimpleName() + ": " + t.getMessage());
            }
        }, ContextCompat.getMainExecutor(this));
    }

    private void unbindCamera() {
        try { if (cameraProvider != null) cameraProvider.unbindAll(); } catch (Throwable ignore) {}
        analysis = null; capture = null; stillJpeg = null;
        synchronized (frameLock) { latestJpeg = null; }
    }

    // يُستدعى على camExec: RGBA → تدوير → JPEG صغير يقرأه الـ WebView عبر /frame/latest.jpg
    private void onAnalysisFrame(ImageProxy image) {
        try {
            Bitmap bm = image.toBitmap();
            int rot = image.getImageInfo().getRotationDegrees();
            if (rot != 0) {
                Matrix m = new Matrix(); m.postRotate(rot);
                Bitmap r = Bitmap.createBitmap(bm, 0, 0, bm.getWidth(), bm.getHeight(), m, false);
                bm.recycle(); bm = r;
            }
            frameBos.reset();
            bm.compress(Bitmap.CompressFormat.JPEG, 85, frameBos);
            bm.recycle();
            byte[] bytes = frameBos.toByteArray();
            synchronized (frameLock) { latestJpeg = bytes; frameSeq++; }
        } catch (Throwable t) {
            // نتخطى هذا الإطار فقط
        } finally {
            image.close();
        }
    }

    // الالتقاط النهائي: JPEG كامل الدقة → فك (بتصغير صحيح 2^n فقط عند الحاجة) → تدوير بالبكسل → JPEG 96
    private void takeStill(int maxLong) {
        if (capture == null) { camFail("onStillReady", "الكاميرا غير مفعّلة"); return; }
        final int cap = maxLong > 0 ? maxLong : 4096;
        capture.takePicture(camExec, new ImageCapture.OnImageCapturedCallback() {
            @Override public void onCaptureSuccess(ImageProxy image) {
                byte[] data; int rot;
                try {
                    ByteBuffer buf = image.getPlanes()[0].getBuffer();
                    data = new byte[buf.remaining()]; buf.get(data);
                    rot = image.getImageInfo().getRotationDegrees();
                } finally { image.close(); }
                try {
                    BitmapFactory.Options b = new BitmapFactory.Options();
                    b.inJustDecodeBounds = true;
                    BitmapFactory.decodeByteArray(data, 0, data.length, b);
                    int lng = Math.max(b.outWidth, b.outHeight), sample = 1;
                    while (lng / (sample * 2) >= cap * 0.75) sample *= 2;   // لا نخفض الدقة دون الحاجة
                    BitmapFactory.Options o = new BitmapFactory.Options();
                    o.inSampleSize = sample;
                    Bitmap bm = BitmapFactory.decodeByteArray(data, 0, data.length, o);
                    data = null;
                    if (bm == null) throw new Exception("تعذر فك الصورة");
                    if (rot != 0) {
                        Matrix m = new Matrix(); m.postRotate(rot);
                        Bitmap r = Bitmap.createBitmap(bm, 0, 0, bm.getWidth(), bm.getHeight(), m, false);
                        bm.recycle(); bm = r;
                    }
                    ByteArrayOutputStream bos = new ByteArrayOutputStream(1 << 22);
                    bm.compress(Bitmap.CompressFormat.JPEG, 96, bos);
                    int w = bm.getWidth(), h = bm.getHeight();
                    bm.recycle();
                    stillJpeg = bos.toByteArray();
                    js("window.onStillReady&&window.onStillReady(true," + w + "," + h + ",'')");
                } catch (Throwable t) {
                    camFail("onStillReady", t.getClass().getSimpleName() + ": " + t.getMessage());
                }
            }
            @Override public void onError(ImageCaptureException e) { camFail("onStillReady", e.getMessage()); }
        });
    }

    private static WebResourceResponse jpegResponse(int code, String reason, byte[] body) {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        return new WebResourceResponse("image/jpeg", null, code, reason, h,
            new ByteArrayInputStream(body == null ? new byte[0] : body));
    }

    private class LiveFrameHandler implements WebViewAssetLoader.PathHandler {
        @Override public WebResourceResponse handle(String path) {
            byte[] b; boolean fresh;
            synchronized (frameLock) {
                b = latestJpeg; fresh = b != null && frameSeq != servedSeq;
                if (fresh) servedSeq = frameSeq;
            }
            return fresh ? jpegResponse(200, "OK", b) : jpegResponse(204, "No Content", null);   // 204: لا إطار جديد
        }
    }

    private class StillHandler implements WebViewAssetLoader.PathHandler {
        @Override public WebResourceResponse handle(String path) {
            byte[] b = stillJpeg;
            return b == null ? jpegResponse(404, "Not Found", null) : jpegResponse(200, "OK", b);
        }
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
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        return "application/octet-stream"; // .tflite / .binarypb
    }

    private static final String[] ENGINE_FILES = {
        "vision_bundle.mjs", "wasm/vision_wasm_internal.js", "wasm/vision_wasm_internal.wasm",
        "wasm/vision_wasm_nosimd_internal.js", "wasm/vision_wasm_nosimd_internal.wasm"};
    private static final String[] ENGINE_BASES = {
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/"};
    private volatile boolean downloading = false;
    // محرك ONNX Runtime Web لنموذج MODNet (تحميل مرة واحدة، اختياري)
    private static final String[] ORT_FILES = {"ort.wasm.min.js", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"};
    private static final String ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/";
    private volatile boolean ortDownloading = false;
    private OutputStream videoOut;
    private Uri videoUri;
    private String videoMime = "video/mp4";
    private Uri lastUri;
    private String lastMime;

    private boolean engineFilePresent(String name) {
        if (new File(getFilesDir(), "mediapipe/" + name).isFile()) return true;
        try (InputStream in = getAssets().open("mediapipe/" + name)) { return true; } catch (Exception e) { return false; }
    }

    private void js(String code) { runOnUiThread(() -> { if (webView != null) webView.evaluateJavascript(code, null); }); }

    private OutputStream imageOut;
    private Uri imageUri;

    private class PhotoBridge {
        // ---- CameraX ----
        @JavascriptInterface public void camStart(String facing) {
            runOnUiThread(() -> {
                if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    pendingCamFacing = facing;
                    permissionLauncher.launch(new String[]{Manifest.permission.CAMERA});
                } else bindCamera(facing);
            });
        }
        @JavascriptInterface public void camStop() { runOnUiThread(MainActivity.this::unbindCamera); }
        @JavascriptInterface public void camCapture(int maxLong) { runOnUiThread(() -> takeStill(maxLong)); }

        // ---- حفظ الصورة النهائية على دفعات (صورة 12MP تتجاوز حدود data URL الكبيرة) ----
        @JavascriptInterface public synchronized boolean imageBegin() {
            try {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Images.Media.DISPLAY_NAME, "GENIUS-PHOTO-" + System.currentTimeMillis() + ".jpg");
                v.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                if (Build.VERSION.SDK_INT >= 29) {
                    v.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/GENIUS AI PHOTO STUDIO");
                    v.put(MediaStore.Images.Media.IS_PENDING, 1);
                }
                imageUri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                if (imageUri == null) throw new Exception("تعذر إنشاء ملف الصورة");
                imageOut = getContentResolver().openOutputStream(imageUri);
                if (imageOut == null) throw new Exception("تعذر فتح ملف الصورة");
                return true;
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "تعذر حفظ الصورة: " + e.getMessage(), Toast.LENGTH_LONG).show());
                imageUri = null; imageOut = null;
                return false;
            }
        }

        @JavascriptInterface public synchronized void imageChunk(String b64) {
            try { if (imageOut != null) imageOut.write(Base64.decode(b64, Base64.DEFAULT)); }
            catch (Exception e) { try { imageOut.close(); } catch (Exception ignore) {} imageOut = null; }
        }

        @JavascriptInterface public synchronized void imageEnd(boolean ok) {
            boolean good = ok && imageOut != null;
            try { if (imageOut != null) { imageOut.flush(); imageOut.close(); } } catch (Exception e) { good = false; }
            imageOut = null;
            if (imageUri != null) {
                if (good) {
                    if (Build.VERSION.SDK_INT >= 29) {
                        ContentValues ready = new ContentValues();
                        ready.put(MediaStore.Images.Media.IS_PENDING, 0);
                        getContentResolver().update(imageUri, ready, null, null);
                    }
                    lastUri = imageUri; lastMime = "image/jpeg";
                    js("window.onSaved&&window.onSaved()");
                } else {
                    try { getContentResolver().delete(imageUri, null, null); } catch (Exception ignore) {}
                }
                imageUri = null;
            }
            final boolean fin = good;
            runOnUiThread(() -> Toast.makeText(MainActivity.this, fin ? "تم حفظ الصورة في معرض الهاتف" : "تعذر حفظ الصورة", Toast.LENGTH_LONG).show());
        }

        @JavascriptInterface public boolean ortReady() {
            for (String f : ORT_FILES) { File x = new File(getFilesDir(), "mediapipe/ort/" + f); if (!x.isFile() || x.length() < 1000) return false; }
            return true;
        }

        @JavascriptInterface public void downloadOrt() {
            if (ortDownloading) return;
            ortDownloading = true;
            new Thread(() -> {
                boolean ok = true; String msg = "";
                try {
                    File dir = new File(getFilesDir(), "mediapipe/ort");
                    dir.mkdirs();
                    for (String name : ORT_FILES) {
                        File out = new File(dir, name);
                        if (out.isFile() && out.length() > 1000) continue;
                        File tmp = new File(dir, name + ".part");
                        try {
                            HttpURLConnection c = (HttpURLConnection) new URL(ORT_BASE + name).openConnection();
                            c.setConnectTimeout(20000); c.setReadTimeout(60000);
                            if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode() + " " + name);
                            try (InputStream in = c.getInputStream(); FileOutputStream fo = new FileOutputStream(tmp)) {
                                byte[] buf = new byte[16384]; int n;
                                while ((n = in.read(buf)) > 0) fo.write(buf, 0, n);
                            }
                            if (tmp.length() < 1000) throw new Exception("ملف غير صالح " + name);
                            if (!tmp.renameTo(out)) throw new Exception("تعذر حفظ " + name);
                        } catch (Exception e) { tmp.delete(); throw e; }
                    }
                } catch (Exception e) { ok = false; msg = String.valueOf(e.getMessage()); }
                ortDownloading = false;
                js("window.onOrtDone&&window.onOrtDone(" + ok + "," + JSONObject.quote(msg) + ")");
            }).start();
        }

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
                    new File(dir, "wasm").mkdirs();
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

        // حفظ الفيديو على دفعات (الجافاسكربت يرسل أجزاء base64)
        @JavascriptInterface public synchronized boolean videoBegin(String mime) {
            try {
                boolean mp4 = mime != null && mime.contains("mp4");
                videoMime = mp4 ? "video/mp4" : "video/webm";
                ContentValues v = new ContentValues();
                v.put(MediaStore.Video.Media.DISPLAY_NAME, "GENIUS-VIDEO-" + System.currentTimeMillis() + (mp4 ? ".mp4" : ".webm"));
                v.put(MediaStore.Video.Media.MIME_TYPE, mp4 ? "video/mp4" : "video/webm");
                if (Build.VERSION.SDK_INT >= 29) {
                    v.put(MediaStore.Video.Media.RELATIVE_PATH, "Movies/GENIUS AI PHOTO STUDIO");
                    v.put(MediaStore.Video.Media.IS_PENDING, 1);
                }
                videoUri = getContentResolver().insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, v);
                if (videoUri == null) throw new Exception("تعذر إنشاء ملف الفيديو");
                videoOut = getContentResolver().openOutputStream(videoUri);
                if (videoOut == null) throw new Exception("تعذر فتح ملف الفيديو");
                return true;
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "تعذر حفظ الفيديو: " + e.getMessage(), Toast.LENGTH_LONG).show());
                videoUri = null; videoOut = null;
                return false;
            }
        }

        @JavascriptInterface public synchronized void videoChunk(String b64) {
            try { if (videoOut != null) videoOut.write(Base64.decode(b64, Base64.DEFAULT)); }
            catch (Exception e) { try { videoOut.close(); } catch (Exception ignore) {} videoOut = null; }
        }

        @JavascriptInterface public synchronized void videoEnd(boolean ok) {
            boolean good = ok && videoOut != null;
            try { if (videoOut != null) { videoOut.flush(); videoOut.close(); } } catch (Exception e) { good = false; }
            videoOut = null;
            if (videoUri != null) {
                if (good) {
                    if (Build.VERSION.SDK_INT >= 29) {
                        ContentValues ready = new ContentValues();
                        ready.put(MediaStore.Video.Media.IS_PENDING, 0);
                        getContentResolver().update(videoUri, ready, null, null);
                    }
                    lastUri = videoUri; lastMime = videoMime;
                    js("window.onSaved&&window.onSaved()");
                } else {
                    try { getContentResolver().delete(videoUri, null, null); } catch (Exception ignore) {}
                }
                videoUri = null;
            }
            final boolean fin = good;
            runOnUiThread(() -> Toast.makeText(MainActivity.this, fin ? "تم حفظ الفيديو في معرض الهاتف" : "تعذر حفظ الفيديو", Toast.LENGTH_LONG).show());
        }

        // ---- معرض التطبيق: ملفات GENIUS-* التي حفظها التطبيق ----
        @JavascriptInterface public String listMedia() {
            JSONArray arr = new JSONArray();
            try {
                addMedia(arr, MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image");
                addMedia(arr, MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "video");
            } catch (Exception e) { /* قائمة فارغة */ }
            return arr.toString();
        }

        private void addMedia(JSONArray arr, Uri base, String type) throws Exception {
            String[] proj = {MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DATE_ADDED, MediaStore.MediaColumns.MIME_TYPE};
            try (Cursor c = getContentResolver().query(base, proj, MediaStore.MediaColumns.DISPLAY_NAME + " LIKE ?", new String[]{"GENIUS-%"}, MediaStore.MediaColumns.DATE_ADDED + " DESC")) {
                if (c == null) return;
                while (c.moveToNext()) {
                    JSONObject o = new JSONObject();
                    o.put("id", c.getLong(0)); o.put("date", c.getLong(1)); o.put("mime", c.getString(2)); o.put("type", type);
                    arr.put(o);
                }
            }
        }

        private String toDataUrl(Bitmap bm, int q) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            bm.compress(Bitmap.CompressFormat.JPEG, q, bo);
            return "data:image/jpeg;base64," + Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP);
        }

        @JavascriptInterface public String thumb(String type, long id) {
            try {
                boolean video = "video".equals(type);
                Uri u = ContentUris.withAppendedId(video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id);
                Bitmap bm;
                if (Build.VERSION.SDK_INT >= 29) bm = getContentResolver().loadThumbnail(u, new android.util.Size(260, 260), null);
                else if (video) bm = MediaStore.Video.Thumbnails.getThumbnail(getContentResolver(), id, MediaStore.Video.Thumbnails.MINI_KIND, null);
                else bm = MediaStore.Images.Thumbnails.getThumbnail(getContentResolver(), id, MediaStore.Images.Thumbnails.MINI_KIND, null);
                return bm == null ? "" : toDataUrl(bm, 78);
            } catch (Exception e) { return ""; }
        }

        @JavascriptInterface public String fullImage(long id) {
            try {
                Uri u = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id);
                BitmapFactory.Options o = new BitmapFactory.Options();
                o.inJustDecodeBounds = true;
                try (InputStream in = getContentResolver().openInputStream(u)) { BitmapFactory.decodeStream(in, null, o); }
                int s = 1;
                while (Math.max(o.outWidth, o.outHeight) / s > 1800) s *= 2;
                BitmapFactory.Options o2 = new BitmapFactory.Options();
                o2.inSampleSize = s;
                try (InputStream in = getContentResolver().openInputStream(u)) {
                    Bitmap bm = BitmapFactory.decodeStream(in, null, o2);
                    return bm == null ? "" : toDataUrl(bm, 88);
                }
            } catch (Exception e) { return ""; }
        }

        @JavascriptInterface public void openMedia(String type, long id, String mime) {
            runOnUiThread(() -> {
                try {
                    boolean video = "video".equals(type);
                    Uri u = ContentUris.withAppendedId(video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id);
                    Intent i = new Intent(Intent.ACTION_VIEW);
                    i.setDataAndType(u, (mime == null || mime.isEmpty()) ? (video ? "video/*" : "image/jpeg") : mime);
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(i);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "لا يوجد تطبيق لعرض الملف", Toast.LENGTH_LONG).show();
                }
            });
        }

        // فتح آخر صورة/فيديو محفوظ في عارض الهاتف
        @JavascriptInterface public void openLastMedia() {
            runOnUiThread(() -> {
                if (lastUri == null) { Toast.makeText(MainActivity.this, "لا يوجد ملف لفتحه", Toast.LENGTH_SHORT).show(); return; }
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW);
                    i.setDataAndType(lastUri, lastMime);
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(i);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "لا يوجد تطبيق لعرض الملف", Toast.LENGTH_LONG).show();
                }
            });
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
                lastUri = uri; lastMime = "image/jpeg";
                js("window.onSaved&&window.onSaved()");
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
        try { ((DisplayManager) getSystemService(DISPLAY_SERVICE)).unregisterDisplayListener(displayListener); } catch (Exception ignore) {}
        unbindCamera();
        camExec.shutdown();
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
