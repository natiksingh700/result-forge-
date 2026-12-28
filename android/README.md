# ResultForge Android shell

An installable Android 6+ (API 23) app for the existing ResultForge portal. The app uses the same HTTPS origin and school accounts; no school data is packaged in the APK. It uses the system WebView, file picker, camera permission, Android print service, and Storage Access Framework for exports. Internet access is required. Browser links remain unchanged outside the app.

The public signed installer is `android/releases/ResultForge.apk`; the website exposes only `/download/resultforge.apk` as an attachment. APKs are not Play Store releases.

## Build and sign an update

Install Android platform 35, build-tools 35.0.0 and a Java compiler (JDK or Eclipse ECJ). Set `ANDROID_PLATFORM_JAR`, `ANDROID_BUILD_TOOLS`, optionally `ECJ_JAR`, `RF_ANDROID_KEYSTORE` and `RF_ANDROID_KEY_PASS`. Increase the manifest versionCode for each released update. Run `bash android/build-apk.sh`. Use the **same private owner signing key**, never place it or its password in the repository. Confirm the signing certificate SHA-256 against the existing released APK.

The app uses an origin-scoped WebMessagePort for native PDF printing and local document exports. Files are saved only with a user-selected system destination; temporary data is private and deleted on completion/cancellation. There is no arbitrary JavaScript-to-Java interface. Camera access is granted only to the school portal, only after Android permission. Manual attendance remains available.

## White Label school APKs

Super Admin → Schools → White Label → enable and save → Download Android build settings.
Run `bash android/build-branded-apk.sh /path/to/school-android-branding.json` with
the existing private signing prerequisites. A separate school package with the
school's installed app name/icon opens the permanent school link. The shared APK
is not overwritten. Distribute the signed per-school output securely to the
customer; do not commit generated school APKs or private signing credentials.
For an updated APK, increment versionCode in the template before rebuilding with
the same package and signing key. No separate database is required.

## Screen privacy

The native activity sets Android FLAG_SECURE before displaying any portal content. This blocks ordinary screenshots, screen recording and non-secure display capture, including task previews. The shared activity is also used for school-branded APKs. It does not restrict browsers, exported documents or photography of the physical screen. Existing installs require the same-signed native update.
