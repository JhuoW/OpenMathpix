import {
  BaseWindow,
  desktopCapturer,
  screen,
  View,
  type DesktopCapturerSource,
  type Display,
} from 'electron';
import { nativeSize } from './capture-geometry';
import {
  MARKER_CELL,
  MARKER_COLORS,
  matchCaptures,
  mergeCaptures,
  pair,
  pairInOrder,
  pairLast,
  showsMarker,
} from './display-match';

/** A marker is usually on screen, and in the captures, after 0.3 s. */
const MARKER_TIMEOUT_MS = 1000;

/** Show the marker in the top-left corner of a display, above everything, without focus. */
function showMarker(display: Display): BaseWindow {
  const bounds = {
    x: display.bounds.x,
    y: display.bounds.y,
    width: MARKER_COLORS.length * MARKER_CELL,
    height: MARKER_CELL,
  };
  const window = new BaseWindow({
    ...bounds,
    show: false,
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
  });
  MARKER_COLORS.forEach((color, position) => {
    const cell = new View();
    cell.setBackgroundColor(color);
    cell.setBounds({ x: position * MARKER_CELL, y: 0, width: MARKER_CELL, height: MARKER_CELL });
    window.contentView.addChildView(cell);
  });
  // A window created from another display's scale factor is sized for that display.
  window.setBounds(bounds);
  // Windows makes the window at least about 32 x 39 pixels large; show no more than the strip.
  window.setShape([{ x: 0, y: 0, width: bounds.width, height: bounds.height }]);
  window.setAlwaysOnTop(true, 'screen-saver');
  window.showInactive();
  return window;
}

function hasMarker(source: DesktopCapturerSource, display: Display): boolean {
  const cell = (MARKER_CELL * source.thumbnail.getSize().width) / display.size.width;
  const corner = source.thumbnail.crop({
    x: 0,
    y: 0,
    width: Math.ceil(MARKER_COLORS.length * cell),
    height: Math.ceil(cell),
  });
  return showsMarker(corner.toBitmap(), corner.getSize().width, cell);
}

/** Mark one display and return the id of the capture that shows the marker. */
async function findCapture(display: Display): Promise<string | undefined> {
  const marker = showMarker(display);
  try {
    const deadline = Date.now() + MARKER_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const sources = await desktopCapturer
        .getSources({ types: ['screen'], thumbnailSize: nativeSize(display) })
        .catch((): DesktopCapturerSource[] => []);
      const source =
        // DirectX may have become available in the meantime.
        sources.find((s) => s.display_id === String(display.id)) ??
        sources.find((s) => hasMarker(s, display));
      if (source) return source.id;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return undefined;
  } finally {
    marker.destroy();
  }
}

/** What the markers showed, kept so that only the first snip with these displays needs them. */
let identified: { arrangement: string; sources: Map<number, string> } | undefined;
let displayChanges: number | undefined;

/** Windows may number the monitors anew whenever one is added, removed or changed. */
function watchDisplays(): void {
  if (displayChanges !== undefined) return;
  displayChanges = 0;
  const forget = () => {
    displayChanges = (displayChanges ?? 0) + 1;
    identified = undefined;
  };
  screen.on('display-added', forget);
  screen.on('display-removed', forget);
  screen.on('display-metrics-changed', forget);
}

/**
 * Windows: the id of the capture for each display, also when Electron cannot name the display
 * of a capture (see display-match.ts). Shows nothing and returns at once in the normal case.
 */
export async function matchCapturesToDisplays(
  displays: Display[],
  sources: DesktopCapturerSource[],
): Promise<Map<number, string>> {
  const captures = mergeCaptures(
    sources.map(({ id, display_id, thumbnail }) => ({
      id,
      display_id,
      picture: thumbnail.getSize(),
    })),
  );
  const matching = matchCaptures(displays, captures);
  if (matching.displays.length === 0 || matching.captures.length === 0) return matching.sources;

  watchDisplays();
  const arrangement = JSON.stringify([
    displays.map(({ id, bounds, scaleFactor }) => [id, bounds, scaleFactor]),
    captures.map(({ id }) => id),
  ]);
  if (identified?.arrangement === arrangement) return identified.sources;

  const changesBefore = displayChanges;
  try {
    for (const display of matching.displays) {
      if (!matching.displays.includes(display)) continue; // It was the last one left over.
      const id = await findCapture(display);
      const capture = matching.captures.find((candidate) => candidate.id === id);
      if (!capture) continue;
      pair(matching, display, capture);
      pairLast(matching);
    }
  } catch (error) {
    console.warn('Could not mark the displays:', error);
  }
  if (matching.displays.length > 0 && matching.captures.length > 0) {
    console.warn('Could not tell which capture shows which display; guessing by their order.');
    pairInOrder(matching);
  } else if (displayChanges === changesBefore) {
    identified = { arrangement, sources: matching.sources };
  }
  return matching.sources;
}
