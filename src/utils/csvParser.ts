import * as XLSX from 'xlsx';
import { KLineBar, TradeRecord } from '../types/trading';

export interface ParsedTableResult {
  headers: string[];
  rows: string[][];
  suggestedMapping: ColumnMapping;
  format: 'csv' | 'tsv' | 'space' | 'json' | 'excel' | 'html';
}

export interface ColumnMapping {
  date: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number; // optional (-1 if absent)
  amount: number; // optional (-1 if absent)
}

export type DecodedBufferResult =
  | { kind: 'excel' }
  | { kind: 'text'; text: string; encoding: string };

function normalizeFullWidth(s: string): string {
  return s
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\u2212/g, '-');
}

function cleanCellText(raw: string | undefined | null): string {
  if (raw === undefined || raw === null) return '';
  let s = normalizeFullWidth(String(raw)).replace(/^\uFEFF/, '').trim();
  // Unwrap Excel formula text exports like ="2019-05-06,一", ="0.122", or =2019-05-06,一 (after CSV quote stripping)
  const formulaMatch = s.match(/^="([\s\S]*)"$/);
  if (formulaMatch) {
    s = formulaMatch[1].trim();
  } else if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    s = s.slice(1, -1).replace(/""/g, '"').trim();
  } else if (/^=(?:[\d+\-]|(?:\s*$))/.test(s)) {
    s = s.slice(1).trim();
  }
  return s;
}

