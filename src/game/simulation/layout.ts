// Pure viewport geometry — engine-agnostic, not a game rule. Lives here so it can
// be unit-tested without Phaser. Computes how to scale and center the fixed-size
// arena board inside an arbitrary viewport (and optional reserved control band).

export type BoardFit = {
  zoom: number;
  offsetX: number;
  offsetY: number;
};

export type ReservedSpace = {
  // Total horizontal space to set aside (e.g. side controls in landscape).
  reservedWidth?: number;
  // Total vertical space to set aside (e.g. a bottom control band in portrait).
  reservedHeight?: number;
};

export function computeBoardFit(
  viewportWidth: number,
  viewportHeight: number,
  boardWidth: number,
  boardHeight: number,
  { reservedWidth = 0, reservedHeight = 0 }: ReservedSpace = {}
): BoardFit {
  const availableWidth = Math.max(0, viewportWidth - Math.max(0, reservedWidth));
  const availableHeight = Math.max(0, viewportHeight - Math.max(0, reservedHeight));

  if (boardWidth <= 0 || boardHeight <= 0 || availableWidth <= 0 || availableHeight <= 0) {
    return { zoom: 1, offsetX: 0, offsetY: 0 };
  }

  // Never upscale past native size — keeps the board crisp and desktop unchanged.
  const zoom = Math.min(1, availableWidth / boardWidth, availableHeight / boardHeight);
  const offsetX = (viewportWidth - boardWidth * zoom) / 2;
  const offsetY = (availableHeight - boardHeight * zoom) / 2;

  return { zoom, offsetX, offsetY };
}

export type ReservedBands = {
  reservedTop: number;
  reservedBottom: number;
  reservedSides: number;
};

export type ReservedBandsConfig = {
  // Widths/heights below these thresholds are treated as a phone (must mirror the
  // CSS @media breakpoints in globals.css).
  mobileBreakpoint: number;
  landscapeMaxHeight: number;
  // Space the HUD chrome / touch controls occupy (must mirror the CSS sizes).
  hudTopPx: number;
  touchBandPx: number;
  touchTabletBandPx: number;
  touchSidePx: number;
  touchTabletSidePx: number;
};

export const DEFAULT_RESERVED_BANDS_CONFIG: ReservedBandsConfig = {
  mobileBreakpoint: 760,
  landscapeMaxHeight: 520,
  hudTopPx: 120,
  touchBandPx: 176,
  touchTabletBandPx: 224,
  touchSidePx: 150,
  touchTabletSidePx: 210
};

/**
 * The HUD and touch-control bands as the page actually lays them out, in CSS
 * pixels: the HUD's bottom edge, and the distance from the touch controls' top
 * edge to the bottom of the screen. They include the device's safe areas, which
 * fixed values can't know.
 */
export type MeasuredBands = {
  top?: number;
  bottom?: number;
};

export type ReservedBandsOptions = {
  isPlayer: boolean;
  touchControlsVisible: boolean;
  measured?: MeasuredBands;
};

export type ArenaBoardFit = BoardFit & ReservedBands;
export type ArenaBoardFitOptions = Pick<ReservedBandsOptions, "touchControlsVisible" | "measured">;

// How much room the HUD + on-screen touch controls need so the camera can keep the
// board fully visible: in portrait a top band for the HUD plus (when playing) a
// bottom band for the D-pad; in landscape, (when playing) side bands for the
// controls. Pure so it can be unit-tested at the real visible viewport sizes.
//
// The config values are fallbacks that mirror globals.css. When the page has
// measured the real HUD and control bands (see MeasuredBands), the portrait bands
// use those instead, so a taller HUD, a bigger D-pad or a phone's safe areas never
// cover the board. Landscape and desktop keep the board under the measured HUD
// strip too; with no measurement they reserve no top band, as before.
export function computeReservedBands(
  viewportWidth: number,
  viewportHeight: number,
  { isPlayer, touchControlsVisible, measured }: ReservedBandsOptions,
  config: ReservedBandsConfig = DEFAULT_RESERVED_BANDS_CONFIG
): ReservedBands {
  const isPortrait = viewportHeight >= viewportWidth;

  if (isPortrait && (viewportWidth <= config.mobileBreakpoint || touchControlsVisible)) {
    const touchBandPx =
      viewportWidth <= config.mobileBreakpoint ? config.touchBandPx : config.touchTabletBandPx;

    return {
      reservedTop: positiveOr(measured?.top, config.hudTopPx),
      reservedBottom: isPlayer && touchControlsVisible ? positiveOr(measured?.bottom, touchBandPx) : 0,
      reservedSides: 0
    };
  }

  if (!isPortrait && (viewportHeight <= config.landscapeMaxHeight || touchControlsVisible)) {
    const touchSidePx =
      viewportHeight <= config.landscapeMaxHeight ? config.touchSidePx : config.touchTabletSidePx;

    return {
      reservedTop: positiveOr(measured?.top, 0),
      reservedBottom: 0,
      reservedSides: isPlayer && touchControlsVisible ? touchSidePx * 2 : 0
    };
  }

  return { reservedTop: positiveOr(measured?.top, 0), reservedBottom: 0, reservedSides: 0 };
}

