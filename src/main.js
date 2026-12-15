import "./style.css";
import { Capacitor } from "@capacitor/core";
import { SpeechRecognition } from "@capacitor-community/speech-recognition";
import { TextToSpeech } from "@capacitor-community/text-to-speech";

/* ============================================================
   Nova — AI Voice Assistant
   Brain   : Google Gemini (key user ke device me store hoti hai)
   Speech  : native par Capacitor plugins, browser par Web Speech API
   ============================================================ */

const isNative = Capacitor.isNativePlatform();

/* ---------------- Settings ---------------- */
const DEFAULTS = {
  apiKey: "",
  model: "gemini-3.5-flash-lite",
  wakeWord: "hey nova",
  name: "Nova",
  tts: true,
};

// Purane (ab band) model naam -> naye working model par migrate kar do
const LEGACY_MODELS = ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash", "gemini-2.0-flash-lite", "gemini-1.5-flash", "gemini-1.5-pro"];

let settings = loadSettings();

function loadSettings() {
  let s;
  try {
    s = { ...DEFAULTS, ...JSON.parse(localStorage.getItem("nova.settings") || "{}") };
  } catch {
    s = { ...DEFAULTS };
  }
  if (LEGACY_MODELS.includes(s.model)) s.model = DEFAULTS.model;
  return s;
}
function persistSettings() {
  localStorage.setItem("nova.settings", JSON.stringify(settings));
}

/* ---------------- DOM ---------------- */
const $ = (id) => document.getElementById(id);
const orb = $("orb");
const orbWrap = $("orbWrap");
const statusEl = $("status");
const chat = $("chat");
const wakeBtn = $("wakeBtn");
const muteBtn = $("muteBtn");
const settingsBtn = $("settingsBtn");
const stateDot = $("stateDot");
const warnEl = $("warn");
const footerEl = $("footer");
const settingsModal = $("settingsModal");
const apiKeyInput = $("apiKeyInput");
const modelInput = $("modelInput");
const wakeInput = $("wakeInput");
const nameInput = $("nameInput");
const ttsInput = $("ttsInput");
const testBtn = $("testBtn");
const loadModelsBtn = $("loadModelsBtn");
const testResult = $("testResult");

/* ---------------- State ---------------- */
let wakeMode = false;
let processing = false;
let listening = false;
let restartTimer = null;
let audioUnlocked = false;
let history = []; // Gemini conversation: [{ role:'user'|'model', content }]

/* ============================================================
   UI helpers
   ============================================================ */
function setStatus(html) { statusEl.innerHTML = html; }
function setOrbState(cls) {
  orb.className = "orb " + cls;
  orbWrap.classList.toggle("listening", cls === "thinking");
}
function setDot(cls) { stateDot.className = "dot " + cls; }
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

