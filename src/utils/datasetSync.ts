import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import { CustomSessionOptions, KLineBar, StockDataset } from '../types/trading';

const QR_FRAME_PREFIX = 'KS1';
const SIGNAL_FRAME_PREFIX = 'KSS';
const SIGNAL_OFFER_PREFIX = 'KSO';
const SIGNAL_ANSWER_PREFIX = 'KSA';
const BUNDLE_TAG = 'kshadow-datasets-bundle';

function bytesToBase64Url(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const clean = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (clean.length % 4)) % 4;
  const padded = clean + '='.repeat(padLen);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

type PackedBar = [
  string, // YYYYMMDD
  number, // open
  number, // high
  number, // low
  number, // close
  number, // volume
  number? // optional amount
];

type PackedDataset = [
  string, // id
  string, // name
  string, // code
  number | null, // priceLimitPct
  string, // createdAt
  CustomSessionOptions | null, // lastOptions
  string | null, // regimeNote
  PackedBar[]
];

interface PackedPayload {
  v: 1;
  d: PackedDataset[];
}

const VALID_BAR_DATE_RE = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2})?)?$/;

function toCompactDate(date: string): string {
  return date.replace(/[-:\s]/g, '');
}

function fromCompactDate(compact: string): string {
  if (/^\d{14}$/.test(compact)) {
    return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)} ${compact.slice(8, 10)}:${compact.slice(10, 12)}:${compact.slice(12, 14)}`;
  }
  if (/^\d{12}$/.test(compact)) {
    return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)} ${compact.slice(8, 10)}:${compact.slice(10, 12)}`;
  }
  if (/^\d{8}$/.test(compact)) {
    return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
  }
  return compact;
}

function sanitizeBar(raw: unknown): KLineBar | null {
  if (Array.isArray(raw)) {
    const [d, o, h, l, c, v, a] = raw;
    const date = typeof d === 'string' ? fromCompactDate(d) : '';
    if (
      !VALID_BAR_DATE_RE.test(date) ||
      typeof o !== 'number' ||
      typeof h !== 'number' ||
      typeof l !== 'number' ||
      typeof c !== 'number' ||
      typeof v !== 'number' ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c) ||
      !Number.isFinite(v) ||
      o <= 0 ||
      h <= 0 ||
      l <= 0 ||
      c <= 0
    ) {
      return null;
    }
    const bar: KLineBar = { date, open: o, high: h, low: l, close: c, volume: Math.max(0, v) };
    if (typeof a === 'number' && Number.isFinite(a) && a >= 0) {
      bar.amount = a;
    }
    return bar;
  }

  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const date = typeof obj.date === 'string' ? fromCompactDate(obj.date) : '';
    const open = Number(obj.open);
    const high = Number(obj.high);
    const low = Number(obj.low);
    const close = Number(obj.close);
    const volume = Number(obj.volume ?? 0);
    if (
      !VALID_BAR_DATE_RE.test(date) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0
    ) {
      return null;
    }
    const bar: KLineBar = {
      date,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
    };
    if (obj.amount !== undefined) {
      const amount = Number(obj.amount);
      if (Number.isFinite(amount) && amount >= 0) bar.amount = amount;
    }
    return bar;
  }

  return null;
}

export function validateIncomingDatasets(raw: unknown): StockDataset[] {
  if (!Array.isArray(raw)) return [];
  const valid: StockDataset[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const code = typeof obj.code === 'string' ? obj.code.trim() : '';
    const rawBars = Array.isArray(obj.bars) ? obj.bars : [];
    const bars: KLineBar[] = [];
    for (const rb of rawBars) {
      const b = sanitizeBar(rb);
      if (b) bars.push(b);
    }
    if (!name || bars.length === 0) continue;
    const priceLimitPct =
      typeof obj.priceLimitPct === 'number' && [5, 10, 20, 30].includes(obj.priceLimitPct)
        ? obj.priceLimitPct
        : undefined;
    const lastOptions =
      obj.lastOptions && typeof obj.lastOptions === 'object'
        ? (obj.lastOptions as CustomSessionOptions)
        : undefined;
    valid.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim()
          : `imp-${Date.now()}-${valid.length}`,
      name,
      code: code || `DS${String(Date.now()).slice(-4)}`,
      source: 'imported',
      bars,
      createdAt:
        typeof obj.createdAt === 'string' && obj.createdAt
          ? obj.createdAt
          : new Date().toISOString(),
      ...(priceLimitPct !== undefined ? { priceLimitPct } : {}),
      ...(lastOptions ? { lastOptions } : {}),
      ...(typeof obj.regimeNote === 'string' && obj.regimeNote
        ? { regimeNote: obj.regimeNote }
        : {}),
    });
  }
  return valid;
}