function positiveOr(value: number | undefined, fallback: number) {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Canonical arena fit used by every game mode. Keeping the reserved-band lookup
 * and board scaling together prevents individual Phaser scenes from drifting to
 * different board sizes at the same viewport.
 */
export function computeArenaBoardFit(
  viewportWidth: number,
  viewportHeight: number,
  boardWidth: number,
  boardHeight: number,
  options: ArenaBoardFitOptions
): ArenaBoardFit {
  // Reserve the playable mode's full control footprint for every mode. This is
  // intentionally mode-independent so local, bot-skirmish, and online boards
  // remain the same size when switching modes on the same device.
  const bands = computeReservedBands(viewportWidth, viewportHeight, {
    isPlayer: true,
    touchControlsVisible: options.touchControlsVisible,
    measured: options.measured
  });
  const fit = computeBoardFit(viewportWidth, viewportHeight, boardWidth, boardHeight, {
    reservedWidth: bands.reservedSides,
    reservedHeight: bands.reservedTop + bands.reservedBottom
  });

  return { ...fit, ...bands };
}

export type ArenaCameraPlan = ArenaBoardFit & {
  /** "fit" shows the whole board (today's path); "follow" tracks the player. */
  mode: "fit" | "follow";
};

// Desktop HUD footprint when the page has not measured it yet: the one-row stat
// strip and pause button on top, nothing at the bottom (menus live on the pause
// screen). Mirrors globals.css like DEFAULT_RESERVED_BANDS_CONFIG does.
export const DESKTOP_HUD_BANDS = { top: 72, bottom: 0 } as const;

export type FollowCameraOptions = ArenaBoardFitOptions & {
  cellSize: number;
  /**
   * Keep the desktop HUD clear of a board that doesn't fit between its rows.
   * ArenaScene opts in only for boards larger than the standard arena, so 13x11
   * framing is unchanged.
   */
  reserveDesktopHud?: boolean;
  /** Below this on-screen tile size the whole board is too small to read. */
  minTilePx?: number;
  /** In follow mode, roughly how many tiles stay visible around the player. */
  minVisibleCols?: number;
  minVisibleRows?: number;
};

/**
 * Picks how the arena camera frames a board. A board that still fits the
 * viewport at a readable tile size keeps the fit-to-screen path, so every 13x11
 * board (and large boards on roomy screens) is unchanged. Otherwise the camera
 * follows the player at a zoom that shows about minVisibleCols x minVisibleRows
 * tiles of the area left between the HUD and touch-control bands.
 */
export function computeFollowCamera(
  viewportWidth: number,
  viewportHeight: number,
  boardWidth: number,
  boardHeight: number,
  {
    cellSize,
    minTilePx = 26,
    minVisibleCols = 11,
    minVisibleRows = 9,
    reserveDesktopHud = false,
    ...fitOptions
  }: FollowCameraOptions
): ArenaCameraPlan {
  const arenaFit = computeArenaBoardFit(viewportWidth, viewportHeight, boardWidth, boardHeight, fitOptions);
  const noBands = arenaFit.reservedTop + arenaFit.reservedBottom + arenaFit.reservedSides === 0;
  const fitsNatively = boardWidth <= viewportWidth && boardHeight <= viewportHeight - DESKTOP_HUD_BANDS.top - DESKTOP_HUD_BANDS.bottom;
  const fit: ArenaBoardFit =
    reserveDesktopHud && noBands && !fitsNatively
      ? {
          ...computeBoardFit(viewportWidth, viewportHeight, boardWidth, boardHeight, {
            reservedHeight: DESKTOP_HUD_BANDS.top + DESKTOP_HUD_BANDS.bottom
          }),
          reservedTop: DESKTOP_HUD_BANDS.top,
          reservedBottom: DESKTOP_HUD_BANDS.bottom,
          reservedSides: 0
        }
      : arenaFit;

  if (fit.zoom * cellSize >= minTilePx) {
    return { ...fit, mode: "fit" };
  }

  const availableWidth = Math.max(1, viewportWidth - fit.reservedSides);
  const availableHeight = Math.max(1, viewportHeight - fit.reservedTop - fit.reservedBottom);
  const followZoom = Math.min(
    1,
    availableWidth / (minVisibleCols * cellSize),
    availableHeight / (minVisibleRows * cellSize)
  );

  return { ...fit, mode: "follow", zoom: Math.max(fit.zoom, followZoom) };
}
