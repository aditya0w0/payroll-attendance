import { useEffect, useState } from "react";
import QRCode from "qrcode";

export interface QrCodeImageProps {
  value: string;
  alt?: string;
  className?: string;
  margin?: number;
  errorCorrectionLevel?: "L" | "M" | "Q" | "H";
  darkColor?: string;
  lightColor?: string;
  fallbackSrc?: string | null;
}

export async function renderQrSvgDataUrl(
  value: string,
  options?: {
    margin?: number;
    errorCorrectionLevel?: "L" | "M" | "Q" | "H";
    darkColor?: string;
    lightColor?: string;
  }
): Promise<string> {
  const clean = value.trim();
  if (!clean) return "";
  const svg = await QRCode.toString(clean, {
    type: "svg",
    margin: options?.margin ?? 2,
    errorCorrectionLevel: options?.errorCorrectionLevel ?? "M",
    color: {
      dark: options?.darkColor ?? "#1D1D1F",
      light: options?.lightColor ?? "#FFFFFF",
    },
  });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Portal-safe, infinite-DPI vector SVG QR renderer.
 * Eliminates Radix Dialog/Sheet ref-mount races and WebView2 canvas blanking bugs.
 */
export function QrCodeImage({
  value,
  alt = "QR Code",
  className = "w-44 h-44 rounded-md",
  margin = 2,
  errorCorrectionLevel = "M",
  darkColor = "#1D1D1F",
  lightColor = "#FFFFFF",
  fallbackSrc,
}: QrCodeImageProps) {
  const [src, setSrc] = useState<string>("");

  useEffect(() => {
    let active = true;
    const clean = value.trim();
    if (!clean) {
      setSrc("");
      return;
    }

    renderQrSvgDataUrl(clean, {
      margin,
      errorCorrectionLevel,
      darkColor,
      lightColor,
    })
      .then((dataUrl) => {
        if (active) setSrc(dataUrl);
      })
      .catch(() => {
        if (active && fallbackSrc) setSrc(fallbackSrc);
      });

    return () => {
      active = false;
    };
  }, [value, margin, errorCorrectionLevel, darkColor, lightColor, fallbackSrc]);

  const resolvedSrc = src || fallbackSrc || "";

  if (!resolvedSrc) {
    return (
      <div
        className={`${className} bg-surface-alt animate-pulse flex items-center justify-center`}
        aria-label={alt}
      />
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      width={176}
      height={176}
      draggable={false}
      className={`${className} block select-none`}
      style={{ imageRendering: "pixelated" }}
    />
  );
}
