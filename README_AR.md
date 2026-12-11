# GENIUS AI PHOTO STUDIO — Android project

هذا **مشروع Android Studio قابل للبناء** وليس ملف APK جاهزاً.

## البناء
1. ثبّت Android Studio حديثاً وJDK 17.
2. افتح مجلد `GENIUS_AI_PHOTO_STUDIO_ANDROID` في Android Studio.
3. اسمح بمزامنة Gradle وثبّت Android SDK Platform 35 عند الطلب.
4. من القائمة: Build → Build Bundle(s) / APK(s) → Build APK(s).
5. ستجد APK عادةً في `app/build/outputs/apk/debug/app-debug.apk`.

## ما تتضمنه النسخة
- واجهة استوديو عربية.
- WebView يعمل على أصل HTTPS محلي آمن عبر WebViewAssetLoader.
- طلب صلاحية الكاميرا وتمرير إذن الكاميرا إلى المتصفح الداخلي.
- اختيار خلفية من الهاتف.
- حفظ الصورة عبر Android MediaStore في Pictures/GENIUS AI PHOTO STUDIO.
- محرك قصّ تجريبي MediaPipe Selfie Segmentation يُحمّل من CDN، ولذلك يتطلب الإنترنت.

## ملاحظات مهمة
- يلزم اتصال إنترنت لتحميل مكتبة MediaPipe من jsDelivr في هذه النسخة.
- جودة العزل تعتمد على الإضاءة والهاتف؛ هذه نسخة أولية وليست بديلاً عن تطبيق كاميرا Native متكامل.
- لا توجد خدمة خلفية أو رفع صور. المعالجة تتم داخل واجهة التطبيق.
- لم يتم إنتاج APK داخل بيئة التسليم؛ يجب بناؤه من Android Studio.
