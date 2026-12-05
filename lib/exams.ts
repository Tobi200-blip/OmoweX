export const MAX_FILE_BYTES = 4 * 1024 * 1024; // Vercel limits a request to about 4.5MB

export const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  submitted: "Waiting for review",
  returned: "Returned for changes",
  approved: "Approved",
  sent_to_print: "Sent to print",
  printed: "Printed",
};

const TYPES: Record<string, { mime: string; magic: number[] }> = {
  pdf: { mime: "application/pdf", magic: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", magic: [0x50, 0x4b] }, // zip
  doc: { mime: "application/msword", magic: [0xd0, 0xcf, 0x11, 0xe0] },
};

/** Accepts PDF, Word (.docx, .doc). Checks the extension AND the file's first bytes, so a renamed file is refused. */
export function checkQuestionFile(name: string, bytes: Uint8Array): { ok: true; ext: string; mime: string } | { ok: false; error: string } {
  const ext = (name.split(".").pop() ?? "").toLowerCase();
  const t = TYPES[ext];
  if (!t) return { ok: false, error: "Upload a PDF or Word file (.pdf, .docx, .doc)." };
  if (bytes.length === 0) return { ok: false, error: "That file is empty." };
  if (bytes.length > MAX_FILE_BYTES) return { ok: false, error: "That file is too large. The limit is 4 MB." };
  if (!t.magic.every((b, i) => bytes[i] === b)) return { ok: false, error: `That doesn't look like a real ${ext.toUpperCase()} file.` };
  return { ok: true, ext, mime: t.mime };
}

/** A safe download name: letters, digits, dash, underscore. */
export function safeFileName(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80) || "questions";
}
