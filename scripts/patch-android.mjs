// تجهيز منصة أندرويد بعد `npx cap add android`:
// - صلاحيات الكاميرا والإنترنت والشبكة المحلية
// - صلاحيات مسح الواي فاي (Wi-Fi Scan) للمعرّف الأصلي WifiScan
// - إضافة إضافة Capacitor أصلية WifiScanPlugin.java (تعيد شبكات الواي فاي المحيطة)
// - تسجيل الإضافة في MainActivity
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mainDir = path.join(root, 'android', 'app', 'src', 'main');
const manifestPath = path.join(mainDir, 'AndroidManifest.xml');

if (!fs.existsSync(manifestPath)) {
  console.log('AndroidManifest.xml غير موجود، تخطي التعديل.');
  process.exit(0);
}

// ---------- AndroidManifest ----------
let xml = fs.readFileSync(manifestPath, 'utf8');
const needed = [
  'android.permission.INTERNET',
  'android.permission.CAMERA',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_WIFI_STATE',
  'android.permission.CHANGE_WIFI_STATE',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.NEARBY_WIFI_DEVICES',
];
const perms = [];
const feature = '    <uses-feature android:name="android.hardware.camera" android:required="false" />';
for (const p of needed) {
  if (!xml.includes(p)) perms.push(`    <uses-permission android:name="${p}" />`);
}
if (!xml.includes('android.hardware.camera')) perms.push(feature);
if (perms.length) {
  const i = xml.indexOf('<application');
  if (i !== -1) {
    xml = xml.slice(0, i) + perms.join('\n') + '\n    ' + xml.slice(i);
  } else {
    xml = xml.replace('</manifest>', perms.join('\n') + '\n</manifest>');
  }
}
if (!xml.includes('usesCleartextTraffic')) {
  xml = xml.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
}
fs.writeFileSync(manifestPath, xml);
console.log('AndroidManifest patched.');

// ---------- إضافة WifiScan الأصلية ----------
const pkgDir = path.join(mainDir, 'java', 'com', 'rased', 'app');
fs.mkdirSync(pkgDir, { recursive: true });

const pluginJava = `package com.rased.app;

import android.Manifest;
import android.content.Context;
import android.net.wifi.ScanResult;
import android.net.wifi.WifiManager;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.List;

/**
 * مسح شبكات الواي فاي المحيطة (SSID، القناة، شدة الإشارة، الأمان، عرض القناة).
 * يُستدعى من الويب عبر window.Capacitor.Plugins.WifiScan.scan()
 */
@CapacitorPlugin(
    name = "WifiScan",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION })
    }
)
public class WifiScanPlugin extends Plugin {

    @PluginMethod
    public void scan(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "locationPerms");
            return;
        }
        doScan(call);
    }

    @PermissionCallback
    private void locationPerms(PluginCall call) {
        if (getPermissionState("location") == PermissionState.GRANTED) {
            doScan(call);
        } else {
            call.reject("صلاحية الموقع مطلوبة لأن أندرويد يطلبها لمسح شبكات الواي فاي. فعّلها من إعدادات التطبيق ثم أعد المحاولة.");
        }
    }

    private void doScan(PluginCall call) {
        try {
            WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi == null) {
                call.reject("خدمة الواي فاي غير متاحة على هذا الجهاز.");
                return;
            }
            if (!wifi.isWifiEnabled()) {
                call.reject("الواي فاي متوقف. شغّله ثم أعد المسح.");
                return;
            }
            try {
                wifi.startScan();
            } catch (Exception ignored) {
                // النظام يحدّ عدد مرات المسح؛ نستخدم آخر نتائج متاحة
            }
            List<ScanResult> results = wifi.getScanResults();
            JSArray arr = new JSArray();
            if (results != null) {
                for (ScanResult r : results) {
                    if (r == null) continue;
                    JSObject o = new JSObject();
                    o.put("ssid", r.SSID == null ? "" : r.SSID);
                    o.put("bssid", r.BSSID == null ? "" : r.BSSID);
                    o.put("rssi", r.level);
                    o.put("frequency", r.frequency);
                    o.put("capabilities", r.capabilities == null ? "" : r.capabilities);
                    int cw = 0;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        cw = r.channelWidth;
                    }
                    o.put("channelWidth", cw);
                    arr.put(o);
                }
            }
            JSObject ret = new JSObject();
            ret.put("networks", arr);
            ret.put("count", arr.length());
            call.resolve(ret);
        } catch (SecurityException e) {
            call.reject("لا توجد صلاحية للمسح: " + e.getMessage());
        } catch (Exception e) {
            call.reject("فشل مسح الواي فاي: " + (e.getMessage() == null ? e.toString() : e.getMessage()));
        }
    }
}
`;
fs.writeFileSync(path.join(pkgDir, 'WifiScanPlugin.java'), pluginJava);
console.log('WifiScanPlugin.java written.');

const mainActivityPath = path.join(pkgDir, 'MainActivity.java');
const mainActivity = `package com.rased.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(WifiScanPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
`;
fs.writeFileSync(mainActivityPath, mainActivity);
console.log('MainActivity patched to register WifiScanPlugin.');