export function encodeDatasetsToCompressed(datasets: StockDataset[]): string {
  const payload: PackedPayload = {
    v: 1,
    d: datasets.map((ds) => [
      ds.id,
      ds.name,
      ds.code,
      ds.priceLimitPct ?? null,
      ds.createdAt,
      ds.lastOptions ?? null,
      ds.regimeNote ?? null,
      ds.bars.map((b) =>
        b.amount !== undefined
          ? [toCompactDate(b.date), b.open, b.high, b.low, b.close, b.volume, b.amount]
          : [toCompactDate(b.date), b.open, b.high, b.low, b.close, b.volume]
      ),
    ]),
  };
  const jsonBytes = strToU8(JSON.stringify(payload));
  const compressed = deflateSync(jsonBytes, { level: 9 });
  return bytesToBase64Url(compressed);
}

export function decodeDatasetsFromCompressed(b64: string): StockDataset[] {
  const compressed = base64UrlToBytes(b64);
  const rawBytes = inflateSync(compressed);
  const parsed = JSON.parse(strFromU8(rawBytes)) as PackedPayload;
  if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.d)) {
    throw new Error('数据包格式无效或版本不兼容');
  }
  const reconstructed: StockDataset[] = [];
  for (const row of parsed.d) {
    if (!Array.isArray(row) || row.length < 8) continue;
    const [id, name, code, priceLimitPct, createdAt, lastOptions, regimeNote, packedBars] = row;
    if (!Array.isArray(packedBars)) continue;
    const bars: KLineBar[] = [];
    for (const pb of packedBars) {
      const b = sanitizeBar(pb);
      if (b) bars.push(b);
    }
    if (!name || bars.length === 0) continue;
    reconstructed.push({
      id: typeof id === 'string' && id ? id : `imp-${Date.now()}-${reconstructed.length}`,
      name: String(name),
      code: String(code || `DS${String(Date.now()).slice(-4)}`),
      source: 'imported',
      bars,
      createdAt: typeof createdAt === 'string' && createdAt ? createdAt : new Date().toISOString(),
      ...(typeof priceLimitPct === 'number' && [5, 10, 20, 30].includes(priceLimitPct)
        ? { priceLimitPct }
        : {}),
      ...(lastOptions && typeof lastOptions === 'object' ? { lastOptions } : {}),
      ...(typeof regimeNote === 'string' && regimeNote ? { regimeNote } : {}),
    });
  }
  if (reconstructed.length === 0) {
    throw new Error('未解析出有效的数据源');
  }
  return reconstructed;
}

export function buildTextQrFrames(
  encoded: string,
  prefix: string,
  maxChunkChars: number
): { frames: string[]; sessionId: string } {
  const sessionId = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
  const total = Math.max(1, Math.ceil(encoded.length / maxChunkChars));
  const frames: string[] = [];
  for (let i = 0; i < total; i += 1) {
    const chunk = encoded.slice(i * maxChunkChars, (i + 1) * maxChunkChars);
    frames.push(`${prefix}|${sessionId}|${i}|${total}|${chunk}`);
  }
  return { frames, sessionId };
}

export interface ParsedQrFrame {
  sessionId: string;
  index: number;
  total: number;
  chunk: string;
}

export function parseTextQrFrame(text: string, prefix: string): ParsedQrFrame | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith(`${prefix}|`)) return null;
  const parts = trimmed.split('|');
  if (parts.length < 5) return null;
  const sessionId = parts[1];
  const index = Number(parts[2]);
  const total = Number(parts[3]);
  const chunk = parts.slice(4).join('|');
  if (
    !sessionId ||
    !Number.isInteger(index) ||
    !Number.isInteger(total) ||
    total < 1 ||
    index < 0 ||
    index >= total ||
    !chunk
  ) {
    return null;
  }
  return { sessionId, index, total, chunk };
}

export function buildQrFrames(
  datasets: StockDataset[],
  maxChunkChars = 260
): { frames: string[]; sessionId: string; compressedChars: number } {
  const encoded = encodeDatasetsToCompressed(datasets);
  const { frames, sessionId } = buildTextQrFrames(encoded, QR_FRAME_PREFIX, maxChunkChars);
  return { frames, sessionId, compressedChars: encoded.length };
}

export function parseQrFrame(text: string): ParsedQrFrame | null {
  return parseTextQrFrame(text, QR_FRAME_PREFIX);
}

export function buildSignalQrFrames(
  signal: string,
  maxChunkChars = 140
): { frames: string[]; sessionId: string } {
  return buildTextQrFrames(signal, SIGNAL_FRAME_PREFIX, maxChunkChars);
}

