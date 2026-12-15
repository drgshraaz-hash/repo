package com.nova.assistant;

import android.content.Context;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Phone ki flashlight (torch) on/off karne ke liye plugin.
 * JS se DreamTorch.set({ enable: true }) call hota hai.
 */
@CapacitorPlugin(name = "DreamTorch")
public class DreamTorchPlugin extends Plugin {

    private boolean torchOn = false;

    @PluginMethod
    public void set(PluginCall call) {
        boolean enable = Boolean.TRUE.equals(call.getBoolean("enable", false));
        try {
            Context ctx = getContext();
            CameraManager cm = (CameraManager) ctx.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) {
                call.reject("Flashlight available nahi hai");
                return;
            }
            String id = backFlashId(cm);
            if (id == null) {
                call.reject("Is phone me flashlight nahi mila");
                return;
            }
            cm.setTorchMode(id, enable);
            torchOn = enable;
            JSObject r = new JSObject();
            r.put("on", torchOn);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void get(PluginCall call) {
        JSObject r = new JSObject();
        r.put("on", torchOn);
        call.resolve(r);
    }

    // Peeche wale camera ko dhoondo jisme flash ho (warna pehla koi bhi)
    private String backFlashId(CameraManager cm) throws Exception {
        String[] ids = cm.getCameraIdList();
        String first = null;
        for (String cid : ids) {
            CameraCharacteristics cc = cm.getCameraCharacteristics(cid);
            Boolean hasFlash = cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
            Integer facing = cc.get(CameraCharacteristics.LENS_FACING);
            if (Boolean.TRUE.equals(hasFlash)) {
                if (first == null) first = cid;
                if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) return cid;
            }
        }
        return first;
    }
}
