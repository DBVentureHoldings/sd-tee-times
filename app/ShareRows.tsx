"use client";

import { useEffect, useRef, useState } from "react";
import { track } from "@vercel/analytics";
import { courseShareUrl, shareOrCopy } from "@/lib/share";

/**
 * "Send to my foursome": one document-level click listener for every tee
 * row's share button (button.tee-share, rendered by TeeTimeRowItem with
 * `share`). The rows stay server-rendered markup; this is the only client
 * code, mounted once per page.
 *
 * The button carries the share text (data-share), the course slug and the
 * day. The link is the course's static page with utm params and the day's
 * anchor (lib/share.ts). Phones get the native share sheet; elsewhere the
 * text and link are copied and a "Link copied" note shows for 2 seconds.
 */
export function ShareRows() {
  const [note, setNote] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onClick = async (e: MouseEvent) => {
      const btn = (e.target as Element | null)?.closest<HTMLButtonElement>(
        "button[data-share]",
      );
      if (!btn) return;
      e.preventDefault();
      const text = btn.dataset.share ?? "";
      const course = btn.dataset.shareCourse ?? "";
      const day = btn.dataset.shareDay ?? null;
      if (!course) return;
      track("Share", { from: "tee-row", course });
      const result = await shareOrCopy({
        title: "SD Tee Times",
        text,
        url: courseShareUrl(course, day, "tee-row"),
      });
      if (result === "copied" || result === "failed") {
        setNote(result === "copied" ? "Link copied" : "Could not copy the link");
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setNote(""), 2000);
      }
    };
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("click", onClick);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return (
    <div role="status" aria-live="polite" className="share-toast-wrap">
      {note && <p className="share-toast">{note}</p>}
    </div>
  );
}