function normalizeHeader(h: string): string {
  return cleanCellText(h)
    .toLowerCase()
    .replace(/[\s_\-()（）"'%]/g, '');
}

function findHeaderIndex(headers: string[], aliases: string[]): number {
  const normalized = headers.map(normalizeHeader);
  for (const alias of aliases) {
    const exact = normalized.indexOf(alias);
    if (exact !== -1) return exact;
  }
  for (const alias of aliases) {
    const partial = normalized.findIndex((h) => h.includes(alias));
    if (partial !== -1) return partial;
  }
  return -1;
}

export function suggestColumnMapping(headers: string[]): ColumnMapping {
  return {
    date: findHeaderIndex(headers, [
      'date',
      'time',
      'tradedate',
      'datetime',
      '日期',
      '时间',
      '交易日期',
      '交易时间',
    ]),
    open: findHeaderIndex(headers, ['open', 'openprice', '开盘', '开盘价', '今开']),
    high: findHeaderIndex(headers, ['high', 'highprice', '最高', '最高价']),
    low: findHeaderIndex(headers, ['low', 'lowprice', '最低', '最低价']),
    close: findHeaderIndex(headers, ['close', 'closeprice', '收盘', '收盘价']),
    volume: findHeaderIndex(headers, [
      'volume',
      'vol',
      '成交量',
      '总手',
      '成交手',
      '成交股数',
      '手数',
      '总量',
    ]),
    amount: findHeaderIndex(headers, ['amount', 'turnover', '成交额', '金额', '总金额', '成交金额']),
  };
}

function scoreHeaderRow(cols: string[]): number {
  const m = suggestColumnMapping(cols);
  return (
    (m.date >= 0 ? 2 : 0) +
    (m.open >= 0 ? 1 : 0) +
    (m.high >= 0 ? 1 : 0) +
    (m.low >= 0 ? 1 : 0) +
    (m.close >= 0 ? 2 : 0) +
    (m.volume >= 0 ? 1 : 0)
  );
}

type DelimiterKind = '\t' | ',' | ';' | 'whitespace';

function detectDelimiter(line: string): DelimiterKind {
  const tabs = (line.match(/\t/g) ?? []).length;
  const commas = (line.match(/,/g) ?? []).length;
  const semis = (line.match(/;/g) ?? []).length;
  // Prioritize tabs even when cells contain thousands-separator commas (e.g. "184,843") or date+weekday ("2019-05-06,一")
  if (tabs >= 3) return '\t';
  if (commas >= 3 && commas >= semis) return ',';
  if (semis >= 3) return ';';
  const spaceCols = line.trim().split(/\s+/).length;
  if (spaceCols >= 4) return 'whitespace';
  if (tabs > 0 && tabs >= semis) return '\t';
  if (semis > commas) return ';';
  return ',';
}

function splitDelimitedLine(line: string, delimiter: DelimiterKind): string[] {
  if (delimiter === 'whitespace') {
    return normalizeFullWidth(line)
      .trim()
      .split(/\s+/)
      .map(cleanCellText)
      .filter((c) => c.length > 0);
  }
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cleanCellText(current));
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(cleanCellText(current));
  return cells;
}

const DATE_ONLY_RE = /^(\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?|\d{8})$/;
const TIME_ONLY_RE = /^\d{1,2}:\d{2}(?::\d{2})?$/;
const WEEKDAY_ONLY_RE = /^(星期|周)?[一二三四五六日天]$/;

/**
 * Repair row alignment when a single timestamp/date cell gets split into two tokens:
 * - Space-aligned intraday exports (e.g. "2026/02/24 09:45" split into "2026/02/24" + "09:45")
 * - Unquoted comma-delimited date+weekday exports (e.g. "2019-05-06,一")
 */
function repairRowAlignment(
  cells: string[],
  headerCount: number,
  allowWeekdayMerge: boolean
): string[] {
  if (cells.length <= headerCount) return cells;
  const merged: string[] = [];
  for (let i = 0; i < cells.length; i++) {
    const canMergeMore = merged.length + (cells.length - i) > headerCount;
    if (i + 1 < cells.length && canMergeMore && DATE_ONLY_RE.test(cells[i])) {
      if (TIME_ONLY_RE.test(cells[i + 1])) {
        merged.push(`${cells[i]} ${cells[i + 1]}`);
        i += 1;
        continue;
      }
      if (allowWeekdayMerge && WEEKDAY_ONLY_RE.test(cells[i + 1])) {
        merged.push(`${cells[i]},${cells[i + 1]}`);
        i += 1;
        continue;
      }
    }
    merged.push(cells[i]);
  }
  return merged;
}

function finalizeTableFromMatrix(
  matrix: string[][],
  format: ParsedTableResult['format']
): ParsedTableResult {
  const cleanedMatrix = matrix
    .map((row) => row.map(cleanCellText))
    .filter((row) => row.some((c) => c.length > 0));

  if (cleanedMatrix.length < 2) {
    throw new Error('至少需要包含表头行和一行 K 线数据。');
  }

  let headerRowIdx = 0;
  let bestScore = -1;
  const scanLimit = Math.min(25, cleanedMatrix.length - 1);
  for (let i = 0; i < scanLimit; i++) {
    const row = cleanedMatrix[i];
    if (row.filter(Boolean).length < 4) continue;
    const score = scoreHeaderRow(row);
    if (score > bestScore) {
      bestScore = score;
      headerRowIdx = i;
    }
  }

  const headers = [...cleanedMatrix[headerRowIdx]];
  while (headers.length > 0 && headers[headers.length - 1] === '') {
    headers.pop();
  }

  const rows = cleanedMatrix
    .slice(headerRowIdx + 1)
    .map((row) => row.slice(0, headers.length))
    .filter((row) => row.filter(Boolean).length >= 4);

  if (rows.length === 0) {
    throw new Error('未在表头下方检测到有效的 K 线数据行。');
  }

  return {
    headers,
    rows,
    suggestedMapping: suggestColumnMapping(headers),
    format,
  };
}

/**
 * Decode an uploaded market data file buffer, handling:
 * - Binary Excel (.xls BIFF8 / .xlsx ZIP)
 * - UTF-16LE / UTF-16BE (with or without BOM, common in older Tonghuashun exports)
 * - UTF-8 (with or without BOM)
 * - GB18030 / GBK / GB2312 (common in Chinese Windows trading software)
 */
export function decodeMarketBuffer(buffer: ArrayBuffer): DecodedBufferResult {
  const bytes = new Uint8Array(buffer);

  // OLE2 Compound Document (.xls binary BIFF8)
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    return { kind: 'excel' };
  }

  // ZIP-based Office Open XML (.xlsx / .xlsm)
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  ) {
    return { kind: 'excel' };
  }

  // Explicit BOM detection
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { kind: 'text', text: new TextDecoder('utf-8').decode(buffer), encoding: 'utf-8' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { kind: 'text', text: new TextDecoder('utf-16le').decode(buffer), encoding: 'utf-16le' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { kind: 'text', text: new TextDecoder('utf-16be').decode(buffer), encoding: 'utf-16be' };
  }

  // Heuristic UTF-16 without BOM: check null-byte ratio on even vs odd positions
  const sampleLen = Math.min(bytes.length, 512);
  if (sampleLen >= 16) {
    let evenNulls = 0;
    let oddNulls = 0;
    const pairs = Math.floor(sampleLen / 2);
    for (let i = 0; i < pairs; i++) {
      if (bytes[i * 2] === 0) evenNulls += 1;
      if (bytes[i * 2 + 1] === 0) oddNulls += 1;
    }
    const evenRatio = evenNulls / pairs;
    const oddRatio = oddNulls / pairs;
    if (oddRatio >= 0.18 && evenRatio < 0.04) {
      return { kind: 'text', text: new TextDecoder('utf-16le').decode(buffer), encoding: 'utf-16le' };
    }
    if (evenRatio >= 0.18 && oddRatio < 0.04) {
      return { kind: 'text', text: new TextDecoder('utf-16be').decode(buffer), encoding: 'utf-16be' };
    }
  }

  // Strict UTF-8 first, fallback to GB18030 (covers GBK / GB2312)
  try {
    const utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return { kind: 'text', text: utf8Text, encoding: 'utf-8' };
  } catch {
    try {
      const gbkText = new TextDecoder('gb18030').decode(buffer);
      return { kind: 'text', text: gbkText, encoding: 'gb18030' };
    } catch {
      return {
        kind: 'text',
        text: new TextDecoder('utf-8', { fatal: false }).decode(buffer),
        encoding: 'utf-8',
      };
    }
  }
}

