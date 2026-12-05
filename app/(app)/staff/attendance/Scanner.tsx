"use client";
import { useEffect, useRef, useState } from "react";
import { showToast } from "@/components/Toast";
import { btnSmall, input } from "@/lib/ui";
import { scanStaff } from "./actions";

type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

/**
 * Gate scanner. Works three ways: a USB or Bluetooth scanner (it types the code and presses Enter),
 * the device camera (where the browser supports it), or pasting a code by hand.
 */
export default function Scanner() {
  const [last, setLast] = useState<{ ok: boolean; text: string } | null>(null);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const lastCode = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const field = useRef<HTMLInputElement>(null);
  const supported = typeof window !== "undefined" && "BarcodeDetector" in window;

  async function submit(code: string) {
    const now = Date.now();
    if (lastCode.current.code === code && now - lastCode.current.at < 4000) return; // same QR still in view
    lastCode.current = { code, at: now };
    setBusy(true);
    const fd = new FormData();
    fd.set("code", code);
    const r = await scanStaff({}, fd);
    setBusy(false);
    setLast({ ok: !r.error, text: (r.error ?? r.message) as string });
    showToast(r.error ? "error" : "success", (r.error ?? r.message) as string);
    field.current?.focus();
  }

  useEffect(() => {
    if (!camera) return;
    let stop = false;
    let stream: MediaStream | null = null;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const Det = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
        const det = new Det({ formats: ["qr_code"] });
        while (!stop) {
          const found = await det.detect(video.current).catch(() => []);
          if (found[0]?.rawValue) await submit(found[0].rawValue);
          await new Promise((r) => setTimeout(r, 400));
        }
      } catch {
        showToast("error", "Could not start the camera. Allow camera access, or use a scanner or type the code.");
        setCamera(false);
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [camera]);

  return (
    <div className="space-y-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const el = field.current!;
          const v = el.value.trim();
          el.value = "";
          if (v) void submit(v);
        }}
        className="flex gap-2"
      >
        <input ref={field} autoFocus aria-label="Scan or type a staff code" placeholder="Scan a staff QR here" className={`${input} flex-1`} autoComplete="off" />
        <button className={btnSmall} disabled={busy}>Record</button>
      </form>
      {supported && (
        <button type="button" className={btnSmall} onClick={() => setCamera((v) => !v)}>
          {camera ? "Stop camera" : "Use camera"}
        </button>
      )}
      {camera && <video ref={video} muted playsInline className="w-full max-w-sm rounded-lg bg-black" />}
      {last && (
        <p role="status" className={`rounded-lg px-3 py-2 text-base font-medium ${last.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"}`}>
          {last.text}
        </p>
      )}
    </div>
  );
}
