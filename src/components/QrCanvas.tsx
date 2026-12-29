import React, { useEffect, useRef } from 'react';
import QRCode from 'qrcode';

interface QrCanvasProps {
  value: string;
  size?: number;
  errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
  className?: string;
}

export const QrCanvas: React.FC<QrCanvasProps> = ({
  value,
  size = 240,
  errorCorrectionLevel = 'L',
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !value) return;
    QRCode.toCanvas(
      canvas,
      value,
      {
        width: size,
        margin: 2,
        errorCorrectionLevel,
        color: {
          dark: '#000000',
          light: '#ffffff',
        },
      },
      () => {
        // Rendered silently; ignore transient unmount errors
      }
    );
  }, [value, size, errorCorrectionLevel]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      className={`block rounded bg-white ${className}`}
    />
  );
};
