const uploadExtensions = [".pdf", ".docx", ".jpg", ".jpeg", ".png"];
export const acceptedUploadTypes = uploadExtensions.join(",");

export function uploadExtension(filename: string) {
  const extension = filename.slice(filename.lastIndexOf(".")).toLowerCase();
  return uploadExtensions.includes(extension) ? extension : null;
}

function printFilename(file: File) {
  return file.name.replace(/\.[^.]+$/, "") + ".pdf";
}

export async function preparePrintUpload(file: File, extension: string, signal: AbortSignal): Promise<{ file: File; thumbnail?: string }> {
  if (extension === ".pdf") return { file };
  if (extension === ".docx") {
    const response = await fetch("/api/orders/prepare-word", { method: "POST", body: file, signal });
    if (!response.ok) {
      const details = await response.json().catch(() => null);
      throw new Error(details?.error ?? "Word conversion is unavailable. Try uploading a PDF.");
    }
    return { file: new File([await response.blob()], printFilename(file), { type: "application/pdf" }) };
  }

  try {
    const png = extension === ".png";
    const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const expected = png ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
    if (!expected.every((value, index) => signature[index] === value)) throw new Error("Invalid image");
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    let image: Blob;
    let thumbnail: string | undefined;
    try {
      const scale = Math.min(1, 4200 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Image drawing is unavailable");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const thumb = document.createElement("canvas");
      const thumbScale = Math.min(1, 96 / Math.max(canvas.width, canvas.height));
      thumb.width = Math.max(1, Math.round(canvas.width * thumbScale));
      thumb.height = Math.max(1, Math.round(canvas.height * thumbScale));
      const thumbContext = thumb.getContext("2d");
      if (thumbContext) {
        thumbContext.drawImage(canvas, 0, 0, thumb.width, thumb.height);
        thumbnail = thumb.toDataURL("image/webp", .75);
      }
      image = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Image encoding failed")), png ? "image/png" : "image/jpeg", 0.96);
      });
    } finally {
      bitmap.close();
    }

    const { PDFDocument } = await import("pdf-lib");
    const pdf = await PDFDocument.create();
    const bytes = await image.arrayBuffer();
    const picture = await (png ? pdf.embedPng(bytes) : pdf.embedJpg(bytes));
    // Leave sheet sizing to Print settings while preserving the image's proportions.
    const { width, height } = picture.scale(720 / Math.max(picture.width, picture.height));
    const page = pdf.addPage([width, height]);
    page.drawImage(picture, { x: 0, y: 0, width, height });
    return { file: new File([new Uint8Array(await pdf.save())], printFilename(file), { type: "application/pdf" }), thumbnail };
  } catch {
    throw new Error("This image could not be opened. Save it as a JPG or PNG and try again.");
  }
}
