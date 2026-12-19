import { describe, expect, it } from "vitest";
import { renderQrSvgDataUrl } from "@/components/hig/QrCodeImage";

describe("QrCodeImage SVG generator (Portal-safe & canvas-free)", () => {
  it("generates a valid data:image/svg+xml URI without requiring a mounted HTMLCanvasElement", async () => {
    const uri = await renderQrSvgDataUrl("https://airapay-app.vercel.app/join?code=AIRAP-AWT3EZ2T", {
      errorCorrectionLevel: "H",
    });

    expect(uri.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    const decodedSvg = decodeURIComponent(uri.replace("data:image/svg+xml;charset=utf-8,", ""));
    expect(decodedSvg).toContain("<svg");
    expect(decodedSvg).toContain("</svg>");
    expect(decodedSvg).toContain("#1D1D1F");
  });

  it("returns empty string for blank values without throwing", async () => {
    expect(await renderQrSvgDataUrl("   ")).toBe("");
  });
});
