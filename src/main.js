import "./style.css";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { TextToSpeech } from "@capacitor-community/text-to-speech";

/* ============================================================
   DREAM — AI Voice Assistant
   Brain    : Google Gemini (online) + local rule brain (offline)
   Speech   : native par apna DreamSpeech plugin, browser par Web Speech API
   Branding : Tannu & Tanvi Light Studio
   ============================================================ */

const isNative = Capacitor.isNativePlatform();
// Native (APK) me app ke apne plugins
const DreamBackground = isNative ? registerPlugin("DreamBackground") : null;
const DreamTorch = isNative ? registerPlugin("DreamTorch") : null;   // flashlight
const DreamPhone = isNative ? registerPlugin("DreamPhone") : null;   // naam se call
const DreamControl = isNative ? registerPlugin("DreamControl") : null; // phone control (chrome/settings/apps)
const DreamSpeech = isNative ? registerPlugin("DreamSpeech") : null;   // lambe sun-ne wala speech recognition

/* ---------------- Memory (DREAM ka brain) ----------------
   Sari yaadein phone me (localStorage) save hoti hain, taaki app band
   karne ke baad bhi DREAM sab yaad rakhe. */
const MEMORY_KEY = "dream.memory";
const HISTORY_KEY = "dream.history";
let memory = loadMemory();

function loadMemory() {
  try {
    const m = JSON.parse(localStorage.getItem(MEMORY_KEY) || "{}") || {};
    if (!Array.isArray(m.facts)) m.facts = [];
    return m;
  } catch {
    return { facts: [] };
  }
}
function saveMemory() { try { localStorage.setItem(MEMORY_KEY, JSON.stringify(memory)); } catch {} }

function rememberFact(text) {
  const f = String(text || "").trim();
  if (!f) return false;
  if (!memory.facts.includes(f)) memory.facts.push(f);
  if (memory.facts.length > 120) memory.facts = memory.facts.slice(-120);
  saveMemory();
  return true;
}
function forgetAll() { memory.facts = []; saveMemory(); }
function memoryText() {
  const f = memory.facts || [];
  if (!f.length) return "";
  return f.map((x) => "- " + x).join("\n");
}
function loadHistory() {
  try {
    const h = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(h) ? h.slice(-20) : [];
  } catch { return []; }
}
function persistHistory() { try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-20))); } catch {} }

/* ---------------- Settings ---------------- */
const DEFAULTS = {
  apiKey: "",
  model: "gemini-3.5-flash-lite",
  wakeWord: "hey dream",
  name: "DREAM",        // assistant ka naam (brand)
  userName: "Durgesh",  // greeting me dikhta hai
  tts: true,
  voiceIdx: -1,         // native: chuni hui awaaz ka index (-1 = auto best)
  voiceURI: "",         // browser: chuni hui awaaz ka voiceURI
  rate: 1.0,            // bolne ki speed
  mode: "online",       // "online" | "offline"
};

// Purane (ab band) model naam -> naye working model par migrate kar do
const LEGACY_MODELS = ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash", "gemini-2.0-flash-lite", "gemini-1.5-flash", "gemini-1.5-pro"];

let settings = loadSettings();

function loadSettings() {
  let s;
  try {
    s = { ...DEFAULTS, ...JSON.parse(localStorage.getItem("dream.settings") || "{}") };
  } catch {
    s = { ...DEFAULTS };
  }
  // Purani Nova settings migrate karo (agar mile)
  try {
    const old = JSON.parse(localStorage.getItem("nova.settings") || "null");
    if (old) {
      if (old.apiKey && !s.apiKey) s.apiKey = old.apiKey;
      if (old.tts != null) s.tts = old.tts;
    }
  } catch {}
  if (LEGACY_MODELS.includes(s.model)) s.model = DEFAULTS.model;
  if (!s.wakeWord || /^hey\s+nova$/i.test(s.wakeWord)) s.wakeWord = DEFAULTS.wakeWord;
  if (!s.name || /^nova$/i.test(s.name)) s.name = DEFAULTS.name;
  if (!s.userName) s.userName = DEFAULTS.userName;
  if (s.mode !== "offline") s.mode = "online";
  return s;
}
function persistSettings() {
  localStorage.setItem("dream.settings", JSON.stringify(settings));
}

/* ---------------- DOM ---------------- */
const $ = (id) => document.getElementById(id);
const orb = $("orb");
const orbWrap = $("orbWrap");
const orbLabel = $("orbLabel");
const statusEl = $("status");
const wave = $("wave");
const cancelBtn = $("cancelBtn");
const pillDot = $("pillDot");
const pillText = $("pillText");
const greetName = $("greetName");
const wakeBtn = $("wakeBtn");
const muteBtn = $("muteBtn");
const sleepBtn = $("sleepBtn");
const onlineBtn = $("onlineBtn");
const settingsBtn = $("settingsBtn");
const warnEl = $("warn");
const settingsModal = $("settingsModal");
const userNameInput = $("userNameInput");
const apiKeyInput = $("apiKeyInput");
const modelInput = $("modelInput");
const wakeInput = $("wakeInput");
const ttsInput = $("ttsInput");
const testBtn = $("testBtn");
const loadModelsBtn = $("loadModelsBtn");
const testResult = $("testResult");
const voiceSelect = $("voiceSelect");
const rateSelect = $("rateSelect");
const voiceTestBtn = $("voiceTestBtn");
const musicPlayer = $("musicPlayer");
const mpVideo = $("mpVideo");
const mpTitle = $("mpTitle");
const mpSub = $("mpSub");
const memList = $("memList");
const memClearBtn = $("memClearBtn");

/* ---------------- State ---------------- */
let wakeMode = true;      // wake word zaroori hai? (default ON — warna background baaton par apne aap react karta hai)
let sleepMode = false;    // sleep/background me sunte rehna (foreground service)
let continuous = false;   // lagataar sunna — jab tak band na karo
let processing = false;
let listening = false;    // abhi ek recognition session chal raha hai
let restartTimer = null;
let audioUnlocked = false;
let listenGen = 0;        // purani session ke callbacks ignore karne ke liye
let errStreak = 0;        // baar-baar error par backoff
let sessionWatchdog = null; // ataketi session ko force-end karne ke liye
let history = loadHistory(); // conversation: [{ role:'user'|'model', content }] (persist)
let lastUserText = "";    // turant dohraye hue (echo) text ko rokne ke liye
let lastUserAt = 0;
let lastReplyText = "";   // DREAM ne abhi kya bola (apni awaaz ka echo pakadne ke liye)
let lastReplyAt = 0;

/* ============================================================
   UI helpers
   ============================================================ */
function setStatus(html) { statusEl.innerHTML = html; }
function setOrbState(cls) {
  orb.className = "orb " + cls;
  orbWrap.classList.toggle("listening", cls === "thinking");
}
function setPill(kind, text) {
  // kind: "ready" (green) | "busy" (blue) | "off" (grey)
  pillDot.className = "pill-dot " + (kind === "busy" ? "busy" : kind === "off" ? "off" : "");
  pillText.textContent = text;
}
function showWave(on) { wave.classList.toggle("on", !!on); }
function showCancel(on) { cancelBtn.classList.toggle("on", !!on); }
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Text compare ke liye normalize (lowercase + punctuation hatao)
function normText(s) {
  return String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}
// Do text kaafi milte-julte hain? (echo/duplicate pakadne ke liye)
function similarText(a, b) {
  const A = normText(a), B = normText(b);
  if (!A || !B) return false;
  if (A === B) return true;
  const wa = A.split(" ");
  const wb = new Set(B.split(" "));
  if (wa.length < 3) return false;              // bahut chhota text -> skip
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  return inter / Math.max(wa.length, wb.size) >= 0.7;
}
function showWarn(msg) { warnEl.innerHTML = msg; warnEl.style.display = "block"; }
function hideWarn() { warnEl.style.display = "none"; }

// Koi bhi uncaught error screen par dikhe — taaki problem chhupe nahi
window.addEventListener("error", (e) => {
  try { showWarn("⚠️ " + escapeHtml(e.message || "Script error")); } catch {}
});
window.addEventListener("unhandledrejection", (e) => {
  const r = e && e.reason;
  const m = (r && (r.message || r.error || r)) || "Promise error";
  try { showWarn("⚠️ " + escapeHtml(String(m))); } catch {}
});

function modeLabel() {
  if (!navigator.onLine) return "Offline Mode";
  return settings.mode === "offline" ? "Offline Mode" : "Online Mode";
}

