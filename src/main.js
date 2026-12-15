import "./style.css";
import { Capacitor } from "@capacitor/core";
import { SpeechRecognition } from "@capacitor-community/speech-recognition";
import { TextToSpeech } from "@capacitor-community/text-to-speech";

/* ============================================================
   DREAM — AI Voice Assistant
   Brain    : Google Gemini (online) + local rule brain (offline)
   Speech   : native par Capacitor plugins, browser par Web Speech API
   Branding : Tannu & Tanvi Light Studio
   ============================================================ */

const isNative = Capacitor.isNativePlatform();

/* ---------------- Settings ---------------- */
const DEFAULTS = {
  apiKey: "",
  model: "gemini-3.5-flash-lite",
  wakeWord: "hey dream",
  name: "DREAM",        // assistant ka naam (brand)
  userName: "Durgesh",  // greeting me dikhta hai
  tts: true,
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
const chat = $("chat");
const wave = $("wave");
const cancelBtn = $("cancelBtn");
const pillDot = $("pillDot");
const pillText = $("pillText");
const greetName = $("greetName");
const wakeBtn = $("wakeBtn");
const muteBtn = $("muteBtn");
const onlineBtn = $("onlineBtn");
const offlineBtn = $("offlineBtn");
const phoneBtn = $("phoneBtn");
const settingsBtn = $("settingsBtn");
const warnEl = $("warn");
const phoneModal = $("phoneModal");
const settingsModal = $("settingsModal");
const userNameInput = $("userNameInput");
const apiKeyInput = $("apiKeyInput");
const modelInput = $("modelInput");
const wakeInput = $("wakeInput");
const ttsInput = $("ttsInput");
const testBtn = $("testBtn");
const loadModelsBtn = $("loadModelsBtn");
const testResult = $("testResult");

/* ---------------- State ---------------- */
let wakeMode = false;     // wake word zaroori hai? (chip se toggle)
let continuous = false;   // lagataar sunna — jab tak band na karo
let processing = false;
let listening = false;    // abhi ek recognition session chal raha hai
let restartTimer = null;
let audioUnlocked = false;
let listenGen = 0;        // purani session ke callbacks ignore karne ke liye
let errStreak = 0;        // baar-baar error par backoff
let sessionWatchdog = null; // ataketi session ko force-end karne ke liye
let history = []; // conversation: [{ role:'user'|'model', content }]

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
function addMsg(text, who, id) {
  const div = document.createElement("div");
  div.className = "msg " + who;
  if (id) div.id = id;
  if (who === "bot") {
    div.innerHTML = '<div class="who">' + escapeHtml(settings.name) + "</div>" + escapeHtml(text);
  } else {
    div.textContent = text;
  }
  chat.appendChild(div);
  chat.scrollTop = chat.scrollHeight;
  return div;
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
  setStatus('Sunn raha hoon… bolein <strong>“' + escapeHtml(settings.wakeWord) + '”</strong>');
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
  setStatus("<strong>Sunn raha hoon…</strong> boliye");
  showWave(true);
  showCancel(true);
}
function setThinkingUi() {
  setOrbState("thinking");
  setPill("busy", "Thinking…");
  setStatus("Soch raha hoon…");
  showWave(false);
  showCancel(false);
}

function refreshModeButtons() {
  onlineBtn.classList.toggle("active", settings.mode === "online");
  offlineBtn.classList.toggle("active", settings.mode === "offline");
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

  // Native plugin text ko partial events me stream karta hai. Jab ~1.2s tak
  // koi naya text na aaye to maan lete hain ki boli hui baat khatam ho gayi,
  // aur wahi text final answer bana dete hain. (Kuch devices par final
  // promise khaali aata hai, isliye event-based route zyada bharosemand hai.)
  function nativeFinalizeSoon(delay) {
    clearTimeout(nativeFinalizeTimer);
    nativeFinalizeTimer = setTimeout(() => {
      const s = cur;
      if (!s) return;
      cur = null;                       // ek hi session sirf ek baar finalize ho
      const t = (nativeLastPartial || "").trim();
      nativeLastPartial = "";
      try { SpeechRecognition.stop(); } catch {}
      s.onFinal && s.onFinal(t);
    }, delay);
  }

  async function bindNative() {
    if (nativeBound) return;
    nativeBound = true;
    try {
      await SpeechRecognition.addListener("partialResults", (d) => {
        const t = (d.matches && d.matches[0]) || "";
        if (t) {
          nativeLastPartial = t;
          if (cur) { cur.onPartial && cur.onPartial(t); nativeFinalizeSoon(1200); }
        }
      });
      await SpeechRecognition.addListener("listeningState", (d) => {
        // Mic band hone lage -> thoda intezaar karke final nikaal do
        if (d && d.status === "stopped" && cur) nativeFinalizeSoon(400);
      });
    } catch (e) {
      console.warn("native listener bind failed", e);
    }
  }

  async function available() {
    if (isNative) {
      try { return !!(await SpeechRecognition.available()).available; } catch { return false; }
    }
    return !!web;
  }

  async function ensurePermission() {
    if (!isNative) return true;
    try {
      let p = await SpeechRecognition.checkPermissions();
      if (p.speechRecognition !== "granted") p = await SpeechRecognition.requestPermissions();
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
        // partialResults:true par plugin text ko "partialResults" event me
        // stream karta hai (sabse reliable route). start() turant khaali resolve
        // hota hai — usse ignore karte hain; final text event + silence se aata hai.
        await SpeechRecognition.start({
          language: "en-IN",
          maxResults: 1,
          partialResults: true,
          popup: false,
        });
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
    if (isNative) { try { await SpeechRecognition.stop(); } catch {} return; }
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

  if (isNative) {
    setOrbState("speaking"); setPill("busy", "Speaking…"); setStatus("Bol raha hoon…");
    TextToSpeech.stop()
      .catch(() => {})
      .then(() => TextToSpeech.speak({ text, lang: "en-IN", rate: 1.0, pitch: 1.0, volume: 1.0 }))
      .catch((e) => console.warn("TTS error:", e))
      .finally(done);
    return;
  }

  if (!("speechSynthesis" in window)) { cb && cb(); return; }
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-IN";
  u.rate = 1.02;
  u.pitch = 1.05;
  const voices = window.speechSynthesis.getVoices();
  const v =
    voices.find((x) => /female|zira|samantha|google uk english female|google हिन्दी/i.test(x.name)) ||
    voices.find((x) => x.lang.startsWith("en")) || null;
  if (v) u.voice = v;
  u.onstart = () => { setOrbState("speaking"); setPill("busy", "Speaking…"); setStatus("Bol raha hoon…"); };
  u.onend = done;
  u.onerror = done;
  window.speechSynthesis.speak(u);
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
  const system =
    `You are ${settings.name}, ${settings.userName}'s sweet and caring AI girlfriend, and also a helpful assistant, created by Tannu & Tanvi Light Studio. ` +
    `The user's name is ${settings.userName}. Address him affectionately — jaise ek pyaari girlfriend karti hai (e.g. "jaan", "baby", "meri jaan", "sweetheart"), naturally, sometimes. ` +
    `Always reply in a natural mix of Hindi and English (Hinglish, Roman script) — kabhi Hindi words, kabhi English, jaise real couple baat karti hai. Tone: warm, caring, thodi flirty, thodi witty. ` +
    `Keep replies SHORT (1-3 sentences) because they are read aloud by a text-to-speech voice. ` +
    `No markdown, no emojis, no bullet points, no asterisks. ` +
    `Current date & time: ${nowStr}.`;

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

async function getReply(text) {
  if (!wantOffline() && settings.apiKey) {
    try {
      const r = await geminiCall(settings, text, history);
      history.push({ role: "user", content: text });
      history.push({ role: "model", content: r });
      if (history.length > 20) history = history.slice(-20);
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

  const openMatch = q.match(/(?:open|kholo|khol|launch|start|chala)\s+([a-z0-9\u0900-\u097F .]+)/i);
  if (openMatch) {
    const target = openMatch[1].trim();
    const sites = {
      youtube: "https://www.youtube.com", google: "https://www.google.com",
      gmail: "https://mail.google.com", facebook: "https://www.facebook.com",
      instagram: "https://www.instagram.com", whatsapp: "https://web.whatsapp.com",
      twitter: "https://twitter.com", spotify: "https://open.spotify.com",
      github: "https://github.com", maps: "https://maps.google.com",
    };
    const key = Object.keys(sites).find((k) => target.includes(k));
    const url = key ? sites[key] : "https://www.google.com/search?q=" + encodeURIComponent(target);
    openUrl(url);
    return `${target} khol raha hoon…`;
  }

  const searchMatch = q.match(/(?:search|dhundo|google)\s+(?:karo|kar|for)?\s*(.+)/i);
  if (searchMatch) {
    openUrl("https://www.google.com/search?q=" + encodeURIComponent(searchMatch[1]));
    return `"${searchMatch[1]}" Google par search kar raha hoon…`;
  }

  if (has("help", "madad", "kya kar sakte", "features")) {
    return "Offline mode me main time aur date bata sakta hoon, calculation kar sakta hoon, joke suna sakta hoon, aur website khol sakta hoon. Online AI on karne par main aur smart ho jaata hoon.";
  }

  return "Hmm jaan, yeh main theek se samajh nahi paayi. " + (settings.apiKey ? "Ek baar phir bolo na, ya online AI try karein." : "Gemini key add karo to main tumhari har baat samajh lungi.") + " Ya poochho: time kya hua, 234 plus 56, joke sunao, tumhara naam kya hai.";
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

/* ---------------- External link helper ---------------- */
function openUrl(url) {
  try { window.open(url, "_blank", "noopener"); }
  catch { try { location.href = url; } catch {} }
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

async function doAsk(spokenText, displayText) {
  processing = true;
  setThinkingUi();
  addMsg(displayText, "user");
  const reply = await getReply(spokenText);
  addMsg(reply, "bot");
  speak(reply, () => { processing = false; afterAnswer(); });
}

// Jawab dene ke baad: continuous on hai to dobara sunna shuru karo
function afterAnswer() {
  if (continuous) {
    if (wakeMode) setWaitingUi(); else setListeningUi();
    scheduleNext(500);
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

  // Safety net: agar recognition 10s tak kuch na de to dobara shuru karo
  clearTimeout(sessionWatchdog);
  sessionWatchdog = setTimeout(() => {
    if (gen === listenGen && listening) { listening = false; handleSessionEnd(); }
  }, 10000);
}

function handleFinal(text) {
  const t = (text || "").trim();
  if (!t) return handleSessionEnd();
  errStreak = 0;
  if (wakeMode) {
    const cleaned = stripWakeWord(t);
    if (cleaned === null) return handleSessionEnd();  // wake word nahi bola -> phir suno
    if (!cleaned) {                                   // sirf wake word
      processing = true;
      addMsg("Haan jaan, bolo na!", "bot");
      speak("Haan jaan, bolo na!", () => { processing = false; afterAnswer(); });
      return;
    }
    doAsk(cleaned, t);
  } else {
    doAsk(t, t);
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
}

orbWrap.addEventListener("click", tapToTalk);
cancelBtn.addEventListener("click", stopContinuous);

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

/* ---- Mode buttons ---- */
onlineBtn.addEventListener("click", () => {
  settings.mode = "online";
  persistSettings();
  refreshModeButtons();
  addMsg(settings.apiKey
    ? "Online AI on kar diya — ab main Gemini se smart jawab dunga."
    : "Online AI on hai, lekin Gemini key add nahi ki. ⚙️ Settings me key daalein, warna offline brain hi chalega.", "bot");
});
offlineBtn.addEventListener("click", () => {
  settings.mode = "offline";
  persistSettings();
  refreshModeButtons();
  addMsg("Offline AI active — bina internet ke main local jawab dunga (time, date, calculator, joke, websites).", "bot");
});

/* ---- Phone Control ---- */
phoneBtn.addEventListener("click", () => phoneModal.classList.add("open"));
$("closePhone").addEventListener("click", () => phoneModal.classList.remove("open"));
phoneModal.addEventListener("click", (e) => { if (e.target === phoneModal) phoneModal.classList.remove("open"); });
phoneModal.querySelectorAll(".action").forEach((btn) => {
  btn.addEventListener("click", () => {
    const act = btn.dataset.act;
    const num = act === "call" || act === "sms" ? prompt("Number daalein (country code ke saath):") : null;
    const urls = {
      youtube: "https://www.youtube.com",
      google: "https://www.google.com",
      whatsapp: "https://web.whatsapp.com",
      maps: "https://maps.google.com",
      spotify: "https://open.spotify.com",
      instagram: "https://www.instagram.com",
    };
    if (act === "call") { if (num) openUrl("tel:" + encodeURIComponent(num)); }
    else if (act === "sms") { if (num) openUrl("sms:" + encodeURIComponent(num)); }
    else openUrl(urls[act]);
    phoneModal.classList.remove("open");
  });
});

document.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !e.repeat && !settingsModal.classList.contains("open") && !phoneModal.classList.contains("open")) {
    e.preventDefault();
    tapToTalk();
  }
});

/* ============================================================
   Settings modal
   ============================================================ */
function openSettings() {
  userNameInput.value = settings.userName;
  apiKeyInput.value = settings.apiKey;
  modelInput.value = settings.model;
  wakeInput.value = settings.wakeWord;
  ttsInput.checked = settings.tts;
  testResult.textContent = "";
  testResult.className = "";
  settingsModal.classList.add("open");
}
function closeSettings() { settingsModal.classList.remove("open"); }

settingsBtn.addEventListener("click", openSettings);
$("closeSettings").addEventListener("click", closeSettings);
settingsModal.addEventListener("click", (e) => { if (e.target === settingsModal) closeSettings(); });

$("saveSettings").addEventListener("click", () => {
  settings.userName = userNameInput.value.trim() || "Durgesh";
  settings.apiKey = apiKeyInput.value.trim();
  settings.model = modelInput.value;
  settings.wakeWord = (wakeInput.value.trim() || "hey dream");
  settings.tts = ttsInput.checked;
  persistSettings();
  hideWarn();
  updateMuteBtn();
  applyIdentity();
  if (wakeMode) setWaitingUi(); else setIdleUi();
  closeSettings();
});

$("clearBtn").addEventListener("click", () => {
  chat.innerHTML = "";
  history = [];
  addMsg("Chat clear ho gayi. Boliye kya help chahiye?", "bot");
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
  applyIdentity();
  refreshModeButtons();

  // Pehla greeting message
  addMsg(`Hi ${settings.userName} jaan! Main ${settings.name} hoon — tumhari pyaari AI girlfriend. Bolo na, kya baat karni hai aaj?`, "bot");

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
