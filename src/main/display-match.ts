import { nativeSize } from './capture-geometry';

/*
 * Which screen capture shows which display.
 *
 * desktopCapturer normally says so (`display_id`), but on Windows only while DirectX desktop
 * duplication works. Windows refuses that to an app running on a laptop's discrete GPU, for
 * example, or while four other programs (recorders, remote control) are using it. Chromium then
 * captures through GDI: the pictures are fine, but every display_id is empty. The order does not
 * help either, because the captures and screen.getAllDisplays() are listed differently.
 *
 * What still tells monitors apart is the shape of their pictures and, for monitors of the same
 * shape, a marker shown on one of them for a moment (see display-marker.ts).
 */

interface Size {
  width: number;
  height: number;
}

export interface MatchDisplay {
  id: number;
  bounds: { x: number; y: number };
  size: Size;
  scaleFactor: number;
}

export interface MatchCapture {
  id: string;
  display_id: string;
  /** Size of the picture: the screen, scaled to fit the size that was asked for. */
  picture: Size;
}

/** The capture found for each display so far, and what is still to be matched. */
export interface Matching<D extends MatchDisplay> {
  sources: Map<number, string>;
  displays: D[];
  captures: MatchCapture[];
}

/** Rounding to whole device-independent pixels changes a shape by up to about 0.3%. */
const SHAPE_TOLERANCE = 0.005;

function similarShape(a: Size, b: Size, tolerance: number): boolean {
  return Math.abs((a.width * b.height) / (a.height * b.width) - 1) <= tolerance;
}

export function pair<D extends MatchDisplay>(
  matching: Matching<D>,
  display: D,
  capture: MatchCapture,
): void {
  matching.sources.set(display.id, capture.id);
  matching.displays = matching.displays.filter((other) => other !== display);
  matching.captures = matching.captures.filter((other) => other !== capture);
}

/** One display and one capture that are left over belong together. */
export function pairLast<D extends MatchDisplay>(matching: Matching<D>): void {
  if (matching.displays.length === 1 && matching.captures.length === 1)
    pair(matching, matching.displays[0], matching.captures[0]);
}

/**
 * Several requests (one per resolution) return the same captures; any of them may be named.
 * A capture without a picture is of no use to any display.
 */
export function mergeCaptures(captures: readonly MatchCapture[]): MatchCapture[] {
  const merged = new Map<string, MatchCapture>();
  for (const capture of captures) {
    if (capture.picture.width === 0 || capture.picture.height === 0) continue;
    const known = merged.get(capture.id);
    if (!known) merged.set(capture.id, { ...capture });
    else if (!known.display_id) known.display_id = capture.display_id;
  }
  return [...merged.values()];
}

/** Match by display_id, then by shape where only one display and one capture have that shape. */
export function matchCaptures<D extends MatchDisplay>(
  displays: readonly D[],
  captures: readonly MatchCapture[],
): Matching<D> {
  const matching: Matching<D> = {
    sources: new Map(),
    displays: [...displays],
    captures: [...captures],
  };
  for (const display of displays) {
    const named = matching.captures.find((capture) => capture.display_id === String(display.id));
    if (named) pair(matching, display, named);
  }

  const { displays: unmatched, captures: unnamed } = matching;
  for (const display of unmatched) {
    const shape = nativeSize(display);
    const alike = unnamed.filter(({ picture }) => similarShape(picture, shape, SHAPE_TOLERANCE));
    // A wider tolerance here, so that no picture can pass for two displays that are not rivals.
    const rivals = unmatched.filter((other) =>
      similarShape(nativeSize(other), shape, 3 * SHAPE_TOLERANCE),
    );
    if (alike.length === 1 && rivals.length === 1) pair(matching, display, alike[0]);
  }
  pairLast(matching);
  return matching;
}

/**
 * Displays that DirectX capture leaves out: each capture names one of the displays, but some
 * display is not named. Captures without a name, or with one that fits no display, say nothing
 * about this. (GDI captures have no names, and there is one for every display.)
 */
export function missingDisplays<D extends { id: number }>(
  displays: readonly D[],
  captures: readonly { display_id: string }[],
): D[] {
  const known = new Set(displays.map(({ id }) => String(id)));
  if (captures.length === 0 || captures.some(({ display_id }) => !known.has(display_id))) return [];
  return displays.filter(({ id }) => !captures.some((c) => c.display_id === String(id)));
}

/**
 * Last resort if no marker could be seen: a guess, in order and with the primary display first.
 * A wrong guess shows the monitors' pictures swapped, but the user still gets what they select.
 */
export function pairInOrder<D extends MatchDisplay>(matching: Matching<D>): void {
  const isPrimary = ({ bounds }: D) => bounds.x === 0 && bounds.y === 0;
  const displays = [...matching.displays].sort(
    (a, b) => Number(isPrimary(b)) - Number(isPrimary(a)),
  );
  const { captures } = matching;
  displays.slice(0, captures.length).forEach((display, index) => {
    pair(matching, display, captures[index]);
  });
}

const MAGENTA = '#ff00ff';
const GREEN = '#00ff00';

/** The marker is a strip of these cells in the top-left corner of a display. */
export const MARKER_COLORS: readonly string[] = [MAGENTA, GREEN, MAGENTA];

/** Side of a cell in device-independent pixels. */
export const MARKER_CELL = 4;

/**
 * Colour profiles change what is captured (pure green came back as #45fb1e), so only the
 * difference between the green channel and the other two counts.
 */
const MIN_CONTRAST = 64;

/**
 * Whether the top-left corner of a picture shows the marker. `pixels` are the corner's BGRA
 * bytes, `width` is its width and `cell` the side of a marker cell, both in picture pixels.
 */
export function showsMarker(pixels: Uint8Array, width: number, cell: number): boolean {
  return MARKER_COLORS.every((color, position) => {
    const x = Math.floor((position + 0.5) * cell);
    if (x >= width) return false;
    const offset = (Math.floor(cell / 2) * width + x) * 4;
    const [blue, green, red] = pixels.subarray(offset, offset + 3);
    return color === MAGENTA
      ? Math.min(red, blue) - green >= MIN_CONTRAST
      : green - Math.max(red, blue) >= MIN_CONTRAST;
  });
}