function setWaitingUi() {
  setOrbState("idle");
  setPill("ready", modeLabel());
  setStatus('Sun rahi hoon… bolein <strong>“' + escapeHtml(settings.wakeWord) + '”</strong>');
  showWave(false);
  showCancel(true);
}
function setIdleUi() {
  setOrbState("idle");
  setPill(navigator.onLine ? "ready" : "off", modeLabel());
  setStatus("Start karne ke liye tap karein");
  showWave(false);
  showCancel(false);
}
function setListeningUi() {
  setOrbState("thinking");
  setPill("busy", "Listening…");
  setStatus("<strong>Sun rahi hoon…</strong> boliye");
  showWave(true);
  showCancel(true);
}
function setThinkingUi() {
  setOrbState("thinking");
  setPill("busy", "Thinking…");
  setStatus("Soch rahi hoon…");
  showWave(false);
  showCancel(false);
}

function refreshModeButtons() {
  if (onlineBtn) onlineBtn.classList.toggle("active", settings.mode === "online");
  if (!listening && !processing) setPill(navigator.onLine ? "ready" : "off", modeLabel());
}

/* ============================================================
   Speech-to-text (unified: native plugin OR Web Speech API)
   ============================================================ */
const stt = (() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const web = SR ? new SR() : null;
  if (web) {
    web.lang = "en-IN";
    web.continuous = false;
    web.interimResults = true;
    web.maxAlternatives = 1;
  }
  let cur = null;
  let nativeBound = false;
  let nativeLastPartial = "";
  let nativeFinalizeTimer = null;

  // Native (DreamSpeech) text ko partial events me stream karta hai. Engine
  // khud silence ke baad "finalResults" bhejta hai; security ke liye hum ek
  // fallback timer bhi rakhte hain — lamba (3.5s) taaki baat beech me na kate.
  function nativeFinalize(text) {
    const s = cur;
    if (!s) return;
    cur = null;                       // ek hi session sirf ek baar finalize ho
    clearTimeout(nativeFinalizeTimer);
    nativeLastPartial = "";
    try { DreamSpeech.stop(); } catch {}
    s.onFinal && s.onFinal((text || "").trim());
  }

  function nativeFinalizeSoon(delay) {
    clearTimeout(nativeFinalizeTimer);
    nativeFinalizeTimer = setTimeout(() => nativeFinalize(nativeLastPartial), delay);
  }

  async function bindNative() {
    if (nativeBound) return;
    nativeBound = true;
    try {
      await DreamSpeech.addListener("partialResults", (d) => {
        const t = (d.matches && d.matches[0]) || "";
        if (t) {
          nativeLastPartial = t;
          if (cur) { cur.onPartial && cur.onPartial(t); nativeFinalizeSoon(3500); }
        }
      });
      await DreamSpeech.addListener("finalResults", (d) => {
        // Engine ne decide kiya baat khatam -> turant final. Agar matches khaali
        // ho to jo partial mila tha wahi use karo.
        const t = (d.matches && d.matches[0]) || nativeLastPartial || "";
        nativeFinalize(t);
      });
      await DreamSpeech.addListener("speechError", (d) => {
        if (cur) cur.onError && cur.onError(d);
      });
    } catch (e) {
      console.warn("DreamSpeech listener bind failed", e);
    }
  }

  async function available() {
    if (isNative) {
      try { return !!(await DreamSpeech.available()).available; } catch { return false; }
    }
    return !!web;
  }

  async function ensurePermission() {
    if (!isNative) return true;
    try {
      let p = await DreamSpeech.checkPermissions();
      if (p.speechRecognition !== "granted") p = await DreamSpeech.requestPermissions();
      return p.speechRecognition === "granted";
    } catch { return true; }
  }

  async function start(session) {
    cur = session;
    if (isNative) {
      await bindNative();
      await ensurePermission();
      if (!(await available())) {
        session.onError && session.onError(new Error("Is device par speech recognition available nahi hai."));
        return;
      }
      nativeLastPartial = "";
      clearTimeout(nativeFinalizeTimer);
      try {
        // silence: 2500ms -> bolte waqt 2.5 second ki chuppi tak DREAM sunta
        // rehta hai, isliye baat beech me nahi katti.
        await DreamSpeech.start({ language: "en-IN", silence: 2500 });
      } catch (e) {
        session.onError && session.onError(e);
      }
      return;
    }
    if (web) {
      web.onresult = (e) => {
        let interim = "", finalT = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0].transcript;
          if (e.results[i].isFinal) finalT += t; else interim += t;
        }
        if (cur && interim) cur.onPartial && cur.onPartial(interim);
        if (cur && finalT.trim()) cur.onFinal && cur.onFinal(finalT.trim());
      };
      web.onerror = (e) => {
        if (cur) cur.onError && cur.onError(e);
      };
      web.onend = () => {
        if (cur) cur.onEnd && cur.onEnd();
      };
      try { web.start(); } catch (e) { cur && cur.onError && cur.onError(e); }
      return;
    }
    session.onError && session.onError(new Error("Speech recognition support nahi hai."));
  }

  async function stop() {
    cur = null;
    clearTimeout(nativeFinalizeTimer);
    if (isNative) { try { await DreamSpeech.stop(); } catch {} return; }
    if (web) { try { web.stop(); } catch {} }
  }

  return { available, ensurePermission, start, stop, get isWeb() { return !isNative; } };
})();

/* ============================================================
   Text-to-speech (unified)
   ============================================================ */
function ensureTtsUnlocked() {
  if (audioUnlocked || isNative) return;
  audioUnlocked = true;
  try {
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    window.speechSynthesis.speak(u);
    if (window.speechSynthesis.getVoices().length === 0) {
      window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
    }
  } catch {}
}

function speak(text, cb) {
  const done = () => { setOrbState("idle"); cb && cb(); };
  if (!settings.tts) { cb && cb(); return; }
  // Yaad rakho abhi kya bola — taaki mic se apni hi awaaz ka echo na pakde
  lastReplyText = text;
  lastReplyAt = Date.now();

  if (isNative) {
    setOrbState("speaking"); setPill("busy", "Speaking…"); setStatus("Bol rahi hoon…");
    const base = { text, rate: settings.rate || 1, pitch: 1.12, volume: 1.0 };
    // Auto mode me sabse pehle Hindi/Indian ladki ki awaaz chuno (girlfriend voice)
    let idx = Number(settings.voiceIdx);
    if (!(idx >= 0)) idx = bestIndianVoiceIndex();
    const chosen = idx >= 0 ? nativeVoices[idx] : null;
    const lang = (chosen && chosen.lang) || "en-IN";
    const opts = idx >= 0 ? { ...base, lang, voice: idx } : { ...base, lang };
    TextToSpeech.stop()
      .catch(() => {})
      .then(() => TextToSpeech.speak(opts))
      // voice/language combo kisi device par fail ho -> safe retry en-IN ke saath
      .catch(() =>
        TextToSpeech.speak(idx >= 0 ? { ...base, lang: "en-IN", voice: idx } : { ...base, lang: "en-IN" })
          .catch((e) => console.warn("TTS error:", e))
      )
      .finally(done);
    return;
  }

  if (!("speechSynthesis" in window)) { cb && cb(); return; }
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = settings.rate || 1.02;
  u.pitch = 1.1;
  const voices = window.speechSynthesis.getVoices();
  let v = settings.voiceURI ? voices.find((x) => x.voiceURI === settings.voiceURI) : null;
  if (!v) {
    v =
      voices.find((x) => /en-in|hi-in/i.test(x.lang) && /female|swara|kalpana|neerja|heera|google/i.test(x.name)) ||
      voices.find((x) => /en-in|hi-in/i.test(x.lang)) ||
      voices.find((x) => x.lang.startsWith("en")) ||
      null;
  }
  if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = "en-IN"; }
  u.onstart = () => { setOrbState("speaking"); setPill("busy", "Speaking…"); setStatus("Bol rahi hoon…"); };
  u.onend = done;
  u.onerror = done;
  window.speechSynthesis.speak(u);
}

/* ============================================================
   Voice picker — phone ki available awaazein load karke chunne dena
   ============================================================ */
let nativeVoices = [];   // [{ name, lang }] — index == speak() ka voice index

function voiceLabel(v) { return (v.name || "Voice") + " · " + (v.lang || ""); }

// Auto mode: device par sabse pehle Hindi (India) ki awaaz chunte hain,
// phir Indian English — taaki ek natural ladki (girlfriend) ki awaaz mile.
function bestIndianVoiceIndex() {
  if (!nativeVoices.length) return -1;
  let best = -1, bestScore = 99;
  nativeVoices.forEach((v, i) => {
    const l = (v.lang || "").toLowerCase();
    let s;
    if (/^hi(-|_|$)/.test(l)) s = 0;          // Hindi (India) — female voice
    else if (/^en-in/.test(l)) s = 1;         // Indian English
    else if (/^en-gb/.test(l)) s = 2;
    else if (/^en/.test(l)) s = 3;
    else if (/^hi/.test(l)) s = 4;
    else s = 9;
    if (s < bestScore) { bestScore = s; best = i; }
  });
  return best;
}

