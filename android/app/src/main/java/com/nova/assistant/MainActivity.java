package com.nova.assistant;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // App ke apne plugins (sleep/background + flashlight + call + phone control)
        registerPlugin(DreamBackgroundPlugin.class);
        registerPlugin(DreamTorchPlugin.class);
        registerPlugin(DreamPhonePlugin.class);
        registerPlugin(DreamControlPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