function setWaitingUi() {
  setOrbState("idle");
  setDot("off");
  setStatus('Bolo <strong>"' + settings.wakeWord + '"</strong> se start karne ke liye');
}
function setIdleUi() {
  setOrbState("idle");
  setDot("off");
  setStatus("Start karne ke liye orb par tap karein");
}
function setListeningUi() {
  setOrbState("thinking");
  setDot("thinking");
  setStatus("<strong>Sunn raha hoon…</strong> boliye");
}
function setThinkingUi() {
  setOrbState("thinking");
  setDot("thinking");
  setStatus("Soch raha hoon…");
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

  async function bindNative() {
    if (nativeBound) return;
    nativeBound = true;
    try {
      await SpeechRecognition.addListener("partialResults", (d) => {
        if (cur && d.matches && d.matches[0]) cur.onPartial && cur.onPartial(d.matches[0]);
      });
      await SpeechRecognition.addListener("listeningState", (d) => {
        if (d.status === "stopped" && cur) cur.onEnd && cur.onEnd();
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
      try {
        const res = await SpeechRecognition.start({
          language: "en-IN",
          maxResults: 1,
          partialResults: true,
          popup: false,
        });
        const m = res && res.matches && res.matches[0];
        if (m) session.onFinal && session.onFinal(m);
        else session.onEnd && session.onEnd();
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
  const done = () => { setOrbState("idle"); setDot("off"); cb && cb(); };
  if (!settings.tts) { cb && cb(); return; }

  if (isNative) {
    setOrbState("speaking"); setDot("on"); setStatus("Bol raha hoon…");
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
  u.onstart = () => { setOrbState("speaking"); setDot("on"); setStatus("Bol raha hoon…"); };
  u.onend = done;
  u.onerror = done;
  window.speechSynthesis.speak(u);
}

/* ============================================================
   Gemini brain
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
    `You are ${settings.name}, a friendly and witty AI voice assistant. ` +
    `Reply in natural Hinglish (Roman-script Hindi mixed with English), warm and conversational. ` +
    `Keep replies SHORT (1-3 sentences) because they are read aloud by a text-to-speech voice. ` +
    `No markdown, no emojis, no bullet points, no asterisks. ` +
    `Current date & time: ${nowStr}.`;

  const contents = (historyArr || []).slice(-10).map((m) => ({ role: m.role, parts: [{ text: m.content }] }));
  contents.push({ role: "user", parts: [{ text: userText }] });

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { temperature: 0.85, topP: 0.95, maxOutputTokens: 256 },
    }),
  });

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
  const res = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=" + encodeURIComponent(apiKey)
  );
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

async function getReply(text) {
  if (settings.apiKey) {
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
      return ruleReply(text);
    }
  }
  return ruleReply(text);
}

/* ---------------- Rule-based fallback brain ---------------- */
function ruleReply(raw) {
  const q = raw.toLowerCase().trim();
  const has = (...words) => words.some((w) => q.includes(w));

  if (has("time", "samay", "waqt", "kya baja")) {
    const t = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    return `Abhi ${t} baj rahe hain.`;
  }
  if (has("date", "aaj kaunsi", "tareekh", "tarikh")) {
    const d = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    return `Aaj ${d} hai.`;
  }
  if (has("hello", "hey", "namaste", "salaam")) return "Hello! Bataiye, main aapki kya madad kar sakta hoon?";
  if (has("kaise ho", "kya haal", "how are you")) return "Main bilkul mast hoon! Aap kaise hain?";
  if (has("your name", "tumhara naam", "tera naam", "kaun ho", "who are you")) return `Main ${settings.name} hoon, aapka personal AI voice assistant.`;
  if (has("thank", "shukriya", "dhanyavad")) return "Aapka swagat hai!";
  if (has("bye", "alvida", "goodbye")) return "Bye! Baad me phir milte hain.";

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

  const openMatch = q.match(/(?:open|kholo|khol|launch|start)\s+([a-z0-9\u0900-\u097F .]+)/i);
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
    window.open(url, "_blank");
    return `${target} khol raha hoon…`;
  }

  const searchMatch = q.match(/(?:search|dhundo|google)\s+(?:karo|kar|for)?\s*(.+)/i);
  if (searchMatch) {
    window.open("https://www.google.com/search?q=" + encodeURIComponent(searchMatch[1]), "_blank");
    return `"${searchMatch[1]}" Google par search kar raha hoon…`;
  }

  if (has("help", "madad", "kya kar sakte", "features")) {
    return "Main time aur date bata sakta hoon, calculation kar sakta hoon, joke suna sakta hoon, website khol sakta hoon. Gemini key add karne par main aur smart ho jaata hoon.";
  }

  return "Yeh main theek se samajh nahi paaya. Gemini API key add karein to main kuch bhi samajh sakta hoon. Ya aise bolein: time kya hua, 234 plus 56, joke sunao, open youtube.";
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

/* ============================================================
   Main conversation flow
   ============================================================ */
function wakeWordVariants() {
  const w = (settings.wakeWord || "hey nova").toLowerCase().trim();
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

function afterAnswer() {
  if (wakeMode) { setWaitingUi(); scheduleListen(350); }
  else setIdleUi();
}

function scheduleListen(delay) {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    if (wakeMode && !processing && !listening) startListen();
  }, delay);
}

function startListen() {
  if (listening || processing) return;
  listening = true;
  setListeningUi();
  stt.start({
    onFinal: (text) => { listening = false; onFinalText(text); },
    onPartial: (text) => {
      if (!processing) setStatus("<strong>" + escapeHtml(text) + "</strong>");
    },
    onEnd: () => { listening = false; onListenEnd(); },
    onError: (e) => { listening = false; onListenError(e); },
  });
}

function onFinalText(text) {
  if (processing) return;
  if (wakeMode) {
    const cleaned = stripWakeWord(text);
    if (cleaned === null) { // wake word nahi bola -> chup-chaap sune rakho
      if (!listening) scheduleListen(250);
      return;
    }
    if (!cleaned) {
      processing = true;
      addMsg("Haan, boliye!", "bot");
      speak("Haan, boliye!", () => { processing = false; afterAnswer(); });
      return;
    }
    doAsk(cleaned, text);
  } else {
    doAsk(text, text);
  }
}

function onListenEnd() {
  if (processing) return;
  if (wakeMode) { setWaitingUi(); scheduleListen(250); }
  else setIdleUi();
}

function onListenError(e) {
  if (processing) return;
  const err = (e && e.error) || "";
  if (err === "not-allowed" || err === "service-not-allowed") {
    showWarn("Mic permission block hai. Browser/app settings me microphone allow karein.");
    wakeMode = false; updateWakeBtn(); setIdleUi();
    return;
  }
  if (err === "no-speech" || err === "aborted" || err === "no-match") {
    if (wakeMode) { setWaitingUi(); scheduleListen(400); }
    else setIdleUi();
    return;
  }
  console.warn("STT error:", e);
  if (wakeMode) scheduleListen(500); else setIdleUi();
}

/* ============================================================
   Interaction
   ============================================================ */
function tapToTalk() {
  if (processing) return;
  ensureTtsUnlocked();
  hideWarn();
  if (listening) { stt.stop(); listening = false; setIdleUi(); return; }
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  startListen();
}

orbWrap.addEventListener("click", tapToTalk);

function updateWakeBtn() {
  wakeBtn.textContent = "🎙 Wake: " + (wakeMode ? "ON" : "OFF");
  wakeBtn.classList.toggle("active", wakeMode);
}

async function enableWakeMode() {
  const ok = await stt.available();
  if (!ok) {
    showWarn(isNative
      ? "Is phone par speech recognition available nahi hai. Google app install karein."
      : "Aapka browser speech recognition support nahi karta. Chrome ya Edge use karein.");
    return false;
  }
  await stt.ensurePermission();
  startListen();
  return true;
}

wakeBtn.addEventListener("click", async () => {
  ensureTtsUnlocked();
  wakeMode = !wakeMode;
  updateWakeBtn();
  if (wakeMode) {
    setWaitingUi();
    const ok = await enableWakeMode();
    if (!ok) { wakeMode = false; updateWakeBtn(); setIdleUi(); }
  } else {
    clearTimeout(restartTimer);
    stt.stop(); listening = false;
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

document.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !e.repeat && !settingsModal.classList.contains("open")) {
    e.preventDefault();
    tapToTalk();
  }
});

/* ============================================================
   Settings modal
   ============================================================ */
function openSettings() {
  apiKeyInput.value = settings.apiKey;
  modelInput.value = settings.model;
  wakeInput.value = settings.wakeWord;
  nameInput.value = settings.name;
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
  settings.apiKey = apiKeyInput.value.trim();
  settings.model = modelInput.value;
  settings.wakeWord = (wakeInput.value.trim() || "hey nova");
  settings.name = nameInput.value.trim() || "Nova";
  settings.tts = ttsInput.checked;
  persistSettings();
  hideWarn();
  updateMuteBtn();
  if (wakeMode) setWaitingUi(); else setIdleUi();
  closeSettings();
});

$("clearBtn").addEventListener("click", () => {
  chat.innerHTML = "";
  history = [];
  addMsg(settings.apiKey ? "Chat clear ho gayi. Boliye kya help chahiye?" : "Chat clear ho gayi. Gemini key add karne ke liye ⚙️ Settings kholein.", "bot");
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

/* ============================================================
   Init
   ============================================================ */
function sttSupported() {
  return isNative || !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

(function init() {
  updateWakeBtn();
  updateMuteBtn();

  const ww = escapeHtml(settings.wakeWord);
  footerEl.innerHTML =
    'Bolo <strong>"' + ww + '"</strong> (Wake ON hone par) &nbsp;•&nbsp; ya orb par tap karein<br />' +
    'Try: "time kya hua" • "234 plus 56" • "joke sunao" • "open youtube"';

  // Pehla greeting message
  addMsg(
    settings.apiKey
      ? "Hello! Main " + settings.name + " hoon. Boliye kya help chahiye?"
      : "Hello! Main " + settings.name + " hoon. Behtar jawab ke liye ⚙️ Settings me apni Gemini API key add karein. Abhi simple mode me hoon.",
    "bot"
  );

  // Secure context / support warnings
  const secure = location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1" || isNative;
  if (!sttSupported()) {
    showWarn("Speech recognition support nahi hai. Latest <b>Google Chrome</b>, <b>Edge</b>, ya Android APK use karein.");
  } else if (!secure) {
    showWarn("Mic ke liye page <b>https</b> ya <b>localhost</b> par hona chahiye. Abhi <code>" + location.protocol + "//" + location.host + "</code> par hai.");
  }
})();