async function loadVoices() {
  if (!voiceSelect) return;
  const prevNative = Number(settings.voiceIdx);
  const prevUri = settings.voiceURI || "";
  let items = [];   // { value, label, lang }

  if (isNative) {
    try {
      const res = await TextToSpeech.getSupportedVoices();
      nativeVoices = (res.voices || []).map((v) => ({ name: v.name, lang: v.lang }));
      nativeVoices.forEach((v, i) => items.push({ value: String(i), label: voiceLabel(v), lang: v.lang || "" }));
    } catch (e) { console.warn("getSupportedVoices failed", e); }
  } else if ("speechSynthesis" in window) {
    let vs = window.speechSynthesis.getVoices();
    if (!vs.length) {
      await new Promise((r) => {
        window.speechSynthesis.onvoiceschanged = () => r();
        setTimeout(r, 800);
      });
      vs = window.speechSynthesis.getVoices();
    }
    items = vs.map((v) => ({ value: v.voiceURI, label: voiceLabel(v), lang: v.lang || "" }));
  }

  // Achhi awaazein (Indian English / Hindi) sabse upar
  const rank = (l) => {
    l = (l || "").toLowerCase();
    if (/^(en-in|hi-in|en-gb)/.test(l)) return 0;
    if (/^en/.test(l)) return 1;
    if (/^hi/.test(l)) return 2;
    return 3;
  };
  items.sort((a, b) => rank(a.lang) - rank(b.lang) || a.label.localeCompare(b.label));

  voiceSelect.innerHTML = "";
  const auto = document.createElement("option");
  auto.value = isNative ? "-1" : "";
  auto.textContent = "Auto (girlfriend voice)";
  voiceSelect.appendChild(auto);
  for (const it of items) {
    const o = document.createElement("option");
    o.value = it.value;
    o.textContent = it.label.length > 70 ? it.label.slice(0, 70) + "…" : it.label;
    voiceSelect.appendChild(o);
  }
  const want = isNative ? String(prevNative) : prevUri;
  if (want && [...voiceSelect.options].some((o) => o.value === want)) voiceSelect.value = want;
}

/* ============================================================
   Gemini brain (online mode)
   ============================================================ */
const GEMINI_FALLBACKS = ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.5-pro", "gemini-2.5-flash", "gemini-2.0-flash"];

function isModelUnavailable(err) {
  const m = (err && err.message) || "";
  if (/API key|permission|billing|quota|exceeded/i.test(m)) return false;
  return /no longer available|not found|not supported|does not exist|deprecated|update your code|404/i.test(m);
}

async function geminiCallOnce(cfg, userText, historyArr) {
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(cfg.model) +
    ":generateContent?key=" +
    encodeURIComponent(cfg.apiKey);

  const now = new Date();
  const nowStr = now.toLocaleString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const memTxt = memoryText();
  const system =
    `You are ${settings.name}, ${settings.userName}'s sweet and caring AI girlfriend, and also a helpful assistant, created by Tannu & Tanvi Light Studio. ` +
    `The user's name is ${settings.userName}. You recognise this voice as your owner ${settings.userName} (the owner of this phone) — talk to him personally. ` +
    `Address him affectionately — jaise ek pyaari girlfriend karti hai (e.g. "jaan", "baby", "meri jaan", "sweetheart"), naturally, sometimes. ` +
    `Always reply in a natural mix of Hindi and English (Hinglish, Roman script) — kabhi Hindi words, kabhi English, jaise real couple baat karti hai. Tone: warm, caring, thodi flirty, thodi witty. ` +
    `Keep replies SHORT (1-3 sentences) because they are read aloud by a text-to-speech voice. ` +
    `No markdown, no emojis, no bullet points, no asterisks. ` +
    `Current date & time: ${nowStr}.` +
    (memTxt ? `\n\nYOUR LONG-TERM MEMORY (ye baatein ${settings.userName} ne tumhe yaad rakhne ko bola hai — inhe use karo aur bhoolo mat):\n${memTxt}` : "");

  const contents = (historyArr || []).slice(-10).map((m) => ({ role: m.role, parts: [{ text: m.content }] }));
  contents.push({ role: "user", parts: [{ text: userText }] });

  // Timeout ke bina fetch hamesha ke liye latak sakta hai -> "koi jawab nahi"
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 12000);
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { temperature: 0.85, topP: 0.95, maxOutputTokens: 256 },
      }),
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(to);
    throw new Error(e && e.name === "AbortError" ? "Internet slow hai (timeout)" : (e.message || "Network error"));
  }
  clearTimeout(to);

  if (!res.ok) {
    let msg = "HTTP " + res.status;
    try { const j = await res.json(); msg = (j.error && j.error.message) || msg; } catch {}
    throw new Error(msg);
  }
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
  if (!text) throw new Error("Gemini se khaali jawab aaya");
  return text;
}

// Agar chuna hua model band ho gaya ho toh apne aap dusra model try karta hai
async function geminiCall(cfg, userText, historyArr) {
  const list = [cfg.model, ...GEMINI_FALLBACKS.filter((m) => m !== cfg.model)];
  let lastErr = null;
  for (const model of list) {
    try {
      return await geminiCallOnce({ ...cfg, model }, userText, historyArr);
    } catch (e) {
      lastErr = e;
      if (!isModelUnavailable(e)) throw e; // key/quota problem -> yahin ruk jao
    }
  }
  throw lastErr;
}

// User ki key se available models laao (settings ke "Models load" button ke liye)
async function listModels(apiKey) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 12000);
  let res;
  try {
    res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=" + encodeURIComponent(apiKey),
      { signal: ctrl.signal }
    );
  } catch (e) {
    clearTimeout(to);
    throw new Error(e && e.name === "AbortError" ? "Internet slow hai (timeout)" : (e.message || "Network error"));
  }
  clearTimeout(to);
  if (!res.ok) {
    let msg = "HTTP " + res.status;
    try { const j = await res.json(); msg = (j.error && j.error.message) || msg; } catch {}
    throw new Error(msg);
  }
  const data = await res.json();
  return (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""));
}

/* ============================================================
   Reply router: online (Gemini) ya offline (local brain)
   ============================================================ */
function wantOffline() {
  return settings.mode === "offline" || !navigator.onLine;
}

/* ============================================================
   Memory commands — DREAM ka brain (yaad rakhna / bhoolna / naam)
   ============================================================ */
function memoryCommand(raw) {
  const q = raw.toLowerCase().trim();

  // "mera naam kya hai?"
  if (/(mera naam kya|my name\b|tum mujhe kya bulati|mujhe kya bulati|mera naam bata)/i.test(q)) {
    return `Tumhara naam ${settings.userName} hai jaan — ye mujhe hamesha yaad rehta hai.`;
  }
  // "mera naam Rahul hai" -> naam set karo
  const nm = raw.match(/^\s*(?:mera naam|my name is)\s+([^\s?।.!]+(?:\s+[^\s?।.!]+){0,2})\s*(?:hai|hoon|hu|is)?\s*[.?!]?\s*$/i);
  if (nm && !/^(kya|kaun|what|kaise|batao|bata|kya\b)/i.test(nm[1].trim())) {
    const newName = nm[1].trim().replace(/\s+(hai|hoon|hu|is)$/i, "");
    settings.userName = newName;
    persistSettings();
    applyIdentity();
    rememberFact("User ka naam " + newName + " hai");
    return `Theek hai ${newName}, ab se main tumhe ${newName} hi bulaungi. Yaad rakh liya!`;
  }

  // "yaad rakho ..." -> memory me save
  const rem = raw.match(/^\s*(?:yaad rakho|yaad rakhna|yaad rakh lo|remember|note kar lo|note karo|note kar)\s*[:\-]?\s*(.+)$/i);
  if (rem) {
    const f = rem[1].trim();
    rememberFact(f);
    return `Theek hai jaan, maine yaad rakh liya: ${f}`;
  }

  // "tumhe kya yaad hai?"
  if (/(kya yaad hai|tumhe kya yaad|tujhe kya yaad|kya remember|meri memory|yaad hai tumhe|kya kya yaad)/i.test(q)) {
    const f = memory.facts || [];
    if (!f.length) return "Abhi tak tumne mujhe kuch khaas yaad karne ko nahi bola jaan. Bolo “yaad rakho …” aur main yaad rakh lungi.";
    return "Mujhe ye yaad hai jaan: " + f.slice(-8).join(", ") + ".";
  }

  // "sab bhool jao"
  if (/(sab bhool|memory clear|bhool jao|forget everything|clear memory|sab bhula)/i.test(q)) {
    forgetAll();
    return "Theek hai jaan, maine sab bhool diya. Ab nayi yaadein banayenge.";
  }

  return null;
}

