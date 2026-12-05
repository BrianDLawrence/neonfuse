"use client";

import { bodyFont, displayFont } from "@/app/fonts";
import { CrashScreen, type CrashError } from "@/components/errors/CrashScreen";
import "./globals.css";

// Catches errors in the root layout itself, so it renders its own document.
// Next requires a default export for its error boundary files.
export default function GlobalError({ error }: Readonly<{ error: CrashError; reset: () => void }>) {
  return (
    <html className={`${displayFont.variable} ${bodyFont.variable}`} lang="en">
      <body>
        <CrashScreen error={error} />
      </body>
    </html>
  );
}