/**
 * Parse binary Excel (.xls / .xlsx) buffers using SheetJS.
 * Picks the sheet with the most rows or the best header match.
 */
export function parseExcelBuffer(buffer: ArrayBuffer): ParsedTableResult {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    throw new Error('Excel 文件中未找到任何工作表。');
  }

  let bestMatrix: string[][] = [];
  let bestScore = -1;

  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: '',
    });
    const matrix = rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '')) : []));
    const nonEmpty = matrix.filter((r) => r.some((c) => c.trim().length > 0));
    if (nonEmpty.length < 2) continue;
    let sheetScore = 0;
    for (let i = 0; i < Math.min(15, nonEmpty.length); i++) {
      sheetScore = Math.max(sheetScore, scoreHeaderRow(nonEmpty[i]));
    }
    const weighted = sheetScore * 10000 + nonEmpty.length;
    if (weighted > bestScore) {
      bestScore = weighted;
      bestMatrix = nonEmpty;
    }
  }

  if (bestMatrix.length < 2) {
    throw new Error('Excel 工作表中未检测到有效的 K 线表格数据。');
  }

  return finalizeTableFromMatrix(bestMatrix, 'excel');
}

function parseHtmlTableData(html: string): ParsedTableResult {
  if (typeof DOMParser === 'undefined') {
    throw new Error('当前环境不支持解析 HTML 表格。');
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const tables = Array.from(doc.querySelectorAll('table'));
  if (tables.length === 0) {
    throw new Error('HTML 文件中未找到 <table> 表格。');
  }

  let bestMatrix: string[][] = [];
  let bestWeight = -1;
  for (const table of tables) {
    const trs = Array.from(table.querySelectorAll('tr'));
    const matrix = trs.map((tr) =>
      Array.from(tr.querySelectorAll('th,td')).map((cell) => cell.textContent ?? '')
    );
    const nonEmpty = matrix.filter((r) => r.some((c) => c.trim().length > 0));
    if (nonEmpty.length < 2) continue;
    let headerScore = 0;
    for (let i = 0; i < Math.min(15, nonEmpty.length); i++) {
      headerScore = Math.max(headerScore, scoreHeaderRow(nonEmpty[i]));
    }
    const weight = headerScore * 10000 + nonEmpty.length;
    if (weight > bestWeight) {
      bestWeight = weight;
      bestMatrix = nonEmpty;
    }
  }

  if (bestMatrix.length < 2) {
    throw new Error('HTML 表格中未检测到有效的 K 线数据。');
  }

  return finalizeTableFromMatrix(bestMatrix, 'html');
}

export function parseRawMarketData(raw: string): ParsedTableResult {
  const trimmed = normalizeFullWidth(raw.replace(/^\uFEFF/, '')).trim();
  if (!trimmed) {
    throw new Error('输入内容为空，请粘贴数据或选择文件。');
  }

  // XML Spreadsheet 2003 (.xls exported as XML by some Windows trading apps)
  if (/^<\?xml[\s\S]*<Workbook/i.test(trimmed) || /^<Workbook\b/i.test(trimmed)) {
    const wb = XLSX.read(trimmed, { type: 'string', cellDates: false });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(firstSheet, {
      header: 1,
      raw: false,
      defval: '',
    });
    const matrix = rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '')) : []));
    return finalizeTableFromMatrix(matrix, 'excel');
  }

  // HTML table saved with .xls / .html extension
  if (/<table\b/i.test(trimmed) && /<tr\b/i.test(trimmed)) {
    return parseHtmlTableData(trimmed);
  }

  // JSON
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    let arr: Record<string, unknown>[] = [];
    if (Array.isArray(parsed)) {
      arr = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const candidate =
        parsed.data ?? parsed.bars ?? parsed.klines ?? parsed.rows ?? parsed.items;
      if (Array.isArray(candidate)) {
        arr = candidate;
      } else {
        throw new Error('JSON 格式需要是对象数组，或包含 data / bars / klines 数组字段。');
      }
    }
    if (arr.length === 0) {
      throw new Error('JSON 数组为空。');
    }
    const headers = Object.keys(arr[0] as Record<string, unknown>);
    const rows = arr.map((item) =>
      headers.map((h) => String((item as Record<string, unknown>)[h] ?? ''))
    );
    return {
      headers,
      rows,
      suggestedMapping: suggestColumnMapping(headers),
      format: 'json',
    };
  }

  // Parse CSV / TSV / Fixed-width space-aligned text (e.g., 新旧版同花顺 / 通达信)
  const lines = trimmed
    .split(/\r\n|\r|\n/)
    .map((l) => l.replace(/^\uFEFF/, '').trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  if (lines.length < 2) {
    throw new Error('至少需要包含表头行和一行 K 线数据。');
  }

  // Locate header row within the first 25 lines (skips title/summary banners)
  let headerLineIdx = 0;
  let bestScore = -1;
  let bestDelimiter: DelimiterKind = detectDelimiter(lines[0]);
  const scanLimit = Math.min(25, lines.length - 1);

  for (let i = 0; i < scanLimit; i++) {
    const delim = detectDelimiter(lines[i]);
    const cols = splitDelimitedLine(lines[i], delim);
    if (cols.length < 4) continue;
    const score = scoreHeaderRow(cols);
    if (score > bestScore) {
      bestScore = score;
      headerLineIdx = i;
      bestDelimiter = delim;
    }
  }

  // If the header itself had no tabs/commas/semis, double-check whether data rows are tab-delimited
  if (bestDelimiter === 'whitespace' && headerLineIdx + 1 < lines.length) {
    const sampleDataTabs = (lines[headerLineIdx + 1].match(/\t/g) ?? []).length;
    if (sampleDataTabs >= 3 && (lines[headerLineIdx].match(/\t/g) ?? []).length >= 3) {
      bestDelimiter = '\t';
    }
  }

  const headers = splitDelimitedLine(lines[headerLineIdx], bestDelimiter);
  while (headers.length > 0 && headers[headers.length - 1] === '') {
    headers.pop();
  }

  const rows = lines
    .slice(headerLineIdx + 1)
    .map((line) => {
      const cells = splitDelimitedLine(line, bestDelimiter);
      const aligned = repairRowAlignment(cells, headers.length, bestDelimiter === ',');
      return aligned.slice(0, headers.length);
    })
    .filter((cells) => cells.filter(Boolean).length >= 4);

  if (rows.length === 0) {
    throw new Error('未在表头下方检测到有效的 K 线数据行。');
  }

  const format: ParsedTableResult['format'] =
    bestDelimiter === 'whitespace'
      ? 'space'
      : bestDelimiter === '\t'
      ? 'tsv'
      : 'csv';

  return {
    headers,
    rows,
    suggestedMapping: suggestColumnMapping(headers),
    format,
  };
}