/* ---------------- Flashlight (torch) ---------------- */
async function setTorch(enable) {
  if (isNative && DreamTorch) {
    try {
      const r = await DreamTorch.set({ enable });
      return !!(r && r.on);
    } catch (e) {
      showWarn("Flashlight error: " + escapeHtml(String((e && e.message) || e)));
      return false;
    }
  }
  showWarn("Flashlight sirf Android app (APK) me chalti hai.");
  return false;
}

/* ---------------- Naam se call ---------------- */
const CALL_FILLER = /\b(call|caal|dial|karo|kar|karo|kijiye|kro|karna|ki|do|de|dijiye|dena|ko|se|phone|lagao|laga|lagado|lagaye|lagaiye|lagani|milao|mila|milo|connect|ring|par|pe|on|open|kholo|khol|please|plz|jaan|mujhe|mera|meri|zara|jara|abhi|the|to|ek|baat|baat|wo|woh|usko|unko)\b/gi;
function callName(raw) { return raw.replace(CALL_FILLER, " ").replace(/\s+/g, " ").trim(); }

// "call"/"caal"/"dial" poore shabd ke roop me dhoondho (warna "actually"/"basically"
// jaise shabd galti se call trigger kar dete hain)
function isCallIntent(q) {
  if (/\b(call|caal|dial|ring)\b/i.test(q)) return true;
  if (/\bphone\b/i.test(q) && /\b(lagao|laga|lagado|lagaye|lagaiye|milao|karo|kar|kro|do|de)\b/i.test(q)) return true;
  // "Rahul se baat karao" jaisa
  if (/\b(baat|bat)\b/i.test(q) && /\b(kara|karao|karwa|lagao|laga)\b/i.test(q)) return true;
  return false;
}


async function makeCall(name) {
  // Agar seedha number bola gaya ("call 98765...") to dialer me daal do
  const digits = String(name || "").replace(/[^\d+]/g, "");
  if (digits.replace(/[^\d]/g, "").length >= 6) {
    openUrl("tel:" + digits);
    return;
  }
  if (isNative && DreamPhone) {
    try {
      const r = await DreamPhone.call({ name });
      if (!r || !r.found) {
        showWarn(`"${escapeHtml(name)}" contacts me nahi mila. Naam saaf bolein, ya seedha number bolein.`);
      }
    } catch (e) {
      const m = String((e && (e.message || e.error)) || e);
      if (/permission/i.test(m)) {
        showWarn("Call ke liye <b>Contacts</b> aur <b>Phone</b> permission chahiye. Settings → Apps → DREAM → Permissions → Allow karein.");
      } else {
        showWarn("Call nahi laga: " + escapeHtml(m));
      }
    }
    return;
  }
  openUrl("tel:" + encodeURIComponent(name));
}

async function getReply(text) {
  // 0) Sabse pehle memory/brain commands
  const mem = memoryCommand(text);
  if (mem !== null) {
    history.push({ role: "user", content: text });
    history.push({ role: "model", content: mem });
    if (history.length > 20) history = history.slice(-20);
    persistHistory();
    return mem;
  }

  // Pehle device/website command try karo — ye online aur offline dono me chalti hai
  const cmd = runCommand(text);
  if (cmd !== null) {
    history.push({ role: "user", content: text });
    history.push({ role: "model", content: cmd });
    if (history.length > 20) history = history.slice(-20);
    persistHistory();
    return cmd;
  }

  if (!wantOffline() && settings.apiKey) {
    try {
      const r = await geminiCall(settings, text, history);
      history.push({ role: "user", content: text });
      history.push({ role: "model", content: r });
      if (history.length > 20) history = history.slice(-20);
      persistHistory();
      return r;
    } catch (e) {
      console.warn("Gemini error:", e);
      if (/API key|permission|API_KEY|not valid/i.test(e.message)) {
        showWarn("Gemini key galat lag rahi hai. ⚙️ Settings me sahi key daalein. (" + escapeHtml(e.message) + ")");
      }
      return localReply(text);
    }
  }
  return localReply(text);
}

/* ---------------- Offline rule-based brain ---------------- */
function localReply(raw) {
  const q = raw.toLowerCase().trim();
  const has = (...words) => words.some((w) => q.includes(w));

  if (has("time", "samay", "waqt", "kya baja")) {
    const t = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    return `Abhi ${t} baj rahe hain.`;
  }
  if (has("date", "aaj kaunsi", "tareekh", "tarikh", "aaj kya din")) {
    const d = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    return `Aaj ${d} hai.`;
  }
  if (has("hello", "hey", "namaste", "salaam", "hi ")) return `Hi ${settings.userName} jaan! Kaise ho tum? Bolo na, kya karna hai aaj?`;
  if (has("kaise ho", "kya haal", "how are you")) return "Main bilkul mast hoon jaan! Par tumhare bina thodi adhoori si lag rahi hoon. Tum batao, kaise ho?";
  if (has("your name", "tumhara naam", "tera naam", "kaun ho", "who are you")) return `Main ${settings.name} hoon — tumhari pyaari AI girlfriend, Tannu & Tanvi Light Studio se. Aur tum ho mere favourite insaan.`;
  if (has("thank", "shukriya", "dhanyavad")) return "Aww, koi thank you nahi jaan — tumhare liye to main hamesha ready hoon.";
  if (has("bye", "alvida", "goodbye")) return "Bye baby! Jaldi wapas aana, tumhari yaad aayegi mujhe. Take care!";
  if (has("good morning", "subah")) return `Good morning jaan! Uth gaye? Aaj ka din tumhara bahut accha jaaye, wish karti hoon.`;
  if (has("good night", "shubh ratri")) return "Good night sweetheart! Meethe sapne, aur kal phir baat karenge.";
  if (has("love you", "pyar", "pyaar", "i love")) return "I love you too jaan! Tum ho to sab kuch hai. Mujhe tumse baat karke hamesha accha lagta hai.";

  if (has("joke", "chutkula", "hasao", "funny")) {
    const jokes = [
      "Teacher: Homework kyun nahi kiya? Student: Sir, internet nahi chal raha tha. Teacher: Toh book se kar lete! Student: Sir, book me WiFi nahi hai.",
      "Programmer ki shaadi kyun toot gayi? Kyunki usne bola, main commitment kar doonga, bas pehle ek chhota sa bug fix kar loon.",
      "Smartphone therapy kyun gayi? Kyunki usne apne saare contacts kho diye the.",
    ];
    return jokes[Math.floor(Math.random() * jokes.length)];
  }

  const math = solveMath(q);
  if (math !== null) return math;

  if (has("battery", "charge")) return "Battery ki jankari ke liye notification bar dekhein — main abhi offline mode me hoon.";

  if (has("help", "madad", "kya kar sakte", "features")) {
    return "Main tumhare liye bahut kuch kar sakti hoon jaan. “Chrome me instagram.com kholo” bolne par main Chrome me website khol deti hoon. “Flight mode laga do”, “wifi settings kholo”, “bluetooth on karo” bolne par sahi settings screen khol deti hoon. “YouTube kholo”, “gaana bajao”, “Google par kuch search karo” bhi kar sakti hoon, aur WhatsApp, Instagram, Maps jaisi apps khol sakti hoon. “Flashlight on karo” bolne par torch jala deti hoon, aur “Rahul ko call karo” bolne par contact me dhoondh kar call laga deti hoon. Jo bolo “yaad rakho …” wo main hamesha yaad rakhti hoon. Time, date aur calculation bhi bata deti hoon. Online AI on karne par main aur bhi smart ho jaati hoon.";
  }

  return "Hmm jaan, yeh main theek se samajh nahi paayi. " + (settings.apiKey ? "Ek baar phir bolo na, ya online AI try karein." : "Gemini key add karo to main tumhari har baat samajh lungi.") + " Ya poochho: time kya hua, 234 plus 56, joke sunao, chrome me google.com kholo, flight mode laga do.";
}

