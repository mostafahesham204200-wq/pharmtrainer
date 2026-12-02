// @ts-check
import { readZip } from './zipCodec.js';

function colLettersToIndex(letters) {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) idx = idx * 26 + (letters.charCodeAt(i) - 64);
  return idx - 1;
}

export async function parseXlsx(buffer) {
  const entries = await readZip(buffer);
  const dec = new TextDecoder('utf-8');
  const parser = new DOMParser();

  const sharedStrings = [];
  const ssBytes = entries.get('xl/sharedStrings.xml');
  if (ssBytes) {
    const ssDoc = parser.parseFromString(dec.decode(ssBytes), 'application/xml');
    ssDoc.querySelectorAll('si').forEach((si) => {
      const text = Array.from(si.querySelectorAll('t')).map((t) => t.textContent || '').join('');
      sharedStrings.push(text);
    });
  }

  let sheetBytes = entries.get('xl/worksheets/sheet1.xml');
  if (!sheetBytes) {
    for (const [k, v] of entries) {
      if (k.startsWith('xl/worksheets/sheet') && k.endsWith('.xml')) { sheetBytes = v; break; }
    }
  }
  if (!sheetBytes) throw new Error('لم يتم العثور على ورقة بيانات داخل ملف الإكسيل.');

  const doc = parser.parseFromString(dec.decode(sheetBytes), 'application/xml');
  const rawRows = [];
  doc.querySelectorAll('sheetData > row').forEach((rowEl) => {
    const rowArr = [];
    rowEl.querySelectorAll('c').forEach((cEl) => {
      const ref = cEl.getAttribute('r') || '';
      const match = ref.match(/^([A-Z]+)/);
      const colIdx = match ? colLettersToIndex(match[1]) : rowArr.length;
      const type = cEl.getAttribute('t');
      let val = '';
      if (type === 's') {
        const sIdx = Number(cEl.querySelector('v')?.textContent || '-1');
        val = sharedStrings[sIdx] ?? '';
      } else if (type === 'inlineStr') {
        val = cEl.querySelector('is t')?.textContent || '';
      } else {
        val = cEl.querySelector('v')?.textContent || '';
      }
      rowArr[colIdx] = val;
    });
    if (rowArr.some((x) => x != null && String(x).trim() !== '')) rawRows.push(rowArr);
  });

  if (rawRows.length < 2) return [];
  const headers = rawRows[0].map((h) => String(h || '').trim());
  return rawRows.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, i) => { if (h) obj[h] = r[i] != null ? String(r[i]) : ''; });
    return obj;
  });
}

export function parseCsv(text) {
  const rows = [];
  let row = [], cur = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cur);
        if (row.some((c) => c.trim() !== '')) rows.push(row);
        row = []; cur = '';
      } else cur += ch;
    }
  }
  row.push(cur);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim());
  return rows.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, i) => { if (h) obj[h] = r[i] ?? ''; });
    return obj;
  });
}
