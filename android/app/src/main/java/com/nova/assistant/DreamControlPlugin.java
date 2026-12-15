package com.nova.assistant;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Phone control plugin — DREAM ko phone chalane ki power deta hai.
 *
 *   - openInChrome : website seedha Chrome me kholo
 *   - openSettings : Android settings ka sahi panel kholo (flight mode, wifi, bluetooth...)
 *   - openApp      : kisi installed app ko package naam se kholo
 *
 * Note: Android security ki wajah se koi normal app flight-mode / wifi ko
 * khud ON-OFF nahi kar sakta; hum user ko sahi settings screen par le jaate hain.
 */
@CapacitorPlugin(name = "DreamControl")
public class DreamControlPlugin extends Plugin {

    @PluginMethod
    public void openInChrome(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.trim().isEmpty()) {
            call.reject("URL nahi mila");
            return;
        }
        url = url.trim();
        if (!url.matches("^[a-zA-Z][a-zA-Z0-9+.\\-]*://.*")) url = "https://" + url;
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            // Pehle Chrome me kholne ki koshish, na mile to default browser
            i.setPackage("com.android.chrome");
            try {
                getContext().startActivity(i);
            } catch (Exception e) {
                i.setPackage(null);
                getContext().startActivity(i);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String panel = call.getString("panel", "main");
        String action;
        if (panel == null) panel = "main";
        switch (panel) {
            case "airplane":  action = Settings.ACTION_AIRPLANE_MODE_SETTINGS; break;
            case "wifi":      action = Settings.ACTION_WIFI_SETTINGS; break;
            case "bluetooth": action = Settings.ACTION_BLUETOOTH_SETTINGS; break;
            case "sound":     action = Settings.ACTION_SOUND_SETTINGS; break;
            case "display":   action = Settings.ACTION_DISPLAY_SETTINGS; break;
            case "location":  action = Settings.ACTION_LOCATION_SOURCE_SETTINGS; break;
            case "apps":      action = Settings.ACTION_APPLICATION_SETTINGS; break;
            case "battery":   action = Settings.ACTION_BATTERY_SAVER_SETTINGS; break;
            case "network":   action = Settings.ACTION_WIRELESS_SETTINGS; break;
            default:          action = Settings.ACTION_SETTINGS; break;
        }
        try {
            Intent i = new Intent(action);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void openApp(PluginCall call) {
        String pkg = call.getString("pkg", "");
        if (pkg == null || pkg.trim().isEmpty()) {
            call.reject("package nahi mila");
            return;
        }
        Context ctx = getContext();
        try {
            Intent i = ctx.getPackageManager().getLaunchIntentForPackage(pkg);
            if (i == null) {
                JSObject r = new JSObject();
                r.put("found", false);
                call.resolve(r);
                return;
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            JSObject r = new JSObject();
            r.put("found", true);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }
}