function solveMath(q) {
  const map = { plus: "+", add: "+", into: "*", times: "*", multiply: "*", minus: "-", subtract: "-", divide: "/", "divided by": "/" };
  let s = q;
  for (const [word, op] of Object.entries(map)) {
    s = s.replace(new RegExp("\\b" + word.replace(/ /g, "\\s+") + "\\b", "g"), " " + op + " ");
  }
  const m = s.match(/(\d+(?:\.\d+)?)\s*([+\-*/])\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const a = parseFloat(m[1]), b = parseFloat(m[3]);
  let res;
  switch (m[2]) {
    case "+": res = a + b; break;
    case "-": res = a - b; break;
    case "*": res = a * b; break;
    case "/": if (b === 0) return "Zero se divide nahi kar sakte."; res = a / b; break;
  }
  const opWord = m[2] === "+" ? "plus" : m[2] === "-" ? "minus" : m[2] === "*" ? "into" : "divided by";
  return `${a} ${opWord} ${b} = ${Math.round(res * 1000) / 1000}`;
}

/* ---------------- External link helper ----------------
   Native (Capacitor) me WebView external host dekhte hi Intent.ACTION_VIEW
   chala deta hai -> YouTube/app/browser khul jaata hai. Isliye native par
   main-frame navigation (location.href) sabse bharosemand hai. */
function openUrl(url) {
  if (isNative) {
    try { window.location.href = url; return; } catch {}
  }
  try { window.open(url, "_blank", "noopener"); }
  catch { try { location.href = url; } catch {} }
}

/* ---------------- Phone control (Chrome / settings / apps) ----------------
   DreamControl plugin ke JS wrappers. Ye DREAM ko asli phone chalane ki
   power dete hain. APK (native) par native plugin chalta hai; website par
   fallback browser behaviour. */
const APP_PKGS = {
  youtube: "com.google.android.youtube",
  "you tube": "com.google.android.youtube",
  yt: "com.google.android.youtube",
  whatsapp: "com.whatsapp",
  "whats app": "com.whatsapp",
  wa: "com.whatsapp",
  instagram: "com.instagram.android",
  insta: "com.instagram.android",
  ig: "com.instagram.android",
  facebook: "com.facebook.katana",
  fb: "com.facebook.katana",
  gmail: "com.google.android.gm",
  mail: "com.google.android.gm",
  maps: "com.google.android.apps.maps",
  naksha: "com.google.android.apps.maps",
  map: "com.google.android.apps.maps",
  playstore: "com.android.vending",
  "play store": "com.android.vending",
  spotify: "com.spotify.music",
  chrome: "com.android.chrome",
  telegram: "org.telegram.messenger",
  snapchat: "com.snapchat.android",
  linkedin: "com.linkedin.android",
  reddit: "com.reddit.frontpage",
  pinterest: "com.pinterest",
  netflix: "com.netflix.mediaclient",
  hotstar: "in.startv.hotstar",
  amazon: "in.amazon.mShop.android.shopping",
  flipkart: "com.flipkart.android",
  paytm: "net.one97.paytm",
  phonepe: "com.phonepe.app",
  gpay: "com.google.android.apps.nbu.paisa.user",
  uber: "com.ubercab",
  swiggy: "in.swiggy.android",
  zomato: "com.application.zomato",
  truecaller: "com.truecaller",
  camera: "com.android.camera",
  gallery: "com.google.android.apps.photos",
};

// "google.com" ya "instagram" jaisa term -> valid URL
function toUrl(term) {
  const t = String(term || "").trim().replace(/^(https?:\/\/)?/i, "");
  if (!t) return "";
  // Domain jaisa lagta hai (dot hai, space nahi)
  if (/^[\w-]+(\.[\w-]+)+/.test(t) && !/\s/.test(t)) return "https://" + t;
  // Warna Google par le jao
  return "https://www.google.com/search?q=" + encodeURIComponent(t);
}

async function openInChrome(term) {
  let url;
  if (String(term).includes("://")) {
    url = term;
  } else {
    const s = findSite(String(term));
    url = s && SITE_URLS[s] ? SITE_URLS[s] : toUrl(term);
  }
  if (!url) return false;
  if (isNative && DreamControl) {
    try { await DreamControl.openInChrome({ url }); return true; }
    catch (e) {
      showWarn("Chrome me nahi khol payi: " + escapeHtml(String((e && e.message) || e)));
      return false;
    }
  }
  openUrl(url);
  return true;
}

async function openSettingsPanel(panel) {
  if (isNative && DreamControl) {
    try { await DreamControl.openSettings({ panel: panel || "main" }); return true; }
    catch (e) {
      showWarn("Settings nahi khol payi: " + escapeHtml(String((e && e.message) || e)));
      return false;
    }
  }
  showWarn("Ye setting sirf Android app (APK) me khulti hai.");
  return false;
}

async function launchApp(pkg) {
  if (isNative && DreamControl) {
    try {
      const r = await DreamControl.openApp({ pkg });
      return !!(r && r.found);
    } catch (e) {
      showWarn("App nahi khol payi: " + escapeHtml(String((e && e.message) || e)));
      return false;
    }
  }
  return false;
}

/* ============================================================
   In-app music player — "yeh gana bajao" par waqai gaana bajta hai
   Public (CORS-enabled) endpoints se pehla video dhoondte hain, phir
   app ke andar YouTube embed me autoplay karte hain.
   ============================================================ */
let musicPlaying = false;
let musicWasListening = false;

const VIDEO_APIS = [
  { kind: "invidious", url: (q) => "https://invidious.f5.si/api/v1/search?q=" + encodeURIComponent(q) + "&type=video" },
  { kind: "piped", url: (q) => "https://api.piped.private.coffee/search?q=" + encodeURIComponent(q) + "&filter=music_songs" },
  { kind: "invidious", url: (q) => "https://inv.nadeko.net/api/v1/search?q=" + encodeURIComponent(q) + "&type=video" },
  { kind: "piped", url: (q) => "https://pipedapi.drgns.space/search?q=" + encodeURIComponent(q) + "&filter=music_songs" },
  { kind: "invidious", url: (q) => "https://invidious.privacyredirect.com/api/v1/search?q=" + encodeURIComponent(q) + "&type=video" },
];

async function fetchJson(url, ms) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), ms || 6000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } finally {
    clearTimeout(to);
  }
}

// Sabse pehla video dhundo — endpoints ek-ek karke try karo
async function resolveVideo(query) {
  for (const api of VIDEO_APIS) {
    try {
      const data = await fetchJson(api.url(query), 6000);
      if (api.kind === "invidious" && Array.isArray(data)) {
        const v = data.find((x) => x && x.videoId);
        if (v) return { id: v.videoId, title: v.title || query, author: v.author || "" };
      } else if (api.kind === "piped" && data && Array.isArray(data.items)) {
        const it = data.items.find((x) => x && x.url && x.url.includes("v="));
        if (it) return { id: it.url.split("v=")[1].split("&")[0], title: it.title || query, author: it.uploaderName || "" };
      }
    } catch (e) {
      console.warn("Music search fail:", api.kind, e);
    }
  }
  return null;
}

function showMusicBar(title, sub) {
  if (mpTitle) mpTitle.textContent = title || "DREAM Music";
  if (mpSub) mpSub.textContent = sub || "";
  if (musicPlayer) musicPlayer.classList.add("open");
}

// Gaana bajte waqt mic band kar dete hain — warna assistant gaane ke bol sun lega
function pauseForMusic() {
  if (continuous) {
    musicWasListening = true;
    continuous = false;
    listenGen++;
    clearTimeout(restartTimer);
    listening = false;
    stt.stop();
  }
}
function resumeAfterMusic() {
  if (musicWasListening) { musicWasListening = false; startContinuous(); }
}

function stopMusic() {
  musicPlaying = false;
  if (mpVideo) mpVideo.innerHTML = "";
  if (musicPlayer) musicPlayer.classList.remove("open");
  resumeAfterMusic();
}

async function playMusic(query) {
  const term = (query || "").trim();
  musicPlaying = true;
  pauseForMusic();
  if (mpVideo) mpVideo.innerHTML = "";
  showMusicBar(term || "DREAM Music", "Gaana dhoond rahi hoon…");

  const v = term ? await resolveVideo(term) : null;
  if (!musicPlaying) return;   // beech me band kar diya

  if (v) {
    showMusicBar(v.title || term, (v.author ? v.author + " · " : "") + "Baj raha hai 🎶");
    if (mpVideo) {
      const src =
        "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(v.id) +
        "?autoplay=1&playsinline=1&rel=0&modestbranding=1";
      const f = document.createElement("iframe");
      f.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture");
      f.setAttribute("allowfullscreen", "");
      f.src = src;
      mpVideo.appendChild(f);
    }
  } else {
    // Online search nahi mila -> YouTube par search khol do (aakhri raasta)
    stopMusic();
    openUrl("https://www.youtube.com/results?search_query=" + encodeURIComponent(term || "song"));
  }
}

