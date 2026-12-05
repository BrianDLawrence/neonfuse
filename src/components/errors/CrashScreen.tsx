"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { LegalLinks } from "@/components/legal/LegalPage";

export type CrashError = Error & { digest?: string };

type DeviceDetails = { device: string; screen: string; time: string };

let cachedDetails: DeviceDetails | undefined;

// Read once on the client. The crash screen can also be server-rendered, where
// there is no navigator, so the server snapshot is empty and fills in on hydration.
function readDeviceDetails(): DeviceDetails {
  cachedDetails ??= {
    device: navigator.userAgent,
    screen: `${window.innerWidth} × ${window.innerHeight} at ${window.devicePixelRatio}x`,
    time: new Date().toISOString()
  };
  return cachedDetails;
}

function subscribeToNothing() {
  return () => undefined;
}

/**
 * Replaces Next's blank "Application error" page. A tester in Discord can't
 * open devtools, so the screen shows what broke and on which device, ready to
 * screenshot, plus a reload.
 */
export function CrashScreen({ error }: Readonly<{ error: CrashError }>) {
  const reloadButton = useRef<HTMLButtonElement>(null);
  const details = useSyncExternalStore(subscribeToNothing, readDeviceDetails, () => undefined);

  useEffect(() => {
    console.error(error);
    reloadButton.current?.focus();
  }, [error]);

  return (
    <main className="auth-gate crash-gate">
      <section aria-labelledby="crash-title" className="auth-panel crash-panel" role="alert">
        <p className="auth-kicker">Neon Fuse // System fault</p>
        <h1 id="crash-title">Fuse blown</h1>
        <p className="auth-copy">
          Something in the game stopped working, so this screen couldn&apos;t load. Reload to try again. If it
          keeps happening, send a screenshot of this screen to the developer.
        </p>
        <dl className="crash-details">
          <div>
            <dt>Error</dt>
            <dd className="crash-message">{error.message || error.name || "Unknown error"}</dd>
          </div>
          {error.digest ? (
            <div>
              <dt>Reference</dt>
              <dd>{error.digest}</dd>
            </div>
          ) : null}
          <div>
            <dt>Device</dt>
            <dd>{details?.device ?? "…"}</dd>
          </div>
          <div>
            <dt>Screen</dt>
            <dd>{details?.screen ?? "…"}</dd>
          </div>
          <div>
            <dt>Time</dt>
            <dd>{details?.time ?? "…"}</dd>
          </div>
        </dl>
        <button
          className="command-button auth-discord-button"
          onClick={() => window.location.reload()}
          ref={reloadButton}
          type="button"
        >
          Reload Neon Fuse
        </button>
        <LegalLinks className="auth-legal-links" />
      </section>
    </main>
  );
}
