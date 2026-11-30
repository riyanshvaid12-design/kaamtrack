// Labels for the owner dashboard overview (kept apart from i18n.js so parallel work doesn't collide).
const HI = {
  greeting: (name) => (name ? `नमस्ते, ${name}` : 'नमस्ते'),
  subtitle: 'आज कारखाने में क्या हुआ — एक नज़र में।',
  live: 'लाइव',
  kOutput: 'आज का उत्पादन',
  kOutputHint: (a, w) => `${a}/${w} कारीगर काम पर`,
  kReady: 'तैयार माल',
  kReadyHint: (p) => `${p} पीस गोदाम में`,
  kSales: 'आज की बिक्री',
  kSalesHint: (q) => `${q} पीस बिके`,
  kWages: 'आज की मज़दूरी',
  kWagesHint: (r) => `${r} पीस रिजेक्ट`,
  kAlerts: 'ध्यान दें',
  kAlertsHint: (n) => (n ? `${n} बातें देखनी हैं` : 'सब ठीक है'),
  pipeTitle: 'माल कहाँ रुका है',
  pipeDesc: 'हर स्टेज पर कितने पीस इंतज़ार में हैं। नारंगी = सबसे ज़्यादा भीड़।',
  notStarted: 'शुरू नहीं',
  waiting: 'बाकी',
  done: 'हुए',
  finished: 'तैयार',
  inGodown: 'गोदाम में कुल',
  inGodownHint: 'पहले का स्टॉक + बने हुए − बिके हुए = अभी बेचने लायक माल',
  neck: 'रुकावट',
  ordersTitle: 'ऑर्डर की प्रगति',
  ordersDesc: 'बना + डिलीवर हुआ, ऑर्डर की मात्रा में से।',
  due: 'तारीख़',
  overdue: 'देर',
  noOrders: 'अभी कोई ऑर्डर नहीं।',
  alertsTitle: 'ध्यान दें',
  allGood: 'कोई समस्या नहीं — सब ठीक चल रहा है।',
  outOfStock: (p) => `${p}: तैयार माल ख़त्म`,
  overdueOrder: (no, c) => `ऑर्डर ${no} (${c}) की तारीख़ निकल गई`,
  behind: 'पीछे',
  daysShort: (d) => `${d} दिन`,
  behindOrder: (no, c, days, left) =>
    days ? `ऑर्डर ${no} (${c}) इस रफ़्तार से ${days} दिन पीछे चल रहा है (${left} दिन बचे)` : `ऑर्डर ${no} (${c}): ${left} दिन बचे, पर पिछले हफ़्ते कोई पीस तैयार नहीं हुआ`,
  feedTitle: 'आवाज़ से आई एंट्री',
  feedDesc: 'कारीगर जो बोलते हैं, वो यहाँ तुरंत दिखता है।',
  feedEmpty: 'अभी कोई एंट्री नहीं। कारीगर फ़ोन पर बोलेंगे तो यहाँ दिखेगा।',
  said: 'बोला',
  work: (g, r, stage, product) => `${stage} · ${product}: ${g} पीस${r ? `, ${r} रिजेक्ट` : ''}`,
  receive: (got, short, stage) => `${stage}: ${got} पीस मिले${short ? ` — ${short} कम!` : ''}`,
  sale: (q, product, amt, party) => `बिक्री: ${q} ${product} · ${amt}${party ? ` · ${party}` : ''}`,
  reversal: 'पिछली एंट्री रद्द की',
  cancelled: 'रद्द',
  ago: (m) => (m < 1 ? 'अभी' : m < 60 ? `${m} मिनट पहले` : m < 1440 ? `${Math.floor(m / 60)} घंटे पहले` : `${Math.floor(m / 1440)} दिन पहले`),
  checkTitle: 'जाँचें',
  checkDesc: 'कारीगर ने चेतावनी के बाद भी पक्की की — एक बार देख लें।',
  flagReason: (f) =>
    f?.code === 'unusual-count'
      ? `आम तौर से ज़्यादा${f.usual ? ` (आम तौर पर ~${f.usual})` : ''}`
      : f?.code === 'many-rejects'
        ? 'बहुत ज़्यादा रिजेक्ट'
        : f?.code === 'duplicate'
          ? 'शायद दोबारा बोली गई एंट्री'
          : 'जाँच ज़रूरी',
  detailTitle: 'पूरा हिसाब (शीट)',
};

const EN = {
  greeting: (name) => (name ? `Hello, ${name}` : 'Hello'),
  subtitle: 'What happened in the factory today, at a glance.',
  live: 'Live',
  kOutput: "Today's output",
  kOutputHint: (a, w) => `${a}/${w} workers active`,
  kReady: 'Ready stock',
  kReadyHint: (p) => `${p} pieces in godown`,
  kSales: "Today's sales",
  kSalesHint: (q) => `${q} pieces sold`,
  kWages: 'Wages earned today',
  kWagesHint: (r) => `${r} pieces rejected`,
  kAlerts: 'Needs attention',
  kAlertsHint: (n) => (n ? `${n} things to check` : 'All clear'),
  pipeTitle: 'Where work is waiting',
  pipeDesc: 'Pieces waiting at each stage. Saffron = the biggest pile-up.',
  notStarted: 'Not started',
  waiting: 'waiting',
  done: 'done',
  finished: 'Finished',
  inGodown: 'Total in godown',
  inGodownHint: 'Opening stock + finished − sold = stock you can sell now',
  neck: 'Bottleneck',
  ordersTitle: 'Order progress',
  ordersDesc: 'Made + delivered, out of the order quantity.',
  due: 'Due',
  overdue: 'Overdue',
  noOrders: 'No orders yet.',
  alertsTitle: 'Needs attention',
  allGood: 'No problems. Everything is on track.',
  outOfStock: (p) => `${p}: no ready stock left`,
  overdueOrder: (no, c) => `Order ${no} (${c}) is past its due date`,
  behind: 'Behind',
  daysShort: (d) => `${d}d`,
  behindOrder: (no, c, days, left) =>
    days ? `Order ${no} (${c}) is ${days} day${days === 1 ? '' : 's'} behind at this pace (${left} day${left === 1 ? '' : 's'} left)` : `Order ${no} (${c}): ${left} day${left === 1 ? '' : 's'} left, but nothing was finished last week`,
  feedTitle: 'Live voice entries',
  feedDesc: 'What workers say on their phones shows up here instantly.',
  feedEmpty: 'No entries yet. They appear here as workers speak.',
  said: 'said',
  work: (g, r, stage, product) => `${stage} · ${product}: ${g} pieces${r ? `, ${r} rejected` : ''}`,
  receive: (got, short, stage) => `${stage}: received ${got}${short ? `, ${short} short!` : ''}`,
  sale: (q, product, amt, party) => `Sale: ${q} ${product} · ${amt}${party ? ` · ${party}` : ''}`,
  reversal: 'Cancelled the last entry',
  cancelled: 'cancelled',
  ago: (m) => (m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`),
  checkTitle: 'To check',
  checkDesc: 'Workers confirmed these despite a warning. Worth a quick look.',
  flagReason: (f) =>
    f?.code === 'unusual-count'
      ? `More than usual${f.usual ? ` (usually ~${f.usual})` : ''}`
      : f?.code === 'many-rejects'
        ? 'Many rejected pieces'
        : f?.code === 'duplicate'
          ? 'Possible duplicate entry'
          : 'Needs a check',
  detailTitle: 'Full sheets',
};

export const dashStrings = (lang) => (lang === 'en' ? EN : HI);
