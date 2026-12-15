package com.nova.assistant;

import android.content.Intent;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Sleep/background listening ko on/off karne ke liye plugin.
 * JS se DreamBackground.start() / stop() call hota hai.
 */
@CapacitorPlugin(name = "DreamBackground")
public class DreamBackgroundPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        try {
            Intent i = new Intent(getContext(), DreamListenService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                getContext().startForegroundService(i);
            } else {
                getContext().startService(i);
            }
            JSObject r = new JSObject();
            r.put("active", true);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            getContext().stopService(new Intent(getContext(), DreamListenService.class));
        } catch (Exception ignored) {
        }
        JSObject r = new JSObject();
        r.put("active", false);
        call.resolve(r);
    }
}
