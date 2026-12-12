# بناء APK عبر GitHub Actions – GENIUS AI PHOTO STUDIO v1.17

هذا المشروع مجهز لبناء APK تجريبي (Debug) على خوادم GitHub Actions.

## الخطوات
1. أنشئ مستودعاً جديداً على https://github.com/new واجعله Private إذا كان المشروع خاصاً.
2. فك ضغط ملف ZIP على الكمبيوتر.
3. ارفع **محتويات** مجلد `GENIUS_AI_PHOTO_STUDIO_ANDROID` إلى جذر المستودع، بحيث يظهر `app/` و`build.gradle` و`.github/` مباشرة في الصفحة الرئيسية للمستودع.
4. افتح تبويب **Actions** وفعّل GitHub Actions إذا طلب GitHub ذلك.
5. اختر **Build GENIUS AI PHOTO STUDIO APK** ثم **Run workflow**.
6. انتظر انتهاء المهمة بحالة خضراء.
7. من صفحة التشغيل نزّل الملف من قسم **Artifacts** باسم `GENIUS-AI-PHOTO-STUDIO-v1.17-debug`.
8. عند تشغيل البناء يدوياً، ينشئ سير العمل أيضاً GitHub Release يحتوي APK قابلاً للتنزيل مباشرة.

## البناء التلقائي
كل `push` إلى فرع `main` أو `master` يشغّل البناء ويرفع APK إلى Artifacts. إنشاء Release يتم عند التشغيل اليدوي فقط.

## ملاحظات مهمة
- هذا يبني APK من نوع **Debug** للتجربة، وليس إصداراً نهائياً موقعاً بمفتاح نشر خاص.
- لا تضع keystore أو كلمات مرور التوقيع داخل المستودع. لإصدار Production، تُحفظ بيانات التوقيع في GitHub Actions Secrets ويضاف إعداد signing منفصل.
- لم يتم تأكيد نجاح البناء حتى تنفذ GitHub Actions فعلياً؛ إذا فشل، افتح سجل المهمة وانسخ أول رسالة `FAILURE` أو ارفع ملف سجل البناء لتصحيحها.
- رقم الإصدار مضبوط في `app/build.gradle`: `versionName 1.17` و`versionCode 18`.
