#!/usr/bin/env bash
# Uses the same private owner signing prerequisites as build-apk.sh.
# Each school has a distinct Android package, so it can coexist with ResultForge.
set -euo pipefail
cd "$(dirname "$0")"
[[ $# -eq 1 ]] || { echo "Usage: build-branded-apk.sh school-android-branding.json" >&2; exit 2; }
config="$(realpath "$1")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp -R AndroidManifest.xml build-apk.sh res src "$work/"
python3 - "$config" "$work" <<'PY'
import sys,json,re,base64,pathlib,urllib.parse,xml.etree.ElementTree as ET
cfg=json.load(open(sys.argv[1])); root=pathlib.Path(sys.argv[2])
name=cfg['name']; slug=cfg['slug']; pkg=cfg['packageId']; url=cfg['homeUrl']; parsed=urllib.parse.urlsplit(url)
if not isinstance(name,str) or not name.strip() or len(name)>100 or not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,47}',slug) or not re.fullmatch(r'com\.resultforge\.school\.s[1-9][0-9]*',pkg):
    raise SystemExit('Invalid school settings')
if parsed.scheme!='https' or parsed.netloc!='result-forge.onrender.com' or parsed.path!='/school/'+slug+'/' or parsed.query or parsed.fragment:
    raise SystemExit('Build must use the verified ResultForge branded school URL')
ns='http://schemas.android.com/apk/res/android'; ET.register_namespace('android',ns)
tree=ET.parse(root/'AndroidManifest.xml'); manifest=tree.getroot();manifest.set('package',pkg)
app=manifest.find('application'); app.set('{'+ns+'}label',name.replace("'", "\\'").replace('"','\\"')); app.find('activity').set('{'+ns+'}name','com.resultforge.school.MainActivity')
if cfg.get('logo'):
    m=re.fullmatch(r'data:image/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})',cfg['logo'])
    if not m: raise SystemExit('Invalid logo')
    logo=base64.b64decode(m[2],validate=True)
    if len(logo)>250*1024: raise SystemExit('Logo too large')
    (root/'res/drawable/ic_launcher.xml').unlink()
    (root/('res/drawable/ic_launcher.'+('png' if m[1]=='png' else 'jpg'))).write_bytes(logo)
tree.write(root/'AndroidManifest.xml',encoding='UTF-8',xml_declaration=True)
java=root/'src/com/resultforge/school/MainActivity.java'; s=java.read_text()
s=s.replace('HOME=ORIGIN+"/";','HOME=ORIGIN+"/school/'+slug+'/";')
s=s.replace('ResultForgeAndroid/1.0','ResultForgeAndroid/'+manifest.get('{'+ns+'}versionName','1.0.0'))
# Native navigation stays on the branded entry point (assets and API calls are
# same-origin subresources and are not top-level WebView navigations).
# Native messages and error titles use the school name, escaped as Java string.
import json
jname=json.dumps(name,ensure_ascii=True)[1:-1]
s=s.replace('ResultForge could not connect.',jname+' could not connect.').replace('Exit ResultForge?', 'Exit '+jname+'?').replace('ResultForge document',jname+' document')
java.write_text(s)
(root/'slug').write_text(slug)
PY
slug="$(cat "$work/slug")"
(cd "$work" && bash build-apk.sh)
mkdir -p releases/branded
cp "$work/releases/ResultForge.apk" "releases/branded/$slug.apk"
python3 - "$config" "$work/AndroidManifest.xml" "releases/branded/$slug.apk" <<'PYMETA'
import sys,json,pathlib,hashlib,xml.etree.ElementTree as ET
cfg=json.load(open(sys.argv[1])); manifest=ET.parse(sys.argv[2]).getroot(); apk=pathlib.Path(sys.argv[3])
meta={'schoolId':int(cfg['packageId'].rsplit('.s',1)[1]),'slug':cfg['slug'],'packageId':cfg['packageId'],'version':manifest.get('{http://schemas.android.com/apk/res/android}versionName'),'sha256':hashlib.sha256(apk.read_bytes()).hexdigest()}
apk.with_suffix('.json').write_text(json.dumps(meta,indent=2)+'\n')
PYMETA
echo "Signed school APK: android/releases/branded/$slug.apk (publish the matching JSON descriptor too)"