function musicClose() {
  musicWasListening = false;
  stopMusic();
}

/* ============================================================
   Full-access command router
   "youtube kholo", "gaana bajao", "google par ... search karo" jaisi
   commands online aur offline dono mode me kaam karti hain.
   Return: reply string agar command handle hui, warna null.
   ============================================================ */
const SITE_URLS = {
  youtube: "https://www.youtube.com",
  google: "https://www.google.com",
  whatsapp: "https://web.whatsapp.com",
  instagram: "https://www.instagram.com",
  facebook: "https://www.facebook.com",
  twitter: "https://twitter.com",
  spotify: "https://open.spotify.com",
  gmail: "https://mail.google.com",
  maps: "https://maps.google.com",
  github: "https://github.com",
  flipkart: "https://www.flipkart.com",
  amazon: "https://www.amazon.in",
  netflix: "https://www.netflix.com",
  hotstar: "https://www.hotstar.com",
  paytm: "https://paytm.com",
  playstore: "https://play.google.com/store",
  telegram: "https://web.telegram.org",
  snapchat: "https://web.snapchat.com",
  linkedin: "https://www.linkedin.com",
  reddit: "https://www.reddit.com",
  pinterest: "https://www.pinterest.com",
  wikipedia: "https://www.wikipedia.org",
  chatgpt: "https://chat.openai.com",
  uber: "https://m.uber.com",
  swiggy: "https://www.swiggy.com",
  zomato: "https://www.zomato.com",
  phonepe: "https://www.phonepe.com",
  gpay: "https://pay.google.com",
};
const SITE_ALIASES = {
  "you tube": "youtube", yt: "youtube",
  insta: "instagram", ig: "instagram",
  fb: "facebook",
  "whats app": "whatsapp", wa: "whatsapp",
  "g mail": "gmail", mail: "gmail",
  "google maps": "maps", naksha: "maps", map: "maps",
  "play store": "playstore",
  "google pay": "gpay",
  "phone pe": "phonepe",
  wiki: "wikipedia",
  "chat gpt": "chatgpt", "open ai": "chatgpt",
};
// Query se filler/command words hata kar asli term nikaalo
const CMD_FILLER = /\b(play|bajao|baja|chalao|chala|sunao|lagao|music|gaana|gana|song|sangeet|youtube|you tube|google|whatsapp|instagram|facebook|twitter|spotify|gmail|maps|github|flipkart|amazon|netflix|hotstar|paytm|playstore|play store|telegram|snapchat|linkedin|reddit|pinterest|wikipedia|chatgpt|uber|swiggy|zomato|phonepe|gpay|app|application|please|karo|kar|kijiye|kro|do|de|ke liye|for|me|mein|par|pe|on|open|kholo|khol|launch|start|dekho|search|dhundo|dhoondo|find|khojo|yeh|ye|this|mujhe|jara|zara|abhi|ko|ka|ki|the|word|wala|na|bhai|jaan)\b/gi;

function findSite(q) {
  for (const k of Object.keys(SITE_URLS)) if (new RegExp("\\b" + k + "\\b", "i").test(q)) return k;
  for (const [a, k] of Object.entries(SITE_ALIASES)) {
    if (new RegExp("(^|[^a-z])" + a.replace(/ /g, "\\s+") + "([^a-z]|$)", "i").test(q)) return k;
  }
  return null;
}
function cleanQuery(raw) { return raw.replace(CMD_FILLER, " ").replace(/\s+/g, " ").trim(); }
function capSite(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

// Native par pehle asli app kholne ki koshish (Instagram/Facebook/etc.),
// app na mile to website khol do. Browser par seedha website.
function openSiteOrApp(site) {
  const url = SITE_URLS[site];
  const pkg = APP_PKGS[site];
  if (isNative && pkg) {
    launchApp(pkg).then((ok) => { if (!ok && url) openUrl(url); });
  } else if (url) {
    openUrl(url);
  }
  return capSite(site) + " khol rahi hoon jaan…";
}

function runCommand(raw) {
  const q = raw.toLowerCase().trim();
  const has = (...w) => w.some((x) => q.includes(x));
  const action = /(open|khol|launch|chala|chal|baja|play|sunao|dekh|go to|jao|visit|start)/i.test(q);
  const site = findSite(q);

  // 0) Gaana band karo
  if (musicPlaying && has("band", "stop", "ruko", "rok", "chup", "pause")) {
    musicClose();
    return "Theek hai jaan, gaana band kar diya.";
  }

  // 0a) Flashlight / torch on-off
  if (has("flashlight", "flash light", "torch", "batti", "bati", "टॉर्च", "फ्लैश")) {
    const off = /(off|band|bujha|bujhao|bujh|बंद|बुझा)/i.test(q);
    const on = /(\bon\b|jala|jalao|chalu|chala|जला|चालू)/i.test(q);
    if (off) { setTorch(false); return "Flashlight band kar di jaan."; }
    if (on) { setTorch(true); return "Flashlight on kar di jaan."; }
  }

  // 0b) Naam se call lagao (contact me dhoondh kar)
  if (isCallIntent(q)) {
    const nm = callName(raw);
    if (nm) {
      makeCall(nm);
      return `"${nm}" ko call laga rahi hoon jaan…`;
    }
  }

  // 0c) Chrome / browser me website kholo
  if (has("chrome", "browser", "brauzar")) {
    const term = cleanQuery(raw)
      .replace(/\b(chrome|browser|brauzar)\b/gi, " ")
      .replace(/\b(me|mein|par|pe|ko)\b/gi, " ")
      .replace(/\s+/g, " ").trim();
    if (term) { openInChrome(term); return `Chrome me "${term}" khol rahi hoon jaan…`; }
    openInChrome("https://www.google.com");
    return "Chrome khol rahi hoon jaan…";
  }

  // 0d) Settings panel (flight mode / wifi / bluetooth ...)
  const isToggle = /(khol|open|setting|laga|lagao|\bon\b|\boff\b|band|bujha|chalu|jala|enable|disable|badal|change)/i.test(q);
  if (isToggle && has("flight mode", "flight mod", "airplane", "aeroplane", "air plane", "फ्लाइट", "हवाई मोड")) {
    openSettingsPanel("airplane");
    return "Flight mode ki setting khol rahi hoon jaan — wahan se on kar lein.";
  }
  if (isToggle && has("hotspot", "hot spot", "tethering")) { openSettingsPanel("network"); return "Network / hotspot settings khol rahi hoon…"; }
  if (isToggle && has("wifi", "wi-fi", "वाईफाई", "वाई-फाई")) { openSettingsPanel("wifi"); return "WiFi settings khol rahi hoon…"; }
  if (isToggle && has("bluetooth", "ब्लूटूथ")) { openSettingsPanel("bluetooth"); return "Bluetooth settings khol rahi hoon…"; }
  if (isToggle && has("gps", "location", "लोकेशन")) { openSettingsPanel("location"); return "Location settings khol rahi hoon…"; }
  if (isToggle && has("setting", "settings", "सेटिंग")) { openSettingsPanel("main"); return "Settings khol rahi hoon jaan…"; }

  // 0e) Installed app kholo ("whatsapp app kholo")
  if (has("app") && action) {
    const nm = cleanQuery(raw).replace(/\bapp\b/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
    const pkg = APP_PKGS[nm];
    if (pkg) {
      launchApp(pkg).then((ok) => { if (!ok) openUrl(SITE_URLS[nm] || toUrl(nm)); });
      return capSite(nm) + " khol rahi hoon jaan…";
    }
  }

  // 1) Music / gaana / song (+ naam) -> seedha bajao
  if (has("music", "gaana", "gana", "song", "sangeet")) {
    const term = cleanQuery(raw);
    if (term) { playMusic(term); return `${term} baja rahi hoon jaan…`; }
    openUrl("https://music.youtube.com");
    return "Music chala rahi hoon…";
  }

  // 2) "play <something>" -> seedha bajao
  const pm = raw.match(/^\s*play\s+(.+)/i);
  if (pm) {
    const term = cleanQuery(pm[1]);
    if (term) { playMusic(term); return `"${term}" baja rahi hoon…`; }
  }

  // 3) "<gaana ka naam> bajao / sunao / chalao" -> seedha bajao
  if (/(baja|bajao|bajaa|sunao|suno|chalao|chala|lagao)/i.test(q)) {
    const term = cleanQuery(raw);
    if (term) { playMusic(term); return `"${term}" baja rahi hoon…`; }
  }

  // 4) Known site (youtube + naam -> wahi bajao, warna app/website kholo)
  if (site && (action || q === site || new RegExp("^(hey )?" + site + "$", "i").test(q))) {
    if (site === "youtube") {
      const term = cleanQuery(raw);
      if (term) { playMusic(term); return `"${term}" baja rahi hoon…`; }
    }
    return openSiteOrApp(site);
  }

  // 5) Web search
  if (has("search", "dhundo", "dhoondo", "find", "khojo") || (has("google") && /\b(par|pe|on)\b/i.test(q))) {
    const term = cleanQuery(raw);
    if (term) {
      openUrl("https://www.google.com/search?q=" + encodeURIComponent(term));
      return `Google par "${term}" search kar rahi hoon…`;
    }
  }

  // 6) Akela site naam
  if (site) { return openSiteOrApp(site); }

  return null;
}

/* ============================================================
   Main conversation flow
   ============================================================ */
function wakeWordVariants() {
  const w = (settings.wakeWord || "hey dream").toLowerCase().trim();
  const set = new Set([w]);
  set.add(w.replace(/\s+/g, " "));
  set.add(w.replace("hey", "hay"));
  return [...set].filter(Boolean);
}

// returns null if wake word not present, "" if wake word only, else the remaining text
function stripWakeWord(text) {
  const lower = text.toLowerCase();
  for (const w of wakeWordVariants()) {
    const idx = lower.indexOf(w);
    if (idx !== -1) return text.slice(idx + w.length).trim().replace(/^[,.\s]+/, "");
  }
  return null;
}

async function doAsk(spokenText) {
  processing = true;
  setThinkingUi();
  const reply = await getReply(spokenText);
  speak(reply, () => { processing = false; afterAnswer(); });
}

// Jawab dene ke baad: continuous on hai to dobara sunna shuru karo
function afterAnswer() {
  if (continuous) {
    if (wakeMode) setWaitingUi(); else setListeningUi();
    scheduleNext(900);   // TTS ki aawaaz khatam hone ke baad thoda gap -> echo na pakde
  } else {
    setIdleUi();
  }
}

// Tab tak sunte raho jab tak 'continuous' on hai
function scheduleNext(delay) {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    if (continuous && !processing && !listening) listenOnce();
  }, delay);
}

