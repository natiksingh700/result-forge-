'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
test('Android screen capture restriction is applied before any school view is shown',()=>{
 const source=fs.readFileSync('android/src/com/resultforge/school/MainActivity.java','utf8');
 const start=source.indexOf('void onCreate(Bundle state)'),flag=source.indexOf('getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE)',start),content=source.indexOf('setContentView(root)',start),webview=source.indexOf('new WebView(this)',start);
 assert(start>=0&&flag>start&&flag<content&&flag<webview);
 assert(!/clearFlags\([^)]*FLAG_SECURE/.test(source));
 const manifest=fs.readFileSync('android/AndroidManifest.xml','utf8');
 assert(manifest.includes('package="com.resultforge.school"'));
});
