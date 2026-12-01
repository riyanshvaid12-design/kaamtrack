// Owner voice assistant: a floating mic on every owner page.
// Tap it → it greets ("नमस्ते! मैं आपकी क्या मदद कर सकता हूँ?"), listens, answers aloud and on screen,
// then keeps listening for the next question until the owner says "बस / thank you", stays silent, or taps stop.
// Answers come from src/lib/ownerAssistant.js (rule based, works offline, no keys).
import { cue } from '../../lib/earcon.js';
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../lib/store.jsx';
import { answerOwner, detectLang, greetingBoth, suggestions, toSpeech } from '../../lib/ownerAssistant.js';
import { isNewOrder, mergeOrder, missingOf, orderRow, orderSpeech, parseOrderFields, parseYesNo } from '../../lib/ownerOrder.js';
import { LOCALES, ensureMicPermission, listen, micSupported, setVoiceAuth, speak, stopAll } from '../../lib/voice.js';
import { DEFAULT_PIN, ownerPin } from '../../lib/sync.js';
import { purchaseAnswer, purchaseRow, purchaseSpeech, purchaseTurn } from '../../lib/voicePurchase.js';
import { approvalReply, pendingWorkers, stagesText } from '../../lib/workerJoin.js';
import { taskAnswer, taskTurn } from '../../lib/voiceTask.js';
import { isOwnerSale, saleRow, saleTurn } from '../../lib/ownerSale.js';
import { countTurn, withCount } from '../../lib/counts.js';
import { isNewDesign, setupTurn } from '../../lib/voiceSetup.js';
import { joinUi } from '../../lib/i18nJoin.js';
import { localName } from '../../lib/i18n.js';
import { IconMic, IconX } from '../icons.jsx';
import { liveReady, markLiveDown, ownerCloud, refreshCloudStatus, useAiVoice } from '../../lib/cloudVoice.js';
import { fetchLiveToken, liveSupported, prepareLiveAudio, startLive } from '../../lib/liveAgent.js';
import { OWNER_TOOLS, ownerSystem } from '../../lib/liveOwner.js';
import AiVoiceBadge from '../AiVoiceBadge.jsx';

// The business module (sales / stock / orders) is optional: used when present, otherwise the
// assistant computes the same numbers from the raw state. import.meta.glob never fails on a missing file.
const bizModules = import.meta.glob('../../lib/business.js', { eager: true });
const biz = Object.values(bizModules)[0] ?? null;

const COPY = {
  hi: {
    ask: 'पूछिए',
    title: 'आवाज़ सहायक',
    subtitle: 'हिंदी या English में पूछिए',
    listening: 'सुन रहा हूँ…',
    speaking: 'बोल रहा हूँ…',
    thinking: 'देख रहा हूँ…',
    idle: 'माइक दबाकर पूछिए',
    type: 'या यहाँ लिखिए…',
    send: 'भेजें',
    stop: 'रोकें',
    close: 'बंद करें',
    tryAsking: 'ऐसे पूछिए',
    noMic: 'इस ब्राउज़र में आवाज़ पहचान नहीं है। Chrome या Edge खोलिए, या नीचे लिखकर पूछिए।',
    denied: 'माइक की अनुमति नहीं मिली। ब्राउज़र में माइक चालू कीजिए, या नीचे लिखकर पूछिए।',
    insecure: 'माइक के लिए https वाला पता खोलिए, या नीचे लिखकर पूछिए।',
    micError: 'माइक में दिक्कत आई। फिर से दबाइए, या नीचे लिखकर पूछिए।',
  },
  en: {
    ask: 'Ask',
    title: 'Voice assistant',
    subtitle: 'Ask in Hindi or English',
    listening: 'Listening…',
    speaking: 'Speaking…',
    thinking: 'Checking…',
    idle: 'Tap the mic and ask',
    type: 'Or type here…',
    send: 'Send',
    stop: 'Stop',
    close: 'Close',
    tryAsking: 'Try asking',
    noMic: 'Speech recognition is not available in this browser. Use Chrome or Edge, or type below.',
    denied: 'Microphone permission was denied. Allow the mic in the browser, or type below.',
    insecure: 'Open the https address to use the mic, or type below.',
    micError: 'The microphone had a problem. Tap again, or type below.',
  },
};
/** Optional AI fallback on the server (only when GROQ_API_KEY is set there). null = no answer. */
/**
 * AI understanding of an order sentence (server/understand.js): { intent, order } or null.
 * Only fills the draft; the read-back and "हाँ" still decide. Null = use the rules alone.
 */