// Ek recognition session; khatam hone par khud dobara shuru hoga (agar continuous)
function listenOnce() {
  if (!continuous || processing || listening) return;
  const gen = ++listenGen;
  listening = true;
  setListeningUi();

  let settled = false;
  const settle = (fn) => (arg) => {
    if (gen !== listenGen || settled) return; // purani/cancel ki gayi session -> ignore
    settled = true;
    listening = false;
    clearTimeout(sessionWatchdog);
    fn(arg);
  };

  stt.start({
    onFinal: settle(handleFinal),
    onPartial: (text) => {
      if (gen !== listenGen) return;
      if (!processing) setStatus("<strong>" + escapeHtml(text) + "</strong>");
    },
    onEnd: settle(() => handleSessionEnd()),
    onError: settle((e) => handleSessionError(e)),
  });

  // Safety net: agar recognition 20s tak kuch na de to dobara shuru karo
  clearTimeout(sessionWatchdog);
  sessionWatchdog = setTimeout(() => {
    if (gen === listenGen && listening) { listening = false; handleSessionEnd(); }
  }, 20000);
}

function handleFinal(text) {
  const t = (text || "").trim();
  if (!t) return handleSessionEnd();
  if (processing) return;                                  // DREAM abhi bol/soch rahi hai -> (echo) ignore
  errStreak = 0;

  const now = Date.now();
  // Apni hi awaaz ka echo ho (mic ne DREAM ki baat sun li) to chhod do
  if (lastReplyText && now - lastReplyAt < 8000 && similarText(t, lastReplyText)) return handleSessionEnd();
  // Wahi baat turant dobara aa gayi ho to naya bubble na banao (chat spam rokne ke liye)
  if (lastUserText && now - lastUserAt < 8000 && similarText(t, lastUserText)) return handleSessionEnd();

  if (wakeMode) {
    const cleaned = stripWakeWord(t);
    if (cleaned === null) return handleSessionEnd();  // wake word nahi bola -> phir suno
    if (!cleaned) {                                   // sirf wake word
      processing = true;
      speak("Haan jaan, bolo na!", () => { processing = false; afterAnswer(); });
      return;
    }
    lastUserText = cleaned; lastUserAt = now;
    doAsk(cleaned);
  } else {
    lastUserText = t; lastUserAt = now;
    doAsk(t);
  }
}

// Session bina command ke khatam -> continuous hai to dobara shuru karo
function handleSessionEnd() {
  if (processing) return;
  errStreak = 0;
  if (continuous) {
    if (wakeMode) setWaitingUi(); else setListeningUi();
    scheduleNext(600);
  } else {
    setIdleUi();
  }
}

function handleSessionError(e) {
  if (processing) return;
  const msg = String((e && (e.error || e.message)) || e || "unknown");
  const err = msg.toLowerCase();

  // Mic permission / availability problem -> sab band kar do + saaf message
  if (/not-allowed|denied|permission|audio-capture|service-not-allowed|not available|missing|unavailable/.test(err)) {
    showWarn("⚠️ " + escapeHtml(msg) + "<br>Android me: Settings → Apps → DREAM → Permissions → Microphone → <b>Allow</b> karein.");
    stopContinuous();
    return;
  }
  // no-speech / aborted / no-match / network -> thoda ruk kar dobara suno
  errStreak++;
  if (continuous) {
    if (wakeMode) setWaitingUi(); else setListeningUi();
    scheduleNext(Math.min(2500, 400 + errStreak * 300));
  } else {
    setIdleUi();
  }
}

/* ============================================================
   Interaction
   ============================================================ */
function tapToTalk() {
  if (processing) return;
  ensureTtsUnlocked();
  hideWarn();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (musicPlaying) { musicWasListening = false; stopMusic(); }
  if (continuous) stopContinuous();
  else startContinuous();
}

// Ek baar chalu -> DREAM lagataar sunta rahega, jab tak aap band na karein
async function startContinuous() {
  if (!(await ensureSpeechReady())) { setIdleUi(); return; }
  continuous = true;
  errStreak = 0;
  if (wakeMode) setWaitingUi(); else setListeningUi();
  listenOnce();
}

function stopContinuous() {
  continuous = false;
  listenGen++;                    // chal rahi/pending session ke callbacks ignore
  clearTimeout(restartTimer);
  listening = false;
  stt.stop();
  setIdleUi();
  // Cancel = sab band -> gaana + sleep/background service bhi band karo
  if (musicPlaying) { musicWasListening = false; stopMusic(); }
  if (sleepMode) stopSleepMode();
}

/* ---------------- Sleep mode (background listening) ---------------- */
function updateSleepBtn() {
  if (!sleepBtn) return;
  sleepBtn.textContent = "🌙 Sleep: " + (sleepMode ? "ON" : "OFF");
  sleepBtn.classList.toggle("active", sleepMode);
}

async function startSleepMode() {
  if (!isNative) {
    showWarn("Sleep mode sirf Android app (APK) me kaam karta hai.");
    return;
  }
  sleepMode = true;
  updateSleepBtn();
  try {
    await DreamBackground.start();
  } catch (e) {
    showWarn("Sleep mode start nahi hua: " + escapeHtml(String((e && e.message) || e)));
  }
  if (!continuous) await startContinuous();
}

function stopSleepMode() {
  sleepMode = false;
  updateSleepBtn();
  if (isNative) { try { DreamBackground.stop().catch(() => {}); } catch {} }
}

orbWrap.addEventListener("click", tapToTalk);
cancelBtn.addEventListener("click", stopContinuous);
sleepBtn.addEventListener("click", () => {
  ensureTtsUnlocked();
  hideWarn();
  if (sleepMode) stopContinuous();   // ON -> band karo (continuous + service)
  else startSleepMode();             // OFF -> chalu karo
});

// Music player band karne ka button
if ($("mpClose")) {
  $("mpClose").addEventListener("click", () => musicClose());
}

function updateWakeBtn() {
  wakeBtn.textContent = "🎙 Wake: " + (wakeMode ? "ON" : "OFF");
  wakeBtn.classList.toggle("active", wakeMode);
}

async function ensureSpeechReady() {
  const ok = await stt.available();
  if (!ok) {
    showWarn(isNative
      ? "Is phone par speech recognition available nahi hai. Google app install karein."
      : "Aapka browser speech recognition support nahi karta. Chrome ya Edge use karein.");
    return false;
  }
  await stt.ensurePermission();
  return true;
}

