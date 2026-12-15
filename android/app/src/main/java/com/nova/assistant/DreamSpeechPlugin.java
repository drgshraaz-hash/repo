package com.nova.assistant;

import android.Manifest;
import android.content.Intent;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;

/**
 * DREAM ka apna speech-recognition plugin.
 *
 * Kuch log (jaise "@capacitor-community/speech-recognition") Android ke default
 * silence timeout use karte hain, isliye user ki baat ~5 second me cut ho jaati
 * hai. Ye plugin RecognitionIntent me lambe silence timers daalta hai, taaki
 * user jab tak bole tab tak DREAM sunta rahe — baat beech me na kate.
 *
 * Events (JS side):
 *   - partialResults  : { matches: [text] }   (bolte waqt live text)
 *   - finalResults    : { matches: [text] }   (engine ko lagta hai baat khatam)
 *   - listeningState  : { status: "started" | "stopped" }
 *   - speechError     : { code, message }
 */
@CapacitorPlugin(
    name = "DreamSpeech",
    permissions = {
        @Permission(alias = "speechRecognition", strings = { Manifest.permission.RECORD_AUDIO })
    }
)
public class DreamSpeechPlugin extends Plugin {

    private SpeechRecognizer recognizer;
    private boolean listening = false;

    private final RecognitionListener listener = new RecognitionListener() {
        @Override
        public void onReadyForSpeech(Bundle params) {}

        @Override
        public void onBeginningOfSpeech() {
            emitState("started");
        }

        @Override
        public void onRmsChanged(float rmsdB) {}

        @Override
        public void onBufferReceived(byte[] buffer) {}

        @Override
        public void onEndOfSpeech() {
            emitState("stopped");
        }

        @Override
        public void onEvent(int eventType, Bundle params) {}

        @Override
        public void onPartialResults(Bundle partialResults) {
            ArrayList<String> matches = partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            if (matches != null && !matches.isEmpty()) {
                JSObject ret = new JSObject();
                ret.put("matches", new JSArray(matches));
                notifyListeners("partialResults", ret);
            }
        }

        @Override
        public void onResults(Bundle results) {
            listening = false;
            ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            JSObject ret = new JSObject();
            ret.put("matches", new JSArray(matches == null ? new ArrayList<String>() : matches));
            notifyListeners("finalResults", ret);
        }

        @Override
        public void onError(int error) {
            listening = false;
            JSObject ret = new JSObject();
            ret.put("code", error);
            ret.put("message", errorText(error));
            notifyListeners("speechError", ret);
        }
    };

    @PluginMethod
    public void available(PluginCall call) {
        JSObject r = new JSObject();
        r.put("available", SpeechRecognizer.isRecognitionAvailable(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("speechRecognition") != PermissionState.GRANTED) {
            requestPermissionForAlias("speechRecognition", call, "permCallback");
            return;
        }
        beginListening(call);
    }

    @PermissionCallback
    private void permCallback(PluginCall call) {
        if (getPermissionState("speechRecognition") != PermissionState.GRANTED) {
            call.reject("Mic permission nahi mili");
            return;
        }
        beginListening(call);
    }

    private void beginListening(PluginCall call) {
        try {
            if (recognizer == null) {
                recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
                recognizer.setRecognitionListener(listener);
            }
            String language = call.getString("language", "en-IN");
            int silence = call.getInt("silence", 2500);

            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
            intent.putExtra("android.speech.extra.DICTATION_MODE", true);
            // Lambe silence timers -> baat beech me nahi katti
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, (long) silence);
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, (long) silence);

            if (listening) {
                try { recognizer.cancel(); } catch (Exception ignored) {}
            }
            recognizer.startListening(intent);
            listening = true;

            JSObject r = new JSObject();
            r.put("status", "started");
            call.resolve(r);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            if (recognizer != null && listening) {
                recognizer.stopListening();
                listening = false;
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    private void emitState(String status) {
        JSObject ret = new JSObject();
        ret.put("status", status);
        notifyListeners("listeningState", ret);
    }

    @Override
    protected void handleOnDestroy() {
        if (recognizer != null) {
            try { recognizer.destroy(); } catch (Exception ignored) {}
            recognizer = null;
        }
        listening = false;
        super.handleOnDestroy();
    }

    private String errorText(int errorCode) {
        switch (errorCode) {
            case SpeechRecognizer.ERROR_AUDIO:                 return "Audio recording error";
            case SpeechRecognizer.ERROR_CLIENT:                return "Client side error";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: return "Insufficient permissions";
            case SpeechRecognizer.ERROR_NETWORK:               return "Network error";
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:       return "Network timeout";
            case SpeechRecognizer.ERROR_NO_MATCH:              return "no-match";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:       return "RecognitionService busy";
            case SpeechRecognizer.ERROR_SERVER:                return "error from server";
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:        return "no-speech";
            default:                                           return "Didn't understand, please try again.";
        }
    }
}
