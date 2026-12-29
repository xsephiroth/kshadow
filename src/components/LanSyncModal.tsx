import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  Wifi,
  X,
} from 'lucide-react';
import { StockDataset } from '../types/trading';
import { downloadTextFile } from '../utils/csvParser';
import {
  buildDatasetsBundleJson,
  buildQrFrames,
  buildSignalQrFrames,
  decodeDatasetsFromCompressed,
  packWebRtcSignal,
  parseQrFrame,
  parseSignalQrFrame,
  unpackWebRtcSignal,
  validateIncomingDatasets,
  waitForIceGatheringComplete,
} from '../utils/datasetSync';
import { QrCanvas } from './QrCanvas';
import { QrScanner } from './QrScanner';

type SyncMode = 'qr' | 'p2p';
type SyncRole = 'send' | 'receive';

interface LanSyncModalProps {
  open: boolean;
  datasets: StockDataset[];
  activeDatasetId: string;
  onImportDatasets: (incoming: StockDataset[]) => void;
  onClose: () => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.miwifi.com:3478' },
    { urls: 'stun:stun.qq.com:3478' },
  ],
};

const CHUNK_SIZE = 16000;

export const LanSyncModal: React.FC<LanSyncModalProps> = ({
  open,
  datasets,
  activeDatasetId,
  onImportDatasets,
  onClose,
}) => {
  const [mode, setMode] = useState<SyncMode>('qr');
  const [role, setRole] = useState<SyncRole>('send');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // --- QR Multi-frame Send state ---
  const [frameIdx, setFrameIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [fps, setFps] = useState<2 | 4 | 6>(4);

  // --- QR Multi-frame Receive state ---
  const qrSessionRef = useRef<{
    sessionId: string;
    total: number;
    chunks: Map<number, string>;
  } | null>(null);
  const [rxReceived, setRxReceived] = useState(0);
  const [rxTotal, setRxTotal] = useState(0);
  const [rxReceivedSet, setRxReceivedSet] = useState<number[]>([]);
  const [rxError, setRxError] = useState<string | null>(null);
  const [rxCompleted, setRxCompleted] = useState<StockDataset[] | null>(null);

  // --- P2P WebRTC state ---
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const p2pRxRef = useRef<{ total: number; chunks: string[] } | null>(null);
  const selectedDatasetsRef = useRef<StockDataset[]>([]);
  const [p2pStatus, setP2pStatus] = useState<
    'idle' | 'gathering' | 'waiting_answer' | 'waiting_offer_input' | 'showing_answer' | 'connecting' | 'transferring' | 'done' | 'error'
  >('idle');
  const [p2pError, setP2pError] = useState<string | null>(null);
  const [localSignal, setLocalSignal] = useState('');
  const [remoteSignalInput, setRemoteSignalInput] = useState('');
  const [showP2pScanner, setShowP2pScanner] = useState(false);
  const [p2pProgress, setP2pProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [p2pDoneCount, setP2pDoneCount] = useState(0);
  const [p2pDoneNames, setP2pDoneNames] = useState<string[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [p2pFrameIdx, setP2pFrameIdx] = useState(0);
  const [p2pPlaying, setP2pPlaying] = useState(true);
  const p2pSignalRxRef = useRef<{
    sessionId: string;
    total: number;
    chunks: Map<number, string>;
  } | null>(null);
  const [p2pSigRxCount, setP2pSigRxCount] = useState(0);
  const [p2pSigRxTotal, setP2pSigRxTotal] = useState(0);
  const [p2pSigRxSet, setP2pSigRxSet] = useState<number[]>([]);

  const cleanupPeer = useCallback(() => {
    if (dcRef.current) {
      dcRef.current.onopen = null;
      dcRef.current.onmessage = null;
      dcRef.current.onerror = null;
      dcRef.current.onclose = null;
      try {
        dcRef.current.close();
      } catch {
        // Ignore close errors
      }
      dcRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.ondatachannel = null;
      try {
        pcRef.current.close();
      } catch {
        // Ignore close errors
      }
      pcRef.current = null;
    }
    p2pRxRef.current = null;
  }, []);

  const resetQrReceive = useCallback(() => {
    qrSessionRef.current = null;
    setRxReceived(0);
    setRxTotal(0);
    setRxReceivedSet([]);
    setRxError(null);
    setRxCompleted(null);
  }, []);

  const resetP2pSignalRx = useCallback(() => {
    p2pSignalRxRef.current = null;
    setP2pSigRxCount(0);
    setP2pSigRxTotal(0);
    setP2pSigRxSet([]);
  }, []);

  const resetP2p = useCallback(() => {
    cleanupPeer();
    setP2pStatus('idle');
    setP2pError(null);
    setLocalSignal('');
    setRemoteSignalInput('');
    setShowP2pScanner(false);
    setP2pProgress({ done: 0, total: 0 });
    setP2pDoneCount(0);
    setP2pDoneNames([]);
    setP2pFrameIdx(0);
    setP2pPlaying(true);
    resetP2pSignalRx();
  }, [cleanupPeer, resetP2pSignalRx]);

  const wasOpenRef = useRef(false);

  // Initialize role & default selected datasets only when modal transitions closed -> open
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      cleanupPeer();
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    setRole(isMobile ? 'receive' : 'send');
    setMode('qr');
    resetQrReceive();
    resetP2p();
    setFrameIdx(0);
    setIsPlaying(true);

    if (datasets.length > 0) {
      const activeMatch = datasets.find((d) => d.id === activeDatasetId);
      setSelectedIds(activeMatch ? [activeMatch.id] : [datasets[0].id]);
    } else {
      setSelectedIds([]);
    }
  }, [open, datasets, activeDatasetId, cleanupPeer, resetQrReceive, resetP2p]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Cleanup on unmount
  useEffect(() => () => cleanupPeer(), [cleanupPeer]);

  const selectedDatasets = useMemo(
    () => datasets.filter((d) => selectedIds.includes(d.id)),
    [datasets, selectedIds]
  );
  selectedDatasetsRef.current = selectedDatasets;

  // Build QR frames for selected datasets (only when in QR send mode)
  const qrPayload = useMemo(() => {
    if (!open || mode !== 'qr' || role !== 'send' || selectedDatasets.length === 0) {
      return null;
    }
    try {
      return buildQrFrames(selectedDatasets, 260);
    } catch {
      return null;
    }
  }, [open, mode, role, selectedDatasets]);

  // Build low-density multi-frame QR codes for WebRTC Offer / Answer
  const p2pSignalFrames = useMemo(() => {
    if (!open || mode !== 'p2p' || !localSignal) return null;
    return buildSignalQrFrames(localSignal, 140);
  }, [open, mode, localSignal]);

  useEffect(() => {
    setP2pFrameIdx(0);
    setP2pPlaying(true);
  }, [p2pSignalFrames?.sessionId]);

  useEffect(() => {
    if (
      !open ||
      mode !== 'p2p' ||
      !p2pPlaying ||
      !p2pSignalFrames ||
      p2pSignalFrames.frames.length <= 1 ||
      (p2pStatus !== 'waiting_answer' && p2pStatus !== 'showing_answer')
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setP2pFrameIdx((idx) => (idx + 1) % p2pSignalFrames.frames.length);
    }, 340);
    return () => window.clearInterval(timer);
  }, [open, mode, p2pPlaying, p2pSignalFrames, p2pStatus]);

  useEffect(() => {
    setFrameIdx(0);
  }, [qrPayload?.sessionId]);

  // Auto-cycle multi-frame QR code
  useEffect(() => {
    if (
      !open ||
      mode !== 'qr' ||
      role !== 'send' ||
      !isPlaying ||
      !qrPayload ||
      qrPayload.frames.length <= 1
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setFrameIdx((idx) => (idx + 1) % qrPayload.frames.length);
    }, Math.round(1000 / fps));
    return () => window.clearInterval(timer);
  }, [open, mode, role, isPlaying, qrPayload, fps]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === datasets.length) setSelectedIds([]);
    else setSelectedIds(datasets.map((d) => d.id));
  };

  const handleExportBundle = () => {
    const target = selectedDatasets.length > 0 ? selectedDatasets : datasets;
    if (target.length === 0) return;
    const label =
      target.length === 1 ? target[0].name.replace(/[\\/:*?"<>|]/g, '_') : `${target.length}组数据源`;
    downloadTextFile(`烛影K线数据包_${label}.json`, buildDatasetsBundleJson(target));
  };

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Fallback via hidden textarea
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey(null), 1600);
      } catch {
        // Ignore
      }
      document.body.removeChild(ta);
    }
  };

  // --- QR Multi-frame Receive Handler ---
  const handleQrFrameScan = useCallback(
    (raw: string) => {
      if (rxCompleted) return;
      const frame = parseQrFrame(raw);
      if (!frame) return;

      let sess = qrSessionRef.current;
      if (!sess || sess.sessionId !== frame.sessionId || sess.total !== frame.total) {
        sess = {
          sessionId: frame.sessionId,
          total: frame.total,
          chunks: new Map<number, string>(),
        };
        qrSessionRef.current = sess;
        setRxError(null);
      }

      if (sess.chunks.has(frame.index)) return;
      sess.chunks.set(frame.index, frame.chunk);
      const count = sess.chunks.size;
      setRxReceived(count);
      setRxTotal(sess.total);
      setRxReceivedSet(Array.from(sess.chunks.keys()));

      if (count === sess.total) {
        try {
          const ordered: string[] = [];
          for (let i = 0; i < sess.total; i += 1) {
            const c = sess.chunks.get(i);
            if (!c) throw new Error('分片数据缺失');
            ordered.push(c);
          }
          const decoded = decodeDatasetsFromCompressed(ordered.join(''));
          onImportDatasets(decoded);
          setRxCompleted(decoded);
        } catch (err) {
          setRxError(err instanceof Error ? err.message : '数据校验失败，请重新扫码');
          qrSessionRef.current = null;
          setRxReceived(0);
          setRxTotal(0);
          setRxReceivedSet([]);
        }
      }
    },
    [onImportDatasets, rxCompleted]
  );

  // --- WebRTC P2P Sender Logic ---
  const sendDatasetsOverDc = useCallback(async (dc: RTCDataChannel) => {
    const items = selectedDatasetsRef.current;
    if (items.length === 0) {
      setP2pError('未选中要发送的数据源');
      setP2pStatus('error');
      return;
    }
    setP2pStatus('transferring');
    const serialized = JSON.stringify(items);
    const totalChunks = Math.max(1, Math.ceil(serialized.length / CHUNK_SIZE));
    setP2pProgress({ done: 0, total: totalChunks });

    dc.send(JSON.stringify({ t: 'start', totalChunks, count: items.length }));

    for (let i = 0; i < totalChunks; i += 1) {
      // Respect backpressure so large transfers never drop
      while (dc.bufferedAmount > 256 * 1024 && dc.readyState === 'open') {
        await new Promise((r) => window.setTimeout(r, 20));
      }
      if (dc.readyState !== 'open') {
        setP2pError('连接已中断，请重试');
        setP2pStatus('error');
        return;
      }
      const slice = serialized.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
      dc.send(JSON.stringify({ t: 'chunk', i, d: slice }));
      setP2pProgress({ done: i + 1, total: totalChunks });
    }
    dc.send(JSON.stringify({ t: 'end' }));
    setP2pDoneNames(items.map((d) => d.name));
  }, []);

  const handleStartP2pOffer = async () => {
    if (selectedDatasets.length === 0) {
      setP2pError('请先勾选至少一组要发送的数据源');
      return;
    }
    cleanupPeer();
    setP2pError(null);
    setLocalSignal('');
    setRemoteSignalInput('');
    setP2pStatus('gathering');

    try {
      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcRef.current = pc;

      const dc = pc.createDataChannel('kshadow-sync', { ordered: true });
      dcRef.current = dc;

      dc.onopen = () => {
        void sendDatasetsOverDc(dc);
      };
      dc.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as { t: string; count?: number };
          if (msg.t === 'ack') {
            setP2pDoneCount(msg.count ?? selectedDatasetsRef.current.length);
            setP2pStatus('done');
          }
        } catch {
          // Ignore malformed control messages
        }
      };
      dc.onerror = () => {
        setP2pError('直连通道发生错误，可能是路由器限制了设备互通，建议改用「扫码直传」');
        setP2pStatus('error');
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') {
          setP2pError('局域网直连失败（可能不在同一 Wi-Fi 或路由器开启了 AP 隔离），建议改用「扫码直传」');
          setP2pStatus('error');
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceGatheringComplete(pc, 2500);

      if (!pc.localDescription) {
        throw new Error('生成连接码失败');
      }
      const packed = packWebRtcSignal(pc.localDescription);
      setLocalSignal(packed);
      setP2pStatus('waiting_answer');
    } catch (err) {
      cleanupPeer();
      setP2pError(err instanceof Error ? err.message : '当前浏览器不支持局域网直连');
      setP2pStatus('error');
    }
  };

  const handleApplyP2pAnswer = useCallback(async (raw: string) => {
    const pc = pcRef.current;
    if (!pc) return;
    const unpacked = unpackWebRtcSignal(raw);
    if (!unpacked || unpacked.type !== 'answer') {
      setP2pError('回执码格式不正确，请扫描或粘贴接收端生成的回执码');
      return;
    }
    setShowP2pScanner(false);
    setP2pError(null);
    setP2pStatus('connecting');
    try {
      await pc.setRemoteDescription({ type: 'answer', sdp: unpacked.sdp });
    } catch {
      setP2pError('回执码已失效或无法连接，请重新生成连接码');
      setP2pStatus('error');
    }
  }, []);

  // --- WebRTC P2P Receiver Logic ---
  const handleApplyP2pOffer = useCallback(
    async (raw: string) => {
      const unpacked = unpackWebRtcSignal(raw);
      if (!unpacked || unpacked.type !== 'offer') {
        setP2pError('连接码格式不正确，请扫描或粘贴发送端生成的连接二维码');
        return;
      }
      cleanupPeer();
      setShowP2pScanner(false);
      setP2pError(null);
      setP2pStatus('gathering');

      try {
        const pc = new RTCPeerConnection(RTC_CONFIG);
        pcRef.current = pc;

        pc.ondatachannel = (evt) => {
          const dc = evt.channel;
          dcRef.current = dc;
          dc.onmessage = (msgEvt) => {
            try {
              const msg = JSON.parse(String(msgEvt.data)) as {
                t: string;
                totalChunks?: number;
                i?: number;
                d?: string;
              };
              if (msg.t === 'start' && typeof msg.totalChunks === 'number') {
                p2pRxRef.current = {
                  total: msg.totalChunks,
                  chunks: new Array<string>(msg.totalChunks),
                };
                setP2pProgress({ done: 0, total: msg.totalChunks });
                setP2pStatus('transferring');
              } else if (msg.t === 'chunk' && typeof msg.i === 'number' && typeof msg.d === 'string') {
                const st = p2pRxRef.current;
                if (!st) return;
                st.chunks[msg.i] = msg.d;
                setP2pProgress({ done: msg.i + 1, total: st.total });
              } else if (msg.t === 'end') {
                const st = p2pRxRef.current;
                if (!st) return;
                const full = st.chunks.join('');
                const parsed = JSON.parse(full) as unknown;
                const valid = validateIncomingDatasets(parsed);
                if (valid.length === 0) {
                  throw new Error('未收到有效数据源');
                }
                onImportDatasets(valid);
                setP2pDoneCount(valid.length);
                setP2pDoneNames(valid.map((d) => d.name));
                setP2pStatus('done');
                try {
                  dc.send(JSON.stringify({ t: 'ack', count: valid.length }));
                } catch {
                  // Ignore ack send error
                }
              }
            } catch (err) {
              setP2pError(err instanceof Error ? err.message : '接收数据解析失败');
              setP2pStatus('error');
            }
          };
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') {
            setP2pStatus((prev) => (prev === 'done' || prev === 'transferring' ? prev : 'connecting'));
          } else if (pc.connectionState === 'failed') {
            setP2pError('局域网直连失败（可能路由器开启了 AP 隔离），建议改用「扫码直传」');
            setP2pStatus('error');
          }
        };

        await pc.setRemoteDescription({ type: 'offer', sdp: unpacked.sdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await waitForIceGatheringComplete(pc, 2500);

        if (!pc.localDescription) {
          throw new Error('生成回执码失败');
        }
        setLocalSignal(packWebRtcSignal(pc.localDescription));
        setP2pStatus('showing_answer');
      } catch (err) {
        cleanupPeer();
        setP2pError(err instanceof Error ? err.message : '处理连接码失败');
        setP2pStatus('error');
      }
    },
    [cleanupPeer, onImportDatasets]
  );

  const handleP2pQrScan = useCallback(
    (value: string) => {
      const dispatch = (fullSignal: string) => {
        resetP2pSignalRx();
        if (role === 'send' && p2pStatus === 'waiting_answer') {
          void handleApplyP2pAnswer(fullSignal);
        } else if (role === 'receive') {
          void handleApplyP2pOffer(fullSignal);
        }
      };

      const frame = parseSignalQrFrame(value);
      if (!frame) {
        // Fallback: single complete KSO|... or KSA|... QR code
        if (value.startsWith('KSO|') || value.startsWith('KSA|')) {
          dispatch(value);
        }
        return;
      }

      let sess = p2pSignalRxRef.current;
      if (!sess || sess.sessionId !== frame.sessionId || sess.total !== frame.total) {
        sess = {
          sessionId: frame.sessionId,
          total: frame.total,
          chunks: new Map<number, string>(),
        };
        p2pSignalRxRef.current = sess;
      }
      if (sess.chunks.has(frame.index)) return;
      sess.chunks.set(frame.index, frame.chunk);
      const count = sess.chunks.size;
      setP2pSigRxCount(count);
      setP2pSigRxTotal(sess.total);
      setP2pSigRxSet(Array.from(sess.chunks.keys()));

      if (count === sess.total) {
        const ordered: string[] = [];
        for (let i = 0; i < sess.total; i += 1) {
          const c = sess.chunks.get(i);
          if (!c) return;
          ordered.push(c);
        }
        dispatch(ordered.join(''));
      }
    },
    [role, p2pStatus, handleApplyP2pAnswer, handleApplyP2pOffer, resetP2pSignalRx]
  );

  const renderP2pSignalQrBlock = (qrSize: number) => {
    const frames = p2pSignalFrames?.frames ?? [];
    if (frames.length === 0) return null;
    const safeIdx = p2pFrameIdx % frames.length;
    return (
      <div className="flex flex-col items-center gap-2">
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
          <QrCanvas value={frames[safeIdx]} size={qrSize} errorCorrectionLevel="L" />
        </div>
        {frames.length > 1 && (
          <div className="flex items-center justify-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                setP2pPlaying(false);
                setP2pFrameIdx((i) => (i - 1 + frames.length) % frames.length);
              }}
              aria-label="上一帧"
              className="rounded border border-slate-300 p-1 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setP2pPlaying((p) => !p)}
              className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-0.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {p2pPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {p2pPlaying ? '暂停' : '播放'}
            </button>
            <button
              type="button"
              onClick={() => {
                setP2pPlaying(false);
                setP2pFrameIdx((i) => (i + 1) % frames.length);
              }}
              aria-label="下一帧"
              className="rounded border border-slate-300 p-1 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <span className="font-mono text-slate-600 tabular-nums dark:text-slate-300">
              第 {safeIdx + 1} / {frames.length} 帧
            </span>
          </div>
        )}
      </div>
    );
  };

  const renderP2pScanProgress = () => {
    if (p2pSigRxTotal <= 0) return null;
    return (
      <div className="mt-2 w-full max-w-[260px]">
        <div className="mb-1 flex items-center justify-between text-[11px]">
          <span className="text-slate-600 dark:text-slate-300">
            正在读取二维码：{p2pSigRxCount} / {p2pSigRxTotal} 帧
          </span>
          <span className="font-mono text-slate-500 tabular-nums">
            {Math.round((p2pSigRxCount / p2pSigRxTotal) * 100)}%
          </span>
        </div>
        <div className="flex flex-wrap justify-center gap-1">
          {Array.from({ length: p2pSigRxTotal }, (_, i) => (
            <span
              key={i}
              className={`h-1.5 flex-1 rounded-xs transition-colors ${
                p2pSigRxSet.includes(i)
                  ? 'bg-emerald-500'
                  : 'bg-slate-200 dark:bg-slate-700'
              }`}
            />
          ))}
        </div>
      </div>
    );
  };

  if (!open) return null;

  const estimatedSeconds = qrPayload
    ? Math.max(1, Math.ceil(qrPayload.frames.length / fps))
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="跨设备同步数据源"
        className="flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-xl border border-slate-200 bg-white shadow-2xl sm:max-w-xl sm:rounded-xl dark:border-slate-700 dark:bg-[#161b22]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold">跨设备同步数据源</h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              设备间直接传输，不经过任何云端服务器
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode & Role Switchers */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-slate-50/70 px-5 py-2.5 dark:border-slate-800 dark:bg-[#0d1117]">
          <div className="inline-flex rounded-md bg-slate-200/70 p-0.5 text-xs dark:bg-slate-800">
            <button
              type="button"
              onClick={() => {
                setMode('qr');
                resetP2p();
                resetQrReceive();
              }}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                mode === 'qr'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <QrCode className="h-3.5 w-3.5" />
              扫码直传（推荐）
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('p2p');
                resetQrReceive();
                resetP2p();
              }}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                mode === 'p2p'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Wifi className="h-3.5 w-3.5" />
              局域网直连
            </button>
          </div>

          <div className="inline-flex rounded-md bg-slate-200/70 p-0.5 text-xs dark:bg-slate-800">
            <button
              type="button"
              onClick={() => {
                setRole('send');
                resetQrReceive();
                resetP2p();
              }}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                role === 'send'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              发送端
            </button>
            <button
              type="button"
              onClick={() => {
                setRole('receive');
                resetQrReceive();
                resetP2p();
              }}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                role === 'receive'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              接收端
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {/* Dataset picker (shared for Send role before P2P handshake) */}
          {role === 'send' && (mode === 'qr' || p2pStatus === 'idle' || p2pStatus === 'error') && (
            <div className="mb-4">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  选择要发送的自定义数据源（已选 {selectedIds.length} / {datasets.length}）
                </span>
                {datasets.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="text-red-600 hover:underline dark:text-red-400"
                  >
                    {selectedIds.length === datasets.length ? '取消全选' : '全选'}
                  </button>
                )}
              </div>

              {datasets.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0d1117] dark:text-slate-400">
                  当前还没有导入任何自定义数据源，请先在「数据」页上传 TXT / CSV 文件。
                </div>
              ) : (
                <div className="max-h-[150px] divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-[#0d1117]">
                  {datasets.map((ds) => {
                    const checked = selectedIds.includes(ds.id);
                    return (
                      <label
                        key={ds.id}
                        className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelect(ds.id)}
                          className="h-3.5 w-3.5 accent-red-600"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium">{ds.name}</span>
                        <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                          {ds.code} · {ds.bars.length} 根
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ==================== MODE: QR MULTI-FRAME ==================== */}
          {mode === 'qr' && role === 'send' && datasets.length > 0 && (
            <div className="flex flex-col items-center">
              {selectedDatasets.length === 0 ? (
                <p className="py-6 text-xs text-slate-500 dark:text-slate-400">
                  请先勾选至少一组要发送的数据源
                </p>
              ) : qrPayload ? (
                <>
                  <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
                    <QrCanvas
                      value={qrPayload.frames[frameIdx] ?? qrPayload.frames[0]}
                      size={232}
                      errorCorrectionLevel="L"
                    />
                  </div>

                  {qrPayload.frames.length > 1 ? (
                    <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          setFrameIdx(
                            (i) => (i - 1 + qrPayload.frames.length) % qrPayload.frames.length
                          );
                        }}
                        aria-label="上一帧"
                        className="rounded border border-slate-300 p-1 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsPlaying((p) => !p)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                        {isPlaying ? '暂停' : '播放'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          setFrameIdx((i) => (i + 1) % qrPayload.frames.length);
                        }}
                        aria-label="下一帧"
                        className="rounded border border-slate-300 p-1 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                      <span className="font-mono text-slate-600 tabular-nums dark:text-slate-300">
                        第 {frameIdx + 1} / {qrPayload.frames.length} 帧
                      </span>
                      <div className="inline-flex rounded border border-slate-300 text-[11px] dark:border-slate-700">
                        {([2, 4, 6] as const).map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setFps(v)}
                            className={`px-2 py-0.5 ${
                              fps === v
                                ? 'bg-slate-900 text-white dark:bg-slate-200 dark:text-slate-900'
                                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                            }`}
                          >
                            {v === 2 ? '慢' : v === 4 ? '中' : '快'}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      数据量精简，单张静态码一扫即传
                    </p>
                  )}

                  <p className="mt-2.5 text-center text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    在接收端打开本应用「数据 → 跨设备同步 → 接收端」，对准此二维码即可自动接收（预计约{' '}
                    {estimatedSeconds} 秒）。
                    {qrPayload.frames.length > 35 &&
                      ' 数据量较大，也可切换至「局域网直连」或下方导出文件传送。'}
                  </p>
                </>
              ) : (
                <p className="py-6 text-xs text-red-500">二维码生成失败，请改用导出数据包。</p>
              )}

              <div className="mt-4 flex w-full items-center justify-center border-t border-slate-200 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={handleExportBundle}
                  className="inline-flex items-center gap-1.5 rounded border border-slate-300 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出数据包 (.json) 供微信/隔空投送导入
                </button>
              </div>
            </div>
          )}

          {mode === 'qr' && role === 'receive' && (
            <div className="flex flex-col items-center">
              {rxCompleted ? (
                <div className="flex flex-col items-center py-6 text-center">
                  <CheckCircle2 className="mb-2.5 h-10 w-10 text-emerald-500" />
                  <h3 className="text-base font-semibold">接收成功</h3>
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    已导入 {rxCompleted.length} 组数据源并保存到本机：
                  </p>
                  <ul className="mt-2 space-y-1 text-xs font-medium">
                    {rxCompleted.map((d) => (
                      <li key={d.id}>
                        {d.name}（{d.code} · {d.bars.length} 根）
                      </li>
                    ))}
                  </ul>
                  <div className="mt-5 flex gap-2.5">
                    <button
                      type="button"
                      onClick={resetQrReceive}
                      className="rounded border border-slate-300 px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      继续接收
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      完成并返回
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <QrScanner active={open && mode === 'qr' && role === 'receive'} onScan={handleQrFrameScan} />

                  <div className="mt-3.5 w-full max-w-[280px]">
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-300">
                        {rxTotal > 0 ? `正在接收：${rxReceived} / ${rxTotal} 帧` : '对准发送端屏幕上的二维码...'}
                      </span>
                      {rxTotal > 0 && (
                        <span className="font-mono text-slate-500 tabular-nums">
                          {Math.round((rxReceived / rxTotal) * 100)}%
                        </span>
                      )}
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                      <div
                        className="h-full bg-red-600 transition-all duration-150 dark:bg-red-500"
                        style={{
                          width: rxTotal > 0 ? `${Math.round((rxReceived / rxTotal) * 100)}%` : '0%',
                        }}
                      />
                    </div>
                    {rxTotal > 1 && rxTotal <= 40 && (
                      <div className="mt-2 flex flex-wrap justify-center gap-1">
                        {Array.from({ length: rxTotal }, (_, i) => (
                          <span
                            key={i}
                            className={`h-1.5 w-3 rounded-xs transition-colors ${
                              rxReceivedSet.includes(i)
                                ? 'bg-emerald-500'
                                : 'bg-slate-200 dark:bg-slate-700'
                            }`}
                          />
                        ))}
                      </div>
                    )}
                    {rxError && (
                      <p className="mt-2 text-center text-xs text-red-500">{rxError}</p>
                    )}
                    {rxTotal > 0 && (
                      <div className="mt-3 flex justify-center">
                        <button
                          type="button"
                          onClick={resetQrReceive}
                          className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                        >
                          <RefreshCw className="h-3 w-3" />
                          重置进度
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ==================== MODE: P2P LAN WEBRTC ==================== */}
          {mode === 'p2p' && role === 'send' && (
            <div className="space-y-4">
              {p2pStatus === 'idle' && (
                <div className="flex flex-col items-center gap-3 pt-1">
                  <button
                    type="button"
                    disabled={selectedDatasets.length === 0}
                    onClick={() => void handleStartP2pOffer()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-5 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-40"
                  >
                    <Wifi className="h-4 w-4" />
                    生成局域网连接码
                  </button>
                  <p className="text-center text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    适合批量一次发送多组大数据源。请确保发送端与接收端连接同一个 Wi-Fi。
                  </p>
                </div>
              )}

              {p2pStatus === 'gathering' && (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  正在收集局域网连接信息，请稍候...
                </div>
              )}

              {p2pStatus === 'waiting_answer' && localSignal && (
                <div className="space-y-4">
                  <div className="flex flex-col items-center gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                      第 1 步：请用另一台设备的「接收端」扫码（多帧自动切换，对准约 1-2 秒）或复制连接码
                    </span>
                    {renderP2pSignalQrBlock(220)}
                    <button
                      type="button"
                      onClick={() => void handleCopy(localSignal, 'offer')}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 px-3 py-1 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      {copiedKey === 'offer' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedKey === 'offer' ? '已复制连接码' : '复制连接码'}
                    </button>
                  </div>

                  <div className="border-t border-slate-200 pt-3.5 dark:border-slate-800">
                    <div className="mb-2 flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        第 2 步：填入接收端生成的回执码建立直连
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          resetP2pSignalRx();
                          setShowP2pScanner((s) => !s);
                        }}
                        className="inline-flex items-center gap-1 text-red-600 hover:underline dark:text-red-400"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        {showP2pScanner ? '关闭扫码' : '摄像头扫码'}
                      </button>
                    </div>
                    {showP2pScanner && (
                      <div className="mb-3 flex flex-col items-center">
                        <QrScanner active={showP2pScanner} onScan={handleP2pQrScan} />
                        {renderP2pScanProgress()}
                      </div>
                    )}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={remoteSignalInput}
                        onChange={(e) => setRemoteSignalInput(e.target.value)}
                        placeholder="粘贴 KSA| 开头的回执码"
                        className="min-w-0 flex-1 rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-[#0d1117]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleApplyP2pAnswer(remoteSignalInput)}
                        disabled={!remoteSignalInput.trim()}
                        className="shrink-0 rounded bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-200 dark:text-slate-900"
                      >
                        建立连接
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {p2pStatus === 'connecting' && (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  正在建立局域网直连通道...
                </div>
              )}

              {p2pStatus === 'transferring' && (
                <div className="py-6">
                  <div className="mb-1.5 flex justify-between text-xs">
                    <span>正在发送数据...</span>
                    <span className="font-mono tabular-nums">
                      {p2pProgress.done} / {p2pProgress.total}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className="h-full bg-red-600 transition-all duration-150"
                      style={{
                        width:
                          p2pProgress.total > 0
                            ? `${Math.round((p2pProgress.done / p2pProgress.total) * 100)}%`
                            : '0%',
                      }}
                    />
                  </div>
                </div>
              )}

              {p2pStatus === 'done' && (
                <div className="flex flex-col items-center py-6 text-center">
                  <CheckCircle2 className="mb-2.5 h-10 w-10 text-emerald-500" />
                  <h3 className="text-base font-semibold">发送完成</h3>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    接收端已确认接收 {p2pDoneCount} 组数据源：
                  </p>
                  <p className="mt-1 text-xs font-medium">{p2pDoneNames.join('、')}</p>
                  <div className="mt-4 flex gap-2.5">
                    <button
                      type="button"
                      onClick={resetP2p}
                      className="rounded border border-slate-300 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                    >
                      再发一组
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      完成
                    </button>
                  </div>
                </div>
              )}

              {p2pError && (
                <div className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {p2pError}
                  {p2pStatus === 'error' && (
                    <button
                      type="button"
                      onClick={resetP2p}
                      className="ml-2 font-medium underline"
                    >
                      重试
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {mode === 'p2p' && role === 'receive' && (
            <div className="space-y-4">
              {(p2pStatus === 'idle' || p2pStatus === 'error') && (
                <div className="space-y-3">
                  <div className="flex flex-col items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        resetP2pSignalRx();
                        setShowP2pScanner((s) => !s);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      <Camera className="h-4 w-4" />
                      {showP2pScanner ? '关闭摄像头' : '扫描发送端连接二维码'}
                    </button>
                    {showP2pScanner && (
                      <div className="flex flex-col items-center">
                        <QrScanner active={showP2pScanner} onScan={handleP2pQrScan} />
                        {renderP2pScanProgress()}
                      </div>
                    )}
                  </div>

                  <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                    <label className="mb-1.5 block text-xs text-slate-500 dark:text-slate-400">
                      或粘贴发送端的连接码（KSO| 开头）
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={remoteSignalInput}
                        onChange={(e) => setRemoteSignalInput(e.target.value)}
                        placeholder="粘贴连接码"
                        className="min-w-0 flex-1 rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-[#0d1117]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleApplyP2pOffer(remoteSignalInput)}
                        disabled={!remoteSignalInput.trim()}
                        className="shrink-0 rounded bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-200 dark:text-slate-900"
                      >
                        生成回执
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {p2pStatus === 'gathering' && (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  正在生成回执码...
                </div>
              )}

              {p2pStatus === 'showing_answer' && localSignal && (
                <div className="flex flex-col items-center gap-2.5">
                  <span className="text-center text-xs font-medium text-slate-700 dark:text-slate-200">
                    请让发送端扫描下方回执二维码（多帧自动切换），或复制回执码发送至发送端
                  </span>
                  {renderP2pSignalQrBlock(228)}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopy(localSignal, 'answer')}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      {copiedKey === 'answer' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedKey === 'answer' ? '已复制回执码' : '复制回执码'}
                    </button>
                    <button
                      type="button"
                      onClick={resetP2p}
                      className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400"
                    >
                      重置
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    等待发送端确认连接后将自动开始接收...
                  </p>
                </div>
              )}

              {p2pStatus === 'connecting' && (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  已连接，正在等待数据...
                </div>
              )}

              {p2pStatus === 'transferring' && (
                <div className="py-6">
                  <div className="mb-1.5 flex justify-between text-xs">
                    <span>正在接收数据...</span>
                    <span className="font-mono tabular-nums">
                      {p2pProgress.done} / {p2pProgress.total}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className="h-full bg-emerald-500 transition-all duration-150"
                      style={{
                        width:
                          p2pProgress.total > 0
                            ? `${Math.round((p2pProgress.done / p2pProgress.total) * 100)}%`
                            : '0%',
                      }}
                    />
                  </div>
                </div>
              )}

              {p2pStatus === 'done' && (
                <div className="flex flex-col items-center py-6 text-center">
                  <CheckCircle2 className="mb-2.5 h-10 w-10 text-emerald-500" />
                  <h3 className="text-base font-semibold">接收成功</h3>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    已导入 {p2pDoneCount} 组数据源并保存到本机：
                  </p>
                  <p className="mt-1 text-xs font-medium">{p2pDoneNames.join('、')}</p>
                  <button
                    type="button"
                    onClick={onClose}
                    className="mt-4 rounded bg-red-600 px-5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                  >
                    完成并返回
                  </button>
                </div>
              )}

              {p2pError && (
                <div className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {p2pError}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
