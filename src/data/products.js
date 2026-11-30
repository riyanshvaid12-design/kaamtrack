// Seed products. Each finished product has its OWN ordered stages.
//   code: the design/order number workers say ("डिज़ाइन 7").
//   stage.rate: optional ₹ per GOOD piece for that stage (wages).
//   keywords: extra words a worker might say (Hindi, Hinglish, English).

export const PRODUCTS = [
  {
    id: 'p-saree',
    code: '7',
    name: { hi: 'बनारसी सिल्क साड़ी', en: 'Banarasi Silk Saree' },
    keywords: ['साड़ी', 'साड़ियां', 'saree', 'sari', 'sarees', 'बनारसी', 'banarasi'],
    targetQty: 200,
    stages: [
      { id: 's-weave', name: { hi: 'बुनाई', en: 'Weaving' }, keywords: ['बुनना', 'करघा', 'weaving', 'weave', 'loom', 'bunai', 'bunaai'], rate: 120 },
      { id: 's-grey', name: { hi: 'ग्रे चेकिंग', en: 'Grey checking' }, keywords: ['ग्रे', 'चेकिंग', 'grey', 'gray', 'checking', 'grey checking'], rate: 5 },
      { id: 's-dye', name: { hi: 'रंगाई', en: 'Dyeing' }, keywords: ['रंगायी', 'रंग', 'डाइंग', 'dyeing', 'dying', 'dye', 'rangai'], rate: 25 },
      { id: 's-hand', name: { hi: 'कढ़ाई', en: 'Hand-work' }, keywords: ['हैंडवर्क', 'ज़री', 'जरी', 'embroidery', 'handwork', 'hand work', 'zari', 'kadhai', 'kadhaai'], rate: 60 },
      { id: 's-finish', name: { hi: 'फिनिशिंग', en: 'Finishing' }, keywords: ['फिनिश', 'finishing', 'finish'], rate: 10 },
      { id: 's-qc', name: { hi: 'क्यूसी', en: 'QC' }, keywords: ['qc', 'क्वालिटी', 'quality', 'जाँच', 'जांच', 'kyusi'], rate: 4 },
      { id: 's-pack', name: { hi: 'पैकिंग', en: 'Packing' }, keywords: ['पैक', 'packing', 'pack'], rate: 3 },
    ],
  },
  {
    id: 'p-kurta',
    code: '3',
    name: { hi: 'कॉटन कुर्ता', en: 'Cotton Kurta' },
    keywords: ['कुर्ता', 'कुर्ते', 'कुर्तों', 'kurta', 'kurtas', 'kurti'],
    targetQty: 300,
    stages: [
      { id: 'k-cut', name: { hi: 'कटाई', en: 'Cutting' }, keywords: ['कटिंग', 'कट', 'cutting', 'cut', 'katai'], rate: 3 },
      { id: 'k-stitch', name: { hi: 'सिलाई', en: 'Stitching' }, keywords: ['सिलायी', 'स्टिचिंग', 'stitching', 'stitch', 'sewing', 'silai'], rate: 8 },
      { id: 'k-press', name: { hi: 'प्रेस', en: 'Ironing' }, keywords: ['इस्त्री', 'ironing', 'iron', 'press', 'pressing'], rate: 1.5 },
      { id: 'k-pack', name: { hi: 'पैकिंग', en: 'Packing' }, keywords: ['पैक', 'packing', 'pack'], rate: 1 },
    ],
  },
];

export const BUSINESS = {
  name: 'श्री गणेश टेक्सटाइल्स',
  owner: '',
  description: 'वाराणसी · साड़ी कारखाना',
};

/** Common reasons a piece is rejected — offered as one-tap chips on the keypad. */
export const REJECT_REASONS = [
  { hi: 'टूटी तार', en: 'Broken thread' },
  { hi: 'दाग', en: 'Stain' },
  { hi: 'रंग ख़राब', en: 'Bad colour' },
  { hi: 'छेद', en: 'Hole' },
  { hi: 'नाप ग़लत', en: 'Wrong size' },
];