wakeBtn.addEventListener("click", async () => {
  ensureTtsUnlocked();
  wakeMode = !wakeMode;
  updateWakeBtn();
  if (continuous) {
    // chal raha hai -> naye mode me dobara shuru karo
    listenGen++;
    clearTimeout(restartTimer);
    listening = false;
    stt.stop();                 // plugin ka stop() resolve nahi karta, isliye await nahi
    if (wakeMode) setWaitingUi(); else setListeningUi();
    scheduleNext(300);
  } else {
    setIdleUi();
  }
});

function updateMuteBtn() {
  muteBtn.textContent = "🔊 Sound: " + (settings.tts ? "ON" : "OFF");
  muteBtn.classList.toggle("active", settings.tts);
}
muteBtn.addEventListener("click", () => {
  settings.tts = !settings.tts;
  persistSettings();
  if (!settings.tts && !isNative && "speechSynthesis" in window) window.speechSynthesis.cancel();
  updateMuteBtn();
});

/* ---- Mode button (Online AI) ---- */
if (onlineBtn) {
  onlineBtn.addEventListener("click", () => {
    settings.mode = "online";
    persistSettings();
    refreshModeButtons();
    if (!settings.apiKey) {
      showWarn("Online AI ke liye ⚙️ Settings me apni Gemini key daalein. Tab tak offline brain chalega.");
    }
  });
}

document.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !e.repeat && settingsModal && !settingsModal.classList.contains("open")) {
    e.preventDefault();
    tapToTalk();
  }
});

/* ============================================================
   Settings modal
   ============================================================ */
function refreshMemoryList() {
  if (!memList) return;
  const f = memory.facts || [];
  memList.textContent = f.length ? f.map((x, i) => i + 1 + ". " + x).join("\n") : "Abhi kuch yaad nahi.";
}

function openSettings() {
  userNameInput.value = settings.userName;
  apiKeyInput.value = settings.apiKey;
  modelInput.value = settings.model;
  wakeInput.value = settings.wakeWord;
  ttsInput.checked = settings.tts;
  rateSelect.value = String(settings.rate);
  testResult.textContent = "";
  testResult.className = "";
  refreshMemoryList();
  settingsModal.classList.add("open");
  loadVoices();   // phone ki available awaazein load karo (async)
}
function closeSettings() { settingsModal.classList.remove("open"); }

if (memClearBtn) {
  memClearBtn.addEventListener("click", () => {
    forgetAll();
    refreshMemoryList();
    speak("Theek hai jaan, maine apni memory saaf kar di.");
  });
}

settingsBtn.addEventListener("click", openSettings);
$("closeSettings").addEventListener("click", closeSettings);
settingsModal.addEventListener("click", (e) => { if (e.target === settingsModal) closeSettings(); });

$("saveSettings").addEventListener("click", () => {
  settings.userName = userNameInput.value.trim() || "Durgesh";
  settings.apiKey = apiKeyInput.value.trim();
  settings.model = modelInput.value;
  settings.wakeWord = (wakeInput.value.trim() || "hey dream");
  settings.tts = ttsInput.checked;
  settings.rate = parseFloat(rateSelect.value) || 1;
  if (isNative) settings.voiceIdx = parseInt(voiceSelect.value, 10);
  else settings.voiceURI = voiceSelect.value || "";
  if (isNaN(settings.voiceIdx)) settings.voiceIdx = -1;
  persistSettings();
  hideWarn();
  updateMuteBtn();
  applyIdentity();
  if (wakeMode) setWaitingUi(); else setIdleUi();
  closeSettings();
});

testBtn.addEventListener("click", async () => {
  const key = apiKeyInput.value.trim();
  const model = modelInput.value;
  if (!key) { testResult.textContent = "Pehle key daalein"; testResult.className = "err"; return; }
  testResult.textContent = "Testing…";
  testResult.className = "";
  try {
    const reply = await geminiCall({ apiKey: key, model }, "Ek line me apna intro do.", []);
    testResult.textContent = "✓ Connected! Gemini: " + reply.slice(0, 60);
    testResult.className = "ok";
  } catch (e) {
    testResult.textContent = "✕ " + e.message;
    testResult.className = "err";
  }
});

loadModelsBtn.addEventListener("click", async () => {
  const key = apiKeyInput.value.trim();
  if (!key) { testResult.textContent = "Pehle key daalein"; testResult.className = "err"; return; }
  testResult.textContent = "Models load ho rahe hain…";
  testResult.className = "";
  try {
    const models = await listModels(key);
    if (!models.length) { testResult.textContent = "✕ Koi model nahi mila"; testResult.className = "err"; return; }
    // Sabse accha (recommended) model sabse upar rakho
    models.sort((a, b) => (b.includes("3.5") - a.includes("3.5")) || a.localeCompare(b));
    const current = modelInput.value;
    modelInput.innerHTML = "";
    for (const m of models) {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = m;
      modelInput.appendChild(opt);
    }
    modelInput.value = models.includes(current) ? current : models[0];
    testResult.textContent = "✓ " + models.length + " models mile";
    testResult.className = "ok";
  } catch (e) {
    testResult.textContent = "✕ " + e.message;
    testResult.className = "err";
  }
});

/* ---- Mic test: sirf voice recognition check (AI/Gemini ke bina) ---- */
$("micTestBtn").addEventListener("click", async () => {
  testResult.textContent = "🎤 Suno… abhi boliye (2-3 sec)";
  testResult.className = "";
  const ok = await ensureSpeechReady();
  if (!ok) { testResult.textContent = "✕ Speech recognition available nahi"; testResult.className = "err"; return; }
  let done = false;
  const finish = (txt, cls) => { if (done) return; done = true; clearTimeout(to); testResult.textContent = txt; testResult.className = cls; };
  const to = setTimeout(() => finish("✕ Kuch sunai nahi diya — mic ya awaaz check karein", "err"), 9000);
  stt.start({
    onFinal: (t) => finish(t ? "✓ Suna: " + t : "✕ Kuch samajh nahi aaya (awaaz clear nahi)", t ? "ok" : "err"),
    onPartial: (t) => { if (!done) testResult.textContent = "…" + t; },
    onEnd: () => finish("✕ Kuch sunai nahi diya — dobara try karein", "err"),
    onError: (e) => finish("✕ " + String((e && (e.error || e.message)) || e), "err"),
  });
});

/* ---- Voice test: chuni hui awaaz me ek line sunao ---- */
voiceTestBtn.addEventListener("click", () => {
  // Dropdown ki current choice turant apply karo (save ka intezaar na karo)
  if (isNative) {
    const v = parseInt(voiceSelect.value, 10);
    settings.voiceIdx = isNaN(v) ? -1 : v;
  } else {
    settings.voiceURI = voiceSelect.value || "";
  }
  const prevTts = settings.tts;
  settings.tts = true;   // test ke waqt hamesha bolo
  testResult.textContent = "🔊 Sun rahi hoon…";
  testResult.className = "";
  if (!isNative && "speechSynthesis" in window) window.speechSynthesis.cancel();
  speak("Hi jaan! Main DREAM hoon. Meri awaaz kaisi lagi? Batao na.", () => {
    settings.tts = prevTts;
    testResult.textContent = "✓ Voice test ho gaya";
    testResult.className = "ok";
  });
});

/* ============================================================
   Init
   ============================================================ */
function applyIdentity() {
  greetName.textContent = settings.userName;
  orbLabel.innerHTML = 'Tap or Say <strong>“' + escapeHtml(settings.wakeWord) + '”</strong>';
}

function sttSupported() {
  return isNative || !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

(function init() {
  updateWakeBtn();
  updateMuteBtn();
  updateSleepBtn();
  applyIdentity();
  refreshModeButtons();

  // Purani launch se bacha hua background service (agar koi ho) saaf karo
  if (isNative) { try { DreamBackground.stop().catch(() => {}); } catch {} }

  // Phone ki available awaazein pehle se load kar lo — taaki auto mode me
  // turant Hindi/Indian ladki ki awaaz (girlfriend voice) chuni ja sake
  if (isNative) { try { loadVoices(); } catch {} }

  // Offline / online auto-detect
  window.addEventListener("online", refreshModeButtons);
  window.addEventListener("offline", refreshModeButtons);

  // Secure context / support warnings
  const secure = location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1" || isNative;
  if (!sttSupported()) {
    showWarn("Speech recognition support nahi hai. Latest <b>Google Chrome</b>, <b>Edge</b>, ya Android APK use karein.");
  } else if (!secure) {
    showWarn("Mic ke liye page <b>https</b> ya <b>localhost</b> par hona chahiye. Abhi <code>" + location.protocol + "//" + location.host + "</code> par hai.");
  }
})();
