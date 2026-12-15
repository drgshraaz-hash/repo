package com.nova.assistant;

import android.Manifest;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Naam bolne par contact me dhoondh kar call lagane ke liye plugin.
 * JS se DreamPhone.call({ name: "Rahul" }) call hota hai.
 */
@CapacitorPlugin(
    name = "DreamPhone",
    permissions = {
        @Permission(alias = "contacts", strings = { Manifest.permission.READ_CONTACTS }),
        @Permission(alias = "phone", strings = { Manifest.permission.CALL_PHONE })
    }
)
public class DreamPhonePlugin extends Plugin {

    @PluginMethod
    public void call(PluginCall call) {
        String name = call.getString("name", "");
        if (name == null || name.trim().isEmpty()) {
            call.reject("Naam nahi mila");
            return;
        }
        if (getPermissionState("contacts") != PermissionState.GRANTED || getPermissionState("phone") != PermissionState.GRANTED) {
            requestPermissionForAliases(new String[] { "contacts", "phone" }, call, "permCallback");
            return;
        }
        placeCall(call, name.trim());
    }

    @PermissionCallback
    private void permCallback(PluginCall call) {
        // Contacts zaroori hai (naam se number dhoondhne ke liye).
        // Call permission na mile to bhi dialer khul jayega (ACTION_DIAL).
        if (getPermissionState("contacts") != PermissionState.GRANTED) {
            call.reject("Contacts permission nahi mili");
            return;
        }
        placeCall(call, String.valueOf(call.getString("name", "")).trim());
    }

    private void placeCall(PluginCall call, String name) {
        String number = findNumber(name);
        JSObject r = new JSObject();
        if (number == null) {
            r.put("found", false);
            call.resolve(r);
            return;
        }
        Intent intent;
        if (getPermissionState("phone") == PermissionState.GRANTED) {
            intent = new Intent(Intent.ACTION_CALL, Uri.parse("tel:" + Uri.encode(number)));
        } else {
            intent = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(number)));
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
            return;
        }
        r.put("found", true);
        r.put("number", number);
        call.resolve(r);
    }

    // Contacts me naam (ya naam ka hissa) dhoondh kar pehla number nikaalo
    private String findNumber(String name) {
        String number = null;
        String escaped = name.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
        String selection = ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " LIKE ?";
        String[] args = new String[] { "%" + escaped + "%" };
        Cursor cur = null;
        try {
            cur = getContext().getContentResolver().query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                new String[] {
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER
                },
                selection, args, null
            );
            if (cur != null) {
                String want = name.toLowerCase();
                String partial = null;
                while (cur.moveToNext()) {
                    String dn = cur.getString(0) == null ? "" : cur.getString(0);
                    String num = cur.getString(1);
                    if (num == null || num.trim().isEmpty()) continue;
                    String lowerDn = dn.toLowerCase();
                    if (partial == null) partial = num;
                    if (lowerDn.equals(want) || lowerDn.startsWith(want)) { number = num; break; }
                }
                if (number == null) number = partial;
            }
        } catch (Exception e) {
            number = null;
        } finally {
            if (cur != null) {
                try { cur.close(); } catch (Exception ignored) {}
            }
        }
        return number;
    }
}