async function understandServer(text, flow) {
  try {
    const res = await fetch('/api/assistant/understand', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Owner-Pin': ownerPin.get() ?? DEFAULT_PIN },
      body: JSON.stringify({ text, draft: flow?.draft ?? null, asking: flow?.asking ?? null }),
      signal: AbortSignal.timeout?.(6000),
    });
    const body = await res.json();
    return body?.ok ? body : null;
  } catch {
    return null;
  }
}

/** The AI's fields win where it found something; the rules fill the rest. */
const withAi = (draft, ai, { onlyMissing = false } = {}) => {
  const next = { ...draft };
  for (const k of ['customer', 'productId', 'qty', 'due']) {
    const v = ai?.order?.[k];
    if (v != null && v !== '' && (!onlyMissing || next[k] == null || next[k] === '')) next[k] = v;
  }
  return next;
};

async function askServerAi(question, lang, facts = null) {
  try {
    const res = await fetch('/api/assistant/ask', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Owner-Pin': ownerPin.get() ?? DEFAULT_PIN },
      body: JSON.stringify({ question, lang, facts }),
      signal: AbortSignal.timeout?.(8000),
    });
    const body = await res.json();
    return body?.ok && body.text ? body.text : null;
  } catch {
    return null;
  }
}

const errorText = (c, code) =>
  code === 'unsupported' ? c.noMic : code === 'denied' ? c.denied : code === 'insecure' ? c.insecure : c.micError;

