import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { CameraOff } from 'lucide-react';

interface QrScannerProps {
  active: boolean;
  onScan: (value: string) => void;
  className?: string;
}

export const QrScanner: React.FC<QrScannerProps> = ({ active, onScan, className = '' }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);

  useEffect(() => {
    if (!active) return;

    let stopped = false;
    let rafId = 0;
    let stream: MediaStream | null = null;
    let lastEmitted = '';
    let lastEmittedAt = 0;

    const startCamera = async () => {
      setErrorMsg(null);
      setStarting(true);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setErrorMsg('当前浏览器不支持摄像头扫码（请确认使用 HTTPS 访问）');
        setStarting(false);
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch (err) {
        if (stopped) {
          stream?.getTracks().forEach((t) => t.stop());
          return;
        }
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setErrorMsg('未获得摄像头权限，请在浏览器设置中允许访问摄像头后重试');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setErrorMsg('未检测到可用摄像头，可改用粘贴连接码或导出文件方式');
        } else {
          setErrorMsg('摄像头启动失败，请确认使用 HTTPS 且没有其他应用占用摄像头');
        }
        setStarting(false);
        return;
      }

      if (stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const video = videoRef.current;
      if (!video) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        // Autoplay promise can reject briefly on some mobile browsers
      }
      setStarting(false);

      const tick = () => {
        if (stopped) return;
        const vid = videoRef.current;
        const canvas = canvasRef.current;
        if (vid && canvas && vid.readyState >= vid.HAVE_CURRENT_DATA && vid.videoWidth > 0) {
          // Downscale slightly if huge so jsQR runs smoothly at high FPS
          const maxDim = 720;
          const scale = Math.min(1, maxDim / Math.max(vid.videoWidth, vid.videoHeight));
          const w = Math.max(1, Math.round(vid.videoWidth * scale));
          const h = Math.max(1, Math.round(vid.videoHeight * scale));
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(vid, 0, 0, w, h);
            const imageData = ctx.getImageData(0, 0, w, h);
            const result = jsQR(imageData.data, w, h, {
              inversionAttempts: 'attemptBoth',
            });
            if (result && result.data) {
              const now = Date.now();
              if (result.data !== lastEmitted || now - lastEmittedAt > 120) {
                lastEmitted = result.data;
                lastEmittedAt = now;
                onScanRef.current(result.data);
              }
            }
          }
        }
        rafId = window.requestAnimationFrame(tick);
      };

      rafId = window.requestAnimationFrame(tick);
    };

    void startCamera();

    return () => {
      stopped = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      const video = videoRef.current;
      if (video) {
        video.srcObject = null;
      }
    };
  }, [active]);

  return (
    <div
      className={`relative flex aspect-square w-full max-w-[280px] items-center justify-center overflow-hidden rounded-lg bg-slate-950 ${className}`}
    >
      {errorMsg ? (
        <div className="flex flex-col items-center justify-center px-5 text-center text-xs text-slate-300">
          <CameraOff className="mb-2 h-6 w-6 text-slate-500" />
          <p className="leading-relaxed">{errorMsg}</p>
        </div>
      ) : (
        <>
          <video
            ref={videoRef}
            playsInline
            muted
            className="h-full w-full object-cover"
          />
          <canvas ref={canvasRef} className="hidden" />
          {/* Crisp corner viewfinder reticle */}
          <div className="pointer-events-none absolute inset-6">
            <span className="absolute top-0 left-0 h-5 w-5 border-t-2 border-l-2 border-red-500" />
            <span className="absolute top-0 right-0 h-5 w-5 border-t-2 border-r-2 border-red-500" />
            <span className="absolute bottom-0 left-0 h-5 w-5 border-b-2 border-l-2 border-red-500" />
            <span className="absolute right-0 bottom-0 h-5 w-5 border-r-2 border-b-2 border-red-500" />
          </div>
          {starting && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-950/70 text-xs text-slate-300">
              正在启动摄像头...
            </div>
          )}
        </>
      )}
    </div>
  );
};
