"use client";

import { CrashScreen, type CrashError } from "@/components/errors/CrashScreen";

// Next requires a default export for its error boundary files.
export default function PageError({ error }: Readonly<{ error: CrashError; reset: () => void }>) {
  return <CrashScreen error={error} />;
}