export default function OwnerAssistant() {
  const { state, getLatest, addRow, approveWorker, appendEvent, setBusiness, addProduct } = useStore();
  const setupFlow = useRef(null);
  const lang = state.lang === 'en' ? 'en' : 'hi';
  const c = COPY[lang];
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState('idle'); // idle | listening | thinking | speaking
  const [interim, setInterim] = useState('');
  const [messages, setMessages] = useState([]); // { from: 'bot'|'me', text }
  const [draft, setDraft] = useState('');
  const run = useRef(0); // bumping this cancels the running conversation loop
  const [aiOn, setAiOn] = useState(false);
  const aiVoice = useAiVoice(); // Groq Whisper is writing down what the owner says

  // Is the optional AI fallback switched on at the server? (Off = rules only, exactly as before.)
  useEffect(() => {
    fetch('/api/assistant/status', { cache: 'no-store' })
      .then((r) => r.json())
      .then((b) => setAiOn(Boolean(b?.ai)))
      .catch(() => setAiOn(false));
  }, []);
  const listRef = useRef(null);

  const add = (m) => setMessages((list) => [...list.slice(-30), m]);

  // A new order said by voice: { draft, asking, confirming, tries, lang } until it is saved or dropped.
  const orderFlow = useRef(null);

  /** The order conversation. Returns { text, lang } to say, or null when this isn't about a new order. */
  function orderStep(question, ai = null) {
    const st = getLatest();
    const products = st.products ?? [];
    let cur = orderFlow.current;
    if (!cur) {
      if (!isNewOrder(question) && ai?.intent !== 'new_order') return null;
      cur = { draft: withAi(parseOrderFields(question, { products }), ai), tries: 0, lang: detectLang(question, lang) };
    } else if (cur.confirming) {
      const yn = parseYesNo(question);
      if (yn === 'yes') {
        const row = orderRow(cur.draft, st.orders ?? []);
        addRow('orders', row);
        orderFlow.current = null;
        return { text: orderSpeech(cur.lang, 'saved', { number: row.number }), lang: cur.lang };
      }
      if (yn === 'no' || ++cur.tries > 1) {
        orderFlow.current = null;
        return { text: orderSpeech(cur.lang, 'cancelled'), lang: cur.lang };
      }
      orderFlow.current = cur;
      return { text: orderSpeech(cur.lang, 'yesno'), lang: cur.lang };
    } else {
      if (parseYesNo(question) === 'no' && !/\d/.test(question)) {
        orderFlow.current = null;
        return { text: orderSpeech(cur.lang, 'cancelled'), lang: cur.lang };
      }
      cur = { ...cur, draft: withAi(mergeOrder(cur.draft, question, { products, asking: cur.asking }), ai, { onlyMissing: true }) };
    }
    if (missingOf(cur.draft).length) {
      if (++cur.tries > 3) {
        orderFlow.current = null;
        return { text: orderSpeech(cur.lang, 'gaveUp'), lang: cur.lang };
      }
      cur.asking = missingOf(cur.draft)[0];
      orderFlow.current = cur;
      return { text: orderSpeech(cur.lang, 'ask', { draft: cur.draft }), lang: cur.lang };
    }
    cur = { ...cur, confirming: true, tries: 0 };
    orderFlow.current = cur;
    return { text: orderSpeech(cur.lang, 'confirm', { draft: cur.draft, products }), lang: cur.lang };
  }

  // A raw-material purchase / purchase order / arrival said by voice (src/lib/voicePurchase.js).
  const purchaseFlow = useRef(null);
  function purchaseStep(question) {
    if (orderFlow.current || taskFlow.current) return null; // in the middle of a customer order / a task
    const st = getLatest();
    const flowLang = purchaseFlow.current?.lang ?? detectLang(question, lang);
    const r = purchaseTurn(purchaseFlow.current, question, st, { lang: flowLang });
    if (!r) return null;
    if (r.save) {
      const { sheet, row } = purchaseRow(r.save, st);
      addRow(sheet, row); // the same row the purchase form makes: stock goes up (or the order is "ordered")
      purchaseFlow.current = null;
      return { text: purchaseSpeech(flowLang, 'saved', { flow: r.done, row }), lang: flowLang };
    }
    purchaseFlow.current = r.flow;
    return { text: r.say, lang: flowLang };
  }

  // A sale the owner made: "Sharma ko 10 saree design 7 bech di, rate 850" → read back → "हाँ"
  // (src/lib/ownerSale.js). Saves the same row as the Sales sheet; never more than is ready.
  const saleFlow = useRef(null);
  function saleStep(question) {
    if (orderFlow.current || purchaseFlow.current || taskFlow.current) return null;
    const st = getLatest();
    const flowLang = saleFlow.current?.lang ?? detectLang(question, lang);
    const r = saleTurn(saleFlow.current, question, st, { lang: flowLang });
    if (!r) return null;
    if (r.save) addRow('sales', saleRow(r.save));
    saleFlow.current = r.flow;
    return { text: r.say, lang: flowLang };
  }

  // A task for a worker: "रमेश, शर्मा ऑर्डर की 200 कुर्ते की कटाई आज करो" → read back → "हाँ" (src/lib/voiceTask.js).
  const taskFlow = useRef(null);
  function taskStep(question) {
    if (orderFlow.current || purchaseFlow.current) return null;
    const st = getLatest();
    const flowLang = taskFlow.current?.lang ?? detectLang(question, lang);
    const r = taskTurn(taskFlow.current, question, st, { lang: flowLang });
    if (!r) return null;
    if (r.save) {
      appendEvent(r.save); // one owner-only ledger event; the worker's screen picks it up live
      taskFlow.current = null;
      return { text: r.say, lang: flowLang };
    }
    taskFlow.current = r.flow ? { ...r.flow, lang: flowLang } : null;
    return { text: r.say, lang: flowLang };
  }

  // "नया कारीगर: रमेश, कटाई। मंज़ूर करें?" → "हाँ, मेरा worker है". approvalFocus = the one just asked about.
  const approvalFocus = useRef(null);
  function approvalStep(question) {
    if (orderFlow.current || purchaseFlow.current || taskFlow.current) return null;
    const st = getLatest();
    const r = approvalReply(question, st.workers, approvalFocus.current);
    if (!r) return null;
    const qLang = detectLang(question, lang);
    const J = joinUi(qLang);
    const nameOf = (id) => localName(st.workers.find((w) => w.id === id), qLang) || `#${id}`;
    approvalFocus.current = null;
    if (r.approve != null) {
      approveWorker(r.approve);
      const next = pendingWorkers(st.workers).find((w) => w.id !== r.approve);
      if (next) approvalFocus.current = next.id;
      return { text: `${J.approvedSay(nameOf(r.approve))}${next ? ` ${J.newWorker(nameOf(next.id), stagesText(next, st.products, qLang))}` : ''}`, lang: qLang };
    }
    if (r.reject != null) return { text: J.notApprovedSay, lang: qLang }; // "no" leaves them waiting — nothing is deleted
    return { text: J.whichWorker(r.ask.map((w) => nameOf(w.id)).join(', ')), lang: qLang };
  }

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, interim]);

  // Stop the mic and voice when leaving the owner side.
  useEffect(
    () => () => {
      run.current += 1;
      stopAll();
    },
    [],
  );

  // The running Gemini Live session, if any (one at a time).
  const liveRef = useRef(null);

  const halt = () => {
    liveRef.current?.close('stop');
    liveRef.current = null;
    run.current += 1;
    stopAll();
    setPhase('idle');
    setInterim('');
  };

  /** Answer one question (spoken or typed). Returns true when the owner said goodbye. */
  // Gemini Live calls respond() as a tool: then nothing is spoken or shown here — the reply text is
  // collected and handed back to Gemini, which says it in its own voice.
  const collect = useRef(null);
  const botSay = (m) => (collect.current ? collect.current.push(m.text) : add(m));
  const say = (speech, locale) => (collect.current ? Promise.resolve() : speak(speech, locale));
  const phaseTo = (p) => !collect.current && setPhase(p);

  async function respond(question, alive) {
    if (!collect.current) add({ from: 'me', text: question });
    const useAi = aiOn && !collect.current; // under Gemini Live, Gemini words the answer itself
    phaseTo('thinking');
    // A new design and its stages by voice ("naya design kurta pajama, code 12 … stage: katai 10, silai 25").
    if (setupFlow.current || (isNewDesign(question) && !orderFlow.current && !purchaseFlow.current && !taskFlow.current)) {
      const flowLang = setupFlow.current?.lang ?? detectLang(question, lang);
      const r = setupTurn(setupFlow.current, question, getLatest(), { lang: flowLang });
      if (r) {
        if (r.save) addProduct(r.save.product);
        setupFlow.current = r.flow;
        botSay({ from: 'bot', text: r.say });
        if (!alive()) return true;
        phaseTo('speaking');
        await say(toSpeech(r.say, flowLang), LOCALES[flowLang]);
        return false;
      }
    }
    // A sale ("…bech di") is handled first and by the rules alone: instant, and never read as a new order.
    const sale = saleFlow.current || isOwnerSale(question) ? saleStep(question) : null;
    if (sale) {
      botSay({ from: 'bot', text: sale.text });
      if (!alive()) return true;
      phaseTo('speaking');
      await say(toSpeech(sale.text, sale.lang), LOCALES[sale.lang]);
      return false;
    }
    // "godown mein 38 kg resham hai" / "galle mein 12,400 hai": a count, checked against the books.
    const count = !orderFlow.current && !purchaseFlow.current && !taskFlow.current ? countTurn(question, getLatest(), { lang: detectLang(question, lang) }) : null;
    if (count) {
      setBusiness({ counts: withCount(getLatest().business, count.record).counts });
      botSay({ from: 'bot', text: count.say });
      if (!alive()) return true;
      phaseTo('speaking');
      await say(toSpeech(count.say, detectLang(question, lang)), LOCALES[detectLang(question, lang)]);
      return false;
    }
    // With Groq on, let the AI read an order said in everyday words ("Sharma ji ko 500 saree chahiye").
    // Speed: the order-understanding call and the AI answer for a plain question run at the SAME
    // time (each ~0.5 s), instead of one after the other. An unused answer is simply dropped.
    const early = answerOwner(question, getLatest(), { lang, biz });
    const quiet = Boolean(purchaseFlow.current || taskFlow.current || orderFlow.current);
    const askEarly =
      useAi && !quiet && !['bye', 'hello', 'empty'].includes(early.intent)
        ? askServerAi(question, early.lang, early.intent === 'unknown' ? null : early.text)
        : null;
    let ai = null;
    if (useAi && !purchaseFlow.current && !taskFlow.current && !orderFlow.current?.confirming) {
      ai = await understandServer(question, orderFlow.current);
      if (!alive()) return true;
    }
    const step =
      ai?.intent === 'new_order' && !orderFlow.current
        ? orderStep(question, ai)
        : (taskStep(question) ?? approvalStep(question) ?? purchaseStep(question) ?? (purchaseFlow.current || taskFlow.current ? null : orderStep(question, ai)));
    if (step) {
      botSay({ from: 'bot', text: step.text });
      if (!alive()) return true;
      phaseTo('speaking');
      await say(toSpeech(step.text, step.lang), LOCALES[step.lang]);
      return false;
    }
    // "रेशम कितना बचा है?" / "इस महीने Shah Yarn से कितना लिया?" — raw material by item or supplier.
    const qLang = detectLang(question, lang);
    // "आज के टास्क कहाँ तक पहुँचे?" — each worker's task progress.
    const material = taskAnswer(question, getLatest(), qLang) ?? purchaseAnswer(question, getLatest(), qLang);
    if (material) {
      botSay({ from: 'bot', text: material });
      if (!alive()) return true;
      phaseTo('speaking');
      await say(toSpeech(material, qLang), LOCALES[qLang]);
      return false;
    }
    const r = early;
    let { text, speech } = r;
    // AI brain first (when Groq is on): it answers in a natural, human way. When the rules already
    // worked the answer out, those exact numbers go along as facts the AI must keep. Any AI failure →
    // the rules' answer as before. Greetings and goodbye stay instant.
    if (useAi && !['bye', 'hello', 'empty'].includes(r.intent)) {
      const ai = await (askEarly ?? askServerAi(question, r.lang, r.intent === 'unknown' ? null : r.text));
      if (!alive()) return true;
      if (ai) [text, speech] = [ai, toSpeech(ai, r.lang)];
    }
    botSay({ from: 'bot', text, ai: text !== r.text });
    if (!alive()) return true;
    phaseTo('speaking');
    await say(speech, LOCALES[r.lang]);
    return r.end;
  }

  /** Greet (optional), then listen → answer → listen … until stopped. */
  async function converseLive(audio, alive, greet) {
    const headers = ownerCloud(ownerPin.get() ?? DEFAULT_PIN).headers;
    await refreshCloudStatus();
    if (!alive() || !liveReady()) return false;
    const live = await fetchLiveToken(headers);
    if (!alive() || !live) return false;
    const st = getLatest();
    const waiting = pendingWorkers(st.workers)[0];
    if (waiting) approvalFocus.current = waiting.id;
    let session = null;
    try {
      session = await startLive({
        audio,
        live,
        system: ownerSystem({ state: st, lang }),
        tools: OWNER_TOOLS,
        runTool: async (name, args) => {
          if (name !== 'owner_do') return { ok: false, problem: `unknown tool ${name}` };
          const sentence = String(args?.sentence ?? '').trim().slice(0, 400);
          if (!sentence) return { ok: false, problem: 'empty sentence' };
          collect.current = [];
          let bye = false;
          let reply = '';
          try {
            bye = await respond(sentence, () => true);
          } finally {
            reply = (collect.current ?? []).join(' ');
            collect.current = null;
          }
          if (bye) setTimeout(() => session?.close('bye'), 5000);
          return { ok: true, reply: reply || '(no answer)' };
        },
        onTurn: (who, text) => add({ from: who === 'me' ? 'me' : 'bot', text }),
        onState: (p) => alive() && setPhase(p),
        idleMs: 45000,
        greet: greet
          ? `[The owner just opened the assistant. Greet them in one short warm line and ask how you can help.${waiting ? ` Also tell them a new worker, ${localName(waiting, lang) || `#${waiting.id}`}, is waiting for approval, and ask if you should approve.` : ''}]`
          : null,
      });
    } catch (e) {
      if (e?.code === 'denied') {
        add({ from: 'bot', text: c.denied, tone: 'warn' });
        setPhase('idle');
        return true;
      }
      markLiveDown(); // Gemini Live did not open: the old pipeline for a few minutes
      return false;
    }
    if (!alive()) {
      session.close('cancel');
      return true;
    }
    liveRef.current = session;
    cue('listen');
    await session.done;
    if (liveRef.current === session) liveRef.current = null;
    if (alive()) {
      setPhase('idle');
      setInterim('');
    }
    return true;
  }

  async function converse({ greet }) {
    // Inside the tap (iPhone): sound for Gemini Live, used only if Live really opens.
    const audio = liveSupported && !liveRef.current ? prepareLiveAudio() : null;
    // Gemini's voice for the greeting too (it needs to know who is asking, like the mic does).
    setVoiceAuth(ownerCloud(ownerPin.get() ?? DEFAULT_PIN).headers);
    refreshCloudStatus();
    const id = ++run.current;
    const alive = () => run.current === id;
    stopAll();
    if (audio) {
      setPhase('thinking');
      if (await converseLive(audio, alive, greet)) return;
      audio.out.close?.().catch?.(() => {});
      audio.inp.close?.().catch?.(() => {});
      if (!alive()) return;
    }

    if (greet) {
      const parts = greetingBoth(lang, state.business?.owner);
      add({ from: 'bot', text: parts.map((g) => g.text).join('\n') });
      setPhase('speaking');
      for (const g of parts) {
        await speak(g.text, LOCALES[g.lang]);
        if (!alive()) return;
      }
      // A worker who signed up on their phone is waiting: ask the owner right away.
      const st = getLatest();
      const waiting = pendingWorkers(st.workers)[0];
      if (waiting) {
        const J = joinUi(lang);
        const ask = J.newWorker(localName(waiting, lang) || `#${waiting.id}`, stagesText(waiting, st.products, lang));
        approvalFocus.current = waiting.id;
        add({ from: 'bot', text: ask });
        await speak(ask, LOCALES[lang]);
        if (!alive()) return;
      }
    }
    if (!micSupported) {
      if (!messages.some((m) => m.text === c.noMic)) add({ from: 'bot', text: c.noMic, tone: 'warn' });
      setPhase('idle');
      return;
    }
    const perm = await ensureMicPermission();
    if (!alive()) return;
    if (!perm.ok) {
      add({ from: 'bot', text: errorText(c, perm.code), tone: 'warn' });
      setPhase('idle');
      return;
    }

    let silences = 0;
    while (alive()) {
      setPhase('listening');
      setInterim('');
      let heard;
      try {
        heard = await listen({ lang: LOCALES[lang], cloud: ownerCloud(ownerPin.get() ?? DEFAULT_PIN), silenceMs: 1400, startTimeoutMs: 8000, maxMs: 25000, onInterim: setInterim, onStart: () => cue('listen') });
      } catch (e) {
        if (alive()) add({ from: 'bot', text: errorText(c, e?.code), tone: 'warn' });
        break;
      }
      if (!alive() || heard === null) return; // cancelled
      setInterim('');
      if (!heard.trim()) {
        if (++silences >= 2) break; // nobody is talking: go quiet, tap to ask again
        continue;
      }
      silences = 0;
      const bye = await respond(heard, alive);
      if (bye) break;
    }
    if (alive()) {
      setPhase('idle');
      setInterim('');
    }
  }

  const openPanel = () => {
    setOpen(true);
    converse({ greet: true });
  };
  const closePanel = () => {
    halt();
    orderFlow.current = null;
    purchaseFlow.current = null;
    taskFlow.current = null;
    saleFlow.current = null;
    setupFlow.current = null;
    approvalFocus.current = null;
    setOpen(false);
  };
  const toggleMic = () => (phase === 'idle' ? converse({ greet: false }) : halt());

  /** Typed question or a suggestion chip: answer it, then go back to idle. */
  async function ask(text) {
    const q = text.trim();
    if (!q) return;
    halt();
    const id = run.current;
    setDraft('');
    await respond(q, () => run.current === id);
    if (run.current === id) setPhase('idle');
  }

  const status = c[phase] ?? c.idle;
  const busy = phase !== 'idle';

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={openPanel}
          aria-label={c.title}
          className="fixed bottom-5 right-5 z-30 inline-flex h-14 items-center gap-2 rounded-full bg-neel-700 pl-4 pr-5 text-[15px] font-semibold text-white shadow-lg ring-4 ring-neel-100 transition hover:bg-neel-800 active:scale-95"
        >
          <span className="grid size-8 place-items-center rounded-full bg-kesar-400 text-neel-950">
            <IconMic className="size-5" />
          </span>
          {c.ask}
        </button>
      )}

      {open && (
        <section
          aria-label={c.title}
          className="fixed inset-x-3 bottom-3 z-40 flex max-h-[78dvh] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-[400px]"
        >
          {/* Header */}
          <header className="flex items-center gap-3 bg-gradient-to-r from-neel-800 to-neel-700 px-4 py-3 text-white">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-kesar-400 text-neel-950">
              <IconMic className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{c.title}</p>
              <p className="truncate text-xs text-neel-100">
                {c.subtitle}
                {aiOn && <span className="ml-1.5 rounded bg-kesar-400 px-1 py-px text-[10px] font-bold text-neel-950">AI</span>}
              </p>
            </div>
            <button type="button" onClick={closePanel} aria-label={c.close} className="rounded-md p-1.5 text-neel-100 hover:bg-white/10">
              <IconX className="size-5" />
            </button>
          </header>

          {/* Conversation */}
          <div ref={listRef} className="min-h-40 flex-1 space-y-2 overflow-y-auto bg-slate-50 px-3 py-3">
            {messages.map((m, i) => (
              <p
                key={i}
                className={`max-w-[88%] whitespace-pre-line rounded-2xl px-3 py-2 text-[14px] leading-relaxed ${
                  m.from === 'me'
                    ? 'ml-auto rounded-br-sm bg-neel-700 text-white'
                    : m.tone === 'warn'
                      ? 'rounded-bl-sm border border-kesar-200 bg-kesar-50 text-kesar-900'
                      : 'rounded-bl-sm border border-slate-200 bg-white text-slate-800'
                }`}
              >
                {m.text}
              </p>
            ))}
            {interim && (
              <p className="ml-auto max-w-[88%] rounded-2xl rounded-br-sm border border-dashed border-neel-300 bg-neel-50 px-3 py-2 text-[14px] italic text-neel-800">
                {interim}
              </p>
            )}
            {!messages.some((m) => m.from === 'me') && (
              <div className="pt-1">
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{c.tryAsking}</p>
                <div className="flex flex-wrap gap-1.5">
                  {suggestions(lang).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => ask(s)}
                      className="rounded-full border border-neel-200 bg-white px-2.5 py-1 text-xs font-medium text-neel-800 hover:border-neel-400 hover:bg-neel-50"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Mic + status */}
          <div className="flex items-center gap-3 border-t border-slate-200 px-4 py-3">
            <div className="relative grid place-items-center">
              {phase === 'listening' && <span className="absolute size-14 animate-ping rounded-full bg-kesar-400/40" aria-hidden />}
              <button
                type="button"
                onClick={toggleMic}
                aria-label={busy ? c.stop : c.ask}
                className={`relative grid size-14 place-items-center rounded-full text-white shadow-md transition active:scale-95 ${
                  phase === 'listening'
                    ? 'bg-kesar-500 hover:bg-kesar-600'
                    : phase === 'speaking'
                      ? 'bg-rani-600 hover:bg-rani-700'
                      : 'bg-neel-700 hover:bg-neel-800'
                }`}
              >
                {busy ? (
                  <svg viewBox="0 0 24 24" fill="currentColor" className="size-6" aria-hidden>
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  </svg>
                ) : (
                  <IconMic className="size-7" />
                )}
              </button>
            </div>
            <p className="min-w-0 flex-1 text-sm font-medium text-slate-600" aria-live="polite">
              {status}
            </p>
            {aiVoice && <AiVoiceBadge />}
          </div>

          {/* Type instead */}
          <form
            className="flex gap-2 border-t border-slate-200 px-3 py-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              ask(draft);
            }}
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={c.type}
              className="h-9 min-w-0 flex-1 rounded-md border border-slate-200 px-3 text-sm outline-none focus:border-neel-400 focus:ring-2 focus:ring-neel-100"
            />
            <button
              type="submit"
              disabled={!draft.trim()}
              className="h-9 rounded-md bg-neel-700 px-3 text-sm font-semibold text-white hover:bg-neel-800 disabled:bg-slate-300"
            >
              {c.send}
            </button>
          </form>
        </section>
      )}
    </>
  );
}