function formatTimeSuffix(h: string, mi: string, sec?: string): string {
  const hh = h.padStart(2, '0');
  const mm = mi.padStart(2, '0');
  if (sec && sec !== '00' && sec !== '0') {
    return ` ${hh}:${mm}:${sec.padStart(2, '0')}`;
  }
  return ` ${hh}:${mm}`;
}

function excelSerialToDateString(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 20000 || serial > 80000) return null;
  const epoch = Date.UTC(1899, 11, 30);
  const totalMinutes = Math.round(serial * 1440);
  const dt = new Date(epoch + totalMinutes * 60000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  const hh = dt.getUTCHours();
  const mm = dt.getUTCMinutes();
  if (hh !== 0 || mm !== 0) {
    return `${y}-${m}-${d} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }
  return `${y}-${m}-${d}`;
}

export function normalizeDateString(raw: string): string | null {
  const s = cleanCellText(raw).replace(/[年月]/g, '-').replace(/日/g, '');
  if (!s) return null;

  // Handle compact YYYYMMDDHHmm[ss] (e.g. 202602240945)
  const compactDt = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?$/);
  if (compactDt) {
    return `${compactDt[1]}-${compactDt[2]}-${compactDt[3]}${formatTimeSuffix(
      compactDt[4],
      compactDt[5],
      compactDt[6]
    )}`;
  }

  // Handle YYYYMMDD (optionally followed by HH:mm[:ss] or ",一" / weekday)
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:$|[,\s(（\-])/);
  if (compact) {
    const timePart =
      compact[4] !== undefined && compact[5] !== undefined
        ? formatTimeSuffix(compact[4], compact[5], compact[6])
        : '';
    return `${compact[1]}-${compact[2]}-${compact[3]}${timePart}`;
  }

  // Handle YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD (optionally with HH:mm[:ss] or ",一", "(五)", " 星期一")
  const normalized = s.replace(/\//g, '-').replace(/\./g, '-');
  const m = normalized.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:$|[,\s(（\-]|[一二三四五六日天周星])/
  );
  if (m) {
    const y = m[1];
    const mo = m[2].padStart(2, '0');
    const d = m[3].padStart(2, '0');
    const timePart =
      m[4] !== undefined && m[5] !== undefined
        ? formatTimeSuffix(m[4], m[5], m[6])
        : '';
    return `${y}-${mo}-${d}${timePart}`;
  }

  // Handle numeric Excel serial dates (e.g. 43591 -> 2019-05-06, 46077.40625 -> 2026-02-24 09:45)
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    return excelSerialToDateString(Number(s));
  }

  return null;
}

export function parseNumericCell(val: string | undefined): number {
  if (!val) return NaN;
  let cleaned = cleanCellText(val)
    .replace(/,/g, '')
    .replace(/\s+/g, '')
    .replace(/%$/, '')
    .replace(/(手|股|元)$/, '');

  if (!cleaned || cleaned === '--' || cleaned === '-' || cleaned === 'N/A' || cleaned === 'null') {
    return NaN;
  }
  if (cleaned.endsWith('亿')) {
    const n = Number(cleaned.slice(0, -1));
    return Number.isFinite(n) ? n * 1e8 : NaN;
  }
  if (cleaned.endsWith('万')) {
    const n = Number(cleaned.slice(0, -1));
    return Number.isFinite(n) ? n * 1e4 : NaN;
  }
  return Number(cleaned);
}

export function buildBarsFromTable(
  rows: string[][],
  mapping: ColumnMapping
): { bars: KLineBar[]; skippedCount: number } {
  if (
    mapping.date < 0 ||
    mapping.open < 0 ||
    mapping.high < 0 ||
    mapping.low < 0 ||
    mapping.close < 0
  ) {
    throw new Error('请先映射必填列：日期、开盘、最高、最低、收盘。');
  }

  const bars: KLineBar[] = [];
  let skippedCount = 0;

  for (const row of rows) {
    const dateStr = normalizeDateString(row[mapping.date] ?? '');
    const open = parseNumericCell(row[mapping.open]);
    const high = parseNumericCell(row[mapping.high]);
    const low = parseNumericCell(row[mapping.low]);
    const close = parseNumericCell(row[mapping.close]);
    const volume =
      mapping.volume >= 0 ? parseNumericCell(row[mapping.volume]) : 0;
    const amount =
      mapping.amount >= 0 ? parseNumericCell(row[mapping.amount]) : undefined;

    if (
      !dateStr ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0
    ) {
      skippedCount += 1;
      continue;
    }

    const fixedHigh = Math.max(high, open, close, low);
    const fixedLow = Math.min(low, open, close, high);

    bars.push({
      date: dateStr,
      open,
      high: fixedHigh,
      low: fixedLow,
      close,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
      amount: amount !== undefined && Number.isFinite(amount) ? amount : undefined,
    });
  }

  // Deduplicate by date and sort ascending
  const byDate = new Map<string, KLineBar>();
  for (const b of bars) {
    byDate.set(b.date, b);
  }
  const sorted = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));

  if (sorted.length < 2) {
    throw new Error(`有效 K 线仅 ${sorted.length} 根，请检查列映射或数据格式是否正确。`);
  }

  return { bars: sorted, skippedCount };
}

export function generateSampleCSV(): string {
  const lines = ['日期,开盘,最高,最低,收盘,成交量'];
  let price = 16.5;
  const d = new Date(2024, 0, 2);
  let count = 0;
  while (count < 160) {
    if (d.getDay() !== 0 && d.getDay() !== 6) {
      const drift = Math.sin(count / 18) * 0.004;
      const change = drift + (Math.random() - 0.49) * 0.036;
      const open = Math.round(price * (1 + (Math.random() - 0.5) * 0.012) * 100) / 100;
      const close = Math.round(price * (1 + change) * 100) / 100;
      const high = Math.round(Math.max(open, close) * (1 + Math.random() * 0.018) * 100) / 100;
      const low = Math.round(Math.min(open, close) * (1 - Math.random() * 0.018) * 100) / 100;
      const volume = Math.round(8000000 + Math.random() * 18000000);
      const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      lines.push(`${dateStr},${open.toFixed(2)},${high.toFixed(2)},${low.toFixed(2)},${close.toFixed(2)},${volume}`);
      price = close;
      count += 1;
    }
    d.setDate(d.getDate() + 1);
  }
  return lines.join('\n');
}

export function downloadTextFile(filename: string, content: string, mime = 'text/csv;charset=utf-8;') {
  const bom = mime.includes('csv') ? '\uFEFF' : '';
  const blob = new Blob([bom + content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportTradesCSV(trades: TradeRecord[], datasetName: string): void {
  const headers = ['序号', '日期', '方向', '成交价', '股数', '成交额', '手续费', '实现盈亏', '盈亏比例(%)'];
  const rows = trades.map((t, idx) => [
    String(idx + 1),
    t.date,
    t.side === 'buy' ? '买入' : '卖出',
    t.price < 1 && t.price > 0 ? t.price.toFixed(3) : t.price.toFixed(2),
    String(t.shares),
    t.amount.toFixed(2),
    t.fee.toFixed(2),
    t.realizedPnl !== undefined ? t.realizedPnl.toFixed(2) : '',
    t.returnPct !== undefined ? t.returnPct.toFixed(2) : '',
  ]);
  const content = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  downloadTextFile(`复盘交易记录_${datasetName}_${new Date().toISOString().slice(0, 10)}.csv`, content);
}
