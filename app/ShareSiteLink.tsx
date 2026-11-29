"use client";

import { useState } from "react";
import { track } from "@vercel/analytics";
import { SITE_SHARE_URL, shareOrCopy } from "@/lib/share";

/**
 * One line under a signup's success message: "Know someone who'd use this?
 * Share SD Tee Times". Shares the bare homepage with utm params only, which
 * stays on the static page (lib/share.ts). Styled for the green signup card.
 */
export function ShareSiteLink({ source }: { source: string }) {
  const [copied, setCopied] = useState(false);

  async function onShare() {
    track("Share", { from: "signup-success", source: source.slice(0, 100) });
    const result = await shareOrCopy({
      title: "SD Tee Times",
      text: "SD Tee Times lists open tee times at San Diego public golf courses, free.",
      url: SITE_SHARE_URL,
    });
    if (result === "copied") {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <p className="mt-2 text-[14.5px] leading-normal text-[#EDF3EC]">
      Know someone who&apos;d use this?{" "}
      <button
        type="button"
        onClick={onShare}
        className="-my-[11px] inline-block py-[11px] font-bold text-cream underline underline-offset-[3px]"
      >
        Share SD Tee Times
      </button>
      <span role="status" aria-live="polite">
        {copied ? " Link copied" : ""}
      </span>
    </p>
  );
}
