package com.nova.assistant;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // App ke apne plugins (sleep/background + flashlight + call + phone control + speech)
        registerPlugin(DreamBackgroundPlugin.class);
        registerPlugin(DreamTorchPlugin.class);
        registerPlugin(DreamPhonePlugin.class);
        registerPlugin(DreamControlPlugin.class);
        registerPlugin(DreamSpeechPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
