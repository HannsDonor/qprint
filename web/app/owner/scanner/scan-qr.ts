import jsQR from "jsqr";

export function createQrReader() {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Could not start the QR reader in this browser.");

  return (source: CanvasImageSource, width: number, height: number) => {
    const scale = Math.min(1, 960 / Math.max(width, height));
    const scaledWidth = Math.max(1, Math.round(width * scale));
    const scaledHeight = Math.max(1, Math.round(height * scale));
    if (canvas.width !== scaledWidth) canvas.width = scaledWidth;
    if (canvas.height !== scaledHeight) canvas.height = scaledHeight;
    context.drawImage(source, 0, 0, scaledWidth, scaledHeight);
    const image = context.getImageData(0, 0, scaledWidth, scaledHeight);
    return jsQR(image.data, image.width, image.height)?.data ?? null;
  };
}

export async function readQrImage(file: File) {
  const image = await createImageBitmap(file);
  try {
    return createQrReader()(image, image.width, image.height);
  } finally {
    image.close();
  }
}
