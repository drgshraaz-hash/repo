package com.nova.assistant;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // App ka apna plugin (sleep/background listening)
        registerPlugin(DreamBackgroundPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
