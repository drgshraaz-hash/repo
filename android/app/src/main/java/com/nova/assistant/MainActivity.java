package com.nova.assistant;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // App ke apne plugins (sleep/background + flashlight + call)
        registerPlugin(DreamBackgroundPlugin.class);
        registerPlugin(DreamTorchPlugin.class);
        registerPlugin(DreamPhonePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