export function parseSignalQrFrame(text: string): ParsedQrFrame | null {
  return parseTextQrFrame(text, SIGNAL_FRAME_PREFIX);
}

/** Export datasets as a portable JSON bundle file (for AirDrop / WeChat / backup). */
export function buildDatasetsBundleJson(datasets: StockDataset[]): string {
  return JSON.stringify(
    {
      app: BUNDLE_TAG,
      version: 1,
      exportedAt: new Date().toISOString(),
      datasets,
    },
    null,
    0
  );
}

/** Parse a JSON text if it is a kshadow dataset bundle (returns null if not a bundle). */
export function tryParseDatasetsBundle(text: string): StockDataset[] | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      const ds = validateIncomingDatasets(parsed);
      return ds.length > 0 ? ds : null;
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (obj.app === BUNDLE_TAG && Array.isArray(obj.datasets)) {
        const ds = validateIncomingDatasets(obj.datasets);
        return ds.length > 0 ? ds : null;
      }
      if (Array.isArray(obj.datasets)) {
        const ds = validateIncomingDatasets(obj.datasets);
        return ds.length > 0 ? ds : null;
      }
      if (Array.isArray(obj.bars)) {
        const ds = validateIncomingDatasets([obj]);
        return ds.length > 0 ? ds : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

// --- WebRTC Serverless SDP Compaction Helpers ---

function stripSdpForDataChannel(sdp: string): string {
  const keepPrefixes = [
    'v=',
    'o=',
    's=',
    't=',
    'a=group:',
    'a=msid-semantic:',
    'm=application',
    'c=',
    'a=ice-ufrag:',
    'a=ice-pwd:',
    'a=ice-options:',
    'a=fingerprint:',
    'a=setup:',
    'a=mid:',
    'a=sctp-port:',
    'a=max-message-size:',
  ];
  const lines = sdp.split(/\r?\n/).filter((l) => l.length > 0);
  const kept: string[] = [];
  const ipv4Candidates: string[] = [];
  const otherCandidates: string[] = [];
  for (const line of lines) {
    if (line.startsWith('a=candidate:')) {
      const lower = line.toLowerCase();
      if (lower.includes(' udp ') && (lower.includes(' typ host') || lower.includes(' typ srflx'))) {
        // Prioritize IPv4 / mDNS .local candidates over verbose IPv6 entries
        const parts = line.split(/\s+/);
        const addr = parts[4] ?? '';
        if (addr.includes(':')) {
          otherCandidates.push(line);
        } else {
          ipv4Candidates.push(line);
        }
      }
      continue;
    }
    if (keepPrefixes.some((p) => line.startsWith(p))) {
      kept.push(line);
    }
  }
  const chosen = [...ipv4Candidates, ...otherCandidates].slice(0, 4);
  kept.push(...chosen);
  return `${kept.join('\r\n')}\r\n`;
}

export function packWebRtcSignal(desc: RTCSessionDescriptionInit): string {
  const rawSdp = desc.sdp ?? '';
  const stripped = stripSdpForDataChannel(rawSdp);
  const compressed = deflateSync(strToU8(stripped), { level: 9 });
  const prefix = desc.type === 'offer' ? SIGNAL_OFFER_PREFIX : SIGNAL_ANSWER_PREFIX;
  return `${prefix}|${bytesToBase64Url(compressed)}`;
}

export function unpackWebRtcSignal(
  input: string
): { type: 'offer' | 'answer'; sdp: string } | null {
  const trimmed = input.trim();
  let type: 'offer' | 'answer';
  let payload: string;
  if (trimmed.startsWith(`${SIGNAL_OFFER_PREFIX}|`)) {
    type = 'offer';
    payload = trimmed.slice(SIGNAL_OFFER_PREFIX.length + 1);
  } else if (trimmed.startsWith(`${SIGNAL_ANSWER_PREFIX}|`)) {
    type = 'answer';
    payload = trimmed.slice(SIGNAL_ANSWER_PREFIX.length + 1);
  } else {
    return null;
  }
  try {
    const raw = inflateSync(base64UrlToBytes(payload));
    const sdp = strFromU8(raw);
    if (!sdp.includes('m=application') || !sdp.includes('a=ice-ufrag:')) {
      return null;
    }
    return { type, sdp };
  } catch {
    return null;
  }
}

export function waitForIceGatheringComplete(
  pc: RTCPeerConnection,
  timeoutMs = 2500
): Promise<void> {
  if (pc.iceGatheringState === 'complete') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onState);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onState);
  });
}
