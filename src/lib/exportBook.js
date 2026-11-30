// The owner's whole business as ONE Excel workbook, one tab per sheet (the plan's B16):
// Orders, Production, Stock, Sales, Purchases, Raw material, Wages, Quality, Audit.
// Pure: rebuilt from the ledger + the owner's sheets. server/xlsx.js turns it into a .xlsx file.
import { localName } from './i18n.js';
import { dateOf, orderStatuses, periodOf, purchaseRows, rangeStart, rawMaterials, readyStock, salesIn, wageSheet } from './business.js';
import { effectiveEvents } from './validate.js';
import { qualityReport, stuckLots } from './quality.js';
import { auditChecks } from './auditChecks.js';

const hhmm = (ts) => {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** [{ name, rows }] — row 0 is the header. */
export function exportBook(state, preset = 'month', lang = 'hi', now = new Date()) {
  const en = lang === 'en';
  const L = (hi, e) => (en ? e : hi);
  const products = new Map((state.products ?? []).map((p) => [p.id, p]));
  const workers = new Map((state.workers ?? []).map((w) => [w.id, w]));
  const pName = (id) => localName(products.get(id), lang) || id || '';
  const sName = (pid, sid) => localName(products.get(pid)?.stages?.find((s) => s.id === sid), lang) || sid || '';
  const wName = (id, snap) => localName(workers.get(id), lang) || snap?.[lang] || snap?.hi || snap?.en || (id === 0 ? L('मालिक', 'Owner') : `#${id}`);
  const from = preset === 'all' ? 0 : rangeStart(preset === 'all' ? 'month' : preset, now);
  const { from: fromDay, to: toDay } = periodOf(preset, now);
  const sheets = [];

  sheets.push({
    name: L('ऑर्डर', 'Orders'),
    rows: [
      [L('ऑर्डर', 'Order'), L('ग्राहक', 'Customer'), L('प्रोडक्ट', 'Product'), L('मात्रा', 'Qty'), L('बने', 'Made'), L('डिलीवर', 'Delivered'), L('तारीख़', 'Due'), L('हालत', 'Status'), L('देर', 'Late')],
      ...orderStatuses(state, lang).map((o) => [o.number, o.customer, o.product, o.qty, o.made, o.delivered, o.due, o.status, o.overdue ? L('हाँ', 'yes') : '']),
    ],
  });

  const work = effectiveEvents(state.ledger ?? []).filter((e) => (e.type === 'work' || e.type === 'receive') && e.ts >= from);
  sheets.push({
    name: L('उत्पादन', 'Production'),
    rows: [
      [L('तारीख़', 'Date'), L('समय', 'Time'), L('कारीगर', 'Worker'), L('प्रोडक्ट', 'Product'), L('स्टेज', 'Stage'), L('किस्म', 'Kind'), L('सही', 'Good'), L('ख़राब', 'Rejected'), L('वजह', 'Reason'), L('मिले', 'Received'), L('कम मिले', 'Short'), L('जो बोला', 'What was said')],
      ...work.map((e) => [
        dateOf(e.ts),
        hhmm(e.ts),
        wName(e.workerId, e.workerName),
        pName(e.productId),
        sName(e.productId, e.stageId),
        e.type === 'work' ? L('काम', 'work') : L('हैंडओवर', 'handover'),
        e.type === 'work' ? Number(e.good) || 0 : '',
        e.type === 'work' ? Number(e.rejected) || 0 : '',
        e.reason ?? '',
        e.type === 'receive' ? Number(e.received) || 0 : '',
        e.type === 'receive' ? Number(e.shortfall) || 0 : '',
        e.raw ?? '',
      ]),
    ],
  });

  sheets.push({
    name: L('स्टॉक', 'Stock'),
    rows: [
      [L('प्रोडक्ट', 'Product'), L('डिज़ाइन', 'Design'), L('पुराना', 'Opening'), L('बने', 'Finished'), L('बिके', 'Sold'), L('तैयार', 'Ready'), L('दाम', 'Price'), L('कीमत', 'Value')],
      ...readyStock(state).map((r) => [localName(r.product, lang), r.code, r.opening, r.finished, r.sold, r.ready, r.price, r.ready * (Number(r.price) || 0)]),
    ],
  });

  const sales = salesIn(state, preset, now);
  sheets.push({
    name: L('बिक्री', 'Sales'),
    rows: [
      [L('तारीख़', 'Date'), L('ग्राहक', 'Customer'), L('प्रोडक्ट', 'Product'), L('मात्रा', 'Qty'), L('दाम', 'Rate'), L('रकम', 'Amount'), L('कैसे', 'Source')],
      ...sales.map((s) => [s.date, s.party, pName(s.productId), s.qty, s.rate, s.amount, s.source === 'voice' ? L('आवाज़', 'voice') : L('शीट', 'sheet')]),
      [L('कुल', 'Total'), '', '', sales.reduce((n, s) => n + s.qty, 0), '', sales.reduce((n, s) => n + s.amount, 0), ''],
    ],
  });

  const buys = purchaseRows(state).filter((r) => !fromDay || !r.date || (r.date >= fromDay && r.date <= toDay) || preset === 'all');
  sheets.push({
    name: L('ख़रीद', 'Purchases'),
    rows: [
      [L('तारीख़', 'Date'), L('सप्लायर', 'Supplier'), L('आइटम', 'Item'), L('मात्रा', 'Qty'), L('यूनिट', 'Unit'), L('दाम', 'Rate'), L('रकम', 'Amount'), L('बिल', 'Bill')],
      ...buys.map((r) => [r.date ?? '', r.party ?? '', r.item, r.qty, r.unit, r.rate || '', r.amount || '', r.bill ?? '']),
      [L('कुल', 'Total'), '', '', '', '', '', buys.reduce((n, r) => n + (r.amount || 0), 0), ''],
    ],
  });

  sheets.push({
    name: L('कच्चा माल', 'Raw material'),
    rows: [[L('आइटम', 'Item'), L('यूनिट', 'Unit'), L('ख़रीदा', 'Bought'), L('लगा', 'Used'), L('बचा', 'Left'), L('रकम', 'Amount')], ...rawMaterials(state).map((r) => [r.item, r.unit, r.qty, r.used, r.left, r.amount])],
  });

  const wages = wageSheet(state, preset === 'all' ? 'month' : preset, lang, now);
  const status = { draft: L('ड्राफ़्ट', 'Draft'), approved: L('मंज़ूर', 'Approved'), paid: L('भुगतान हो गया', 'Paid'), changed: L('बदला', 'Changed') };
  sheets.push({
    name: L('मज़दूरी', 'Wages'),
    rows: [
      [L('आईडी', 'ID'), L('कारीगर', 'Worker'), L('सही पीस', 'Good pieces'), L('ख़राब', 'Rejected'), L('मज़दूरी', 'Wages'), L('हालत', 'Status'), `${wages.from} – ${wages.to}`],
      ...wages.rows.map((r) => [r.workerId, r.worker, r.pieces, r.rejected, r.amount, status[r.status] ?? r.status, '']),
      ['', L('कुल', 'Total'), wages.rows.reduce((n, r) => n + r.pieces, 0), wages.rows.reduce((n, r) => n + r.rejected, 0), wages.rows.reduce((n, r) => n + r.amount, 0), '', ''],
    ],
  });

  const q = qualityReport(state, { from, lang });
  sheets.push({
    name: L('क्वालिटी', 'Quality'),
    rows: [
      [L('किसका', 'Of'), L('नाम', 'Name'), L('सही', 'Good'), L('ख़राब', 'Rejected'), L('ख़राब %', 'Reject %')],
      [L('कुल', 'Total'), '', q.good, q.rejected, q.pct],
      ...q.byStage.map((s) => [L('स्टेज', 'Stage'), `${s.stage} (${s.product})`, s.good, s.rejected, s.pct]),
      ...q.byWorker.map((w) => [L('कारीगर', 'Worker'), w.worker, w.good, w.rejected, w.pct]),
      ...q.reasons.map((r) => [L('वजह', 'Reason'), r.reason, '', r.n, r.share]),
      ...stuckLots(state, now, { lang }).map((l) => [L('अटका लॉट', 'Stuck lot'), `${l.product} · ${l.stage}`, '', l.waiting, `${l.days} ${L('दिन', 'days')}`]),
    ],
  });

  sheets.push({
    name: L('ऑडिट', 'Audit'),
    rows: [[L('जाँच', 'Check'), L('नतीजा', 'Result'), L('हिसाब', 'Detail')], ...auditChecks(state, lang).map((c) => [c.group, c.tone === 'ok' ? '✓' : '✗', c.text])],
  });
  return sheets;
}
