import { Buffer } from "node:buffer";
import type { Locator } from "@playwright/test";
import { loadJsQR } from "./external-journey-loaders";

// Decode a rendered QR from rasterized pixels, as a phone camera would,
// never from a DOM value. The SVG may embed a data: image (a centre logo).
export async function decodeRenderedQr(qr: Locator, side = 352): Promise<string | undefined> {
  const pixels = await qr.evaluate(async (element, size) => {
    if (!(element instanceof SVGSVGElement) || element.querySelector("script, foreignObject")) {
      throw new Error("Expected a self-contained QR SVG.");
    }
    const source = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(element)], { type: "image/svg+xml" }),
    );
    try {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("QR canvas unavailable.");
      context.fillStyle = "white";
      context.fillRect(0, 0, size, size);
      context.drawImage(image, 0, 0, size, size);
      const bytes = context.getImageData(0, 0, size, size).data;
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      return btoa(binary);
    } finally {
      URL.revokeObjectURL(source);
    }
  }, side);
  return loadJsQR()(new Uint8ClampedArray(Buffer.from(pixels, "base64")), side, side)?.data;
}
