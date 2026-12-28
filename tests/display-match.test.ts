import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MARKER_COLORS,
  matchCaptures,
  mergeCaptures,
  missingDisplays,
  pair,
  pairInOrder,
  pairLast,
  showsMarker,
  type MatchCapture,
  type MatchDisplay,
} from '../src/main/display-match';

const display = (
  id: number,
  [x, y]: [number, number],
  [width, height]: [number, number],
  scaleFactor = 1,
): MatchDisplay => ({ id, bounds: { x, y }, size: { width, height }, scaleFactor });

const capture = (id: string, [width, height]: [number, number], display_id = ''): MatchCapture => ({
  id,
  display_id,
  picture: { width, height },
});

// Two real desktops, as Electron 41 reports them. Pictures are scaled to the requested size.
const left = display(1518850499, [-1349, 0], [1349, 938], 1.75);
const primary = display(4230641529, [0, 0], [1920, 1080]);
// GitHub issue #5: the same resolution twice, at 125% and 100%.
const laptop = display(11, [0, 0], [1536, 864], 1.25);
const external = display(22, [-1920, 0], [1920, 1080]);

test('captures that name their display are matched by that name alone', () => {
  const { sources, displays, captures } = matchCaptures(
    [laptop, external],
    [capture('screen:0:0', [1920, 1080], '22'), capture('screen:1:0', [1920, 1080], '11')],
  );
  assert.deepEqual(
    [...sources],
    [
      [11, 'screen:1:0'],
      [22, 'screen:0:0'],
    ],
  );
  assert.deepEqual([displays, captures], [[], []]);
});

test('unnamed captures are matched by shape, whatever the order of the two lists', () => {
  // Windows lists the primary display first here, screen.getAllDisplays() the left one:
  // matching by position would swap the two pictures.
  const { sources, displays } = matchCaptures(
    [left, primary],
    [capture('screen:0:0', [2361, 1328]), capture('screen:8:0', [2361, 1641])],
  );
  assert.equal(sources.get(primary.id), 'screen:0:0');
  assert.equal(sources.get(left.id), 'screen:8:0');
  assert.deepEqual(displays, []);
});

test('monitors of the same shape are never guessed from their pictures', () => {
  const same = matchCaptures(
    [laptop, external],
    [capture('screen:0:0', [1920, 1080]), capture('screen:1:0', [1920, 1080])],
  );
  assert.equal(same.sources.size, 0);
  assert.equal(same.displays.length, 2);
  assert.equal(same.captures.length, 2);

  // Pictures are scaled, so Full HD and 4K look alike too.
  const uhd = display(33, [1920, 0], [1920, 1080], 2);
  const scaled = [capture('screen:0:0', [3840, 2160]), capture('screen:1:0', [3840, 2160])];
  assert.equal(matchCaptures([primary, uhd], scaled).sources.size, 0);

  // 21:9 monitors come in slightly different shapes, too close to rely on.
  const wide = display(44, [0, 0], [3440, 1440]);
  const wider = display(55, [3440, 0], [2560, 1080]);
  const close = [capture('screen:0:0', [3440, 1440]), capture('screen:1:0', [3413, 1440])];
  assert.equal(matchCaptures([wide, wider], close).sources.size, 0);
});

test('one marked monitor is enough to tell two of the same shape apart', () => {
  const matching = matchCaptures(
    [laptop, external],
    [capture('screen:0:0', [1920, 1080]), capture('screen:1:0', [1920, 1080])],
  );
  pair(matching, laptop, matching.captures[1]); // The marker was seen in the second capture.
  pairLast(matching);
  assert.equal(matching.sources.get(laptop.id), 'screen:1:0');
  assert.equal(matching.sources.get(external.id), 'screen:0:0');
  assert.deepEqual([matching.displays, matching.captures], [[], []]);
});

test('a different third monitor is matched by shape while two alike wait for a marker', () => {
  const { sources, displays } = matchCaptures(
    [left, laptop, external],
    [
      capture('screen:0:0', [2361, 1328]),
      capture('screen:1:0', [2361, 1641]),
      capture('screen:2:0', [2361, 1328]),
    ],
  );
  assert.deepEqual([...sources], [[left.id, 'screen:1:0']]);
  assert.deepEqual(displays, [laptop, external]);
});

test('a single display needs neither a name nor a matching shape', () => {
  const { sources } = matchCaptures([primary], [capture('screen:3:0', [800, 600])]);
  assert.equal(sources.get(primary.id), 'screen:3:0');
});

test('the last unnamed capture belongs to the last display', () => {
  const { sources } = matchCaptures(
    [laptop, external],
    [capture('screen:0:0', [1920, 1080], '11'), capture('screen:1:0', [1920, 1080])],
  );
  assert.equal(sources.get(external.id), 'screen:1:0');
});

test('a display that was not captured stays without a picture', () => {
  // DirectX may work for one monitor only; the other one is then missing from the list.
  const { sources, displays, captures } = matchCaptures(
    [laptop, external],
    [capture('screen:1:0', [1920, 1080], '22')],
  );
  assert.deepEqual([...sources], [[external.id, 'screen:1:0']]);
  assert.deepEqual(displays, [laptop]);
  assert.deepEqual(captures, []);
});

test('displays that DirectX capture leaves out are noticed, in either direction', () => {
  const one = capture('screen:0:0', [1920, 1080], '11');
  const other = capture('screen:1:0', [1920, 1080], '22');
  assert.deepEqual(missingDisplays([laptop, external], [one]), [external]);
  assert.deepEqual(missingDisplays([laptop, external], [other, other]), [laptop]);
  assert.deepEqual(missingDisplays([laptop, external], [one, other]), []);
  assert.deepEqual(missingDisplays([laptop], [one]), []);
  // Captures through GDI carry no names and there is one for every display: nothing is missing.
  assert.deepEqual(
    missingDisplays(
      [laptop, external],
      [capture('screen:0:0', [1920, 1080]), capture('screen:1:0', [1920, 1080])],
    ),
    [],
  );
  // Names that fit no display: the captures are matched in other ways, so nothing is missing.
  const strange = [
    capture('screen:0:0', [1920, 1080], '98'),
    capture('screen:1:0', [1920, 1080], '99'),
  ];
  assert.deepEqual(missingDisplays([laptop, external], strange), []);
  assert.deepEqual(missingDisplays([laptop, external], [one, strange[1]]), []);
  assert.equal(matchCaptures([laptop], [strange[0]]).sources.get(laptop.id), 'screen:0:0');
  // No capture at all is a failure of its own, reported by the snip.
  assert.deepEqual(missingDisplays([laptop, external], []), []);
});

test('a name found by any of the requests is used for all of them', () => {
  const merged = mergeCaptures([
    capture('screen:0:0', [2361, 1328]),
    capture('screen:8:0', [2361, 1641]),
    capture('screen:0:0', [1920, 1080], '4230641529'),
    capture('screen:8:0', [1554, 1080]),
  ]);
  assert.deepEqual(
    merged.map(({ id, display_id }) => [id, display_id]),
    [
      ['screen:0:0', '4230641529'],
      ['screen:8:0', ''],
    ],
  );
});

test('captures without a picture are left out, so a failed capture is reported at once', () => {
  assert.deepEqual(
    mergeCaptures([capture('screen:0:0', [0, 0]), capture('screen:1:0', [0, 0])]),
    [],
  );
  const [kept] = mergeCaptures([
    capture('screen:0:0', [0, 0], '11'),
    capture('screen:0:0', [1920, 1080]),
  ]);
  assert.deepEqual(kept, capture('screen:0:0', [1920, 1080]));
});

test('without any marker the primary display gets the first capture', () => {
  const captures = [capture('screen:0:0', [1920, 1080]), capture('screen:1:0', [1920, 1080])];
  const matching = matchCaptures([external, laptop], captures);
  pairInOrder(matching);
  assert.equal(matching.sources.get(laptop.id), 'screen:0:0');
  assert.equal(matching.sources.get(external.id), 'screen:1:0');

  const fewer = matchCaptures([external, laptop, primary], captures.slice(0, 1));
  pairInOrder(fewer);
  assert.equal(fewer.sources.size, 1);
});

/** BGRA pixels of a picture corner: rows of cells in the given #rrggbb colours. */
function corner(colors: readonly string[], cell: number, outside = '#f1f1f1') {
  const width = Math.ceil(colors.length * cell);
  const height = Math.ceil(cell);
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = colors[Math.floor((x + 0.5) / cell)] ?? outside;
      const [red, green, blue] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
      pixels.set([blue, green, red, 255], (y * width + x) * 4);
    }
  }
  return { pixels, width };
}

test('the marker is read at every display scale', () => {
  for (const scale of [1, 1.25, 1.5, 1.75, 2, 2.25, 3, 5]) {
    const { pixels, width } = corner(MARKER_COLORS, 4 * scale);
    assert.equal(showsMarker(pixels, width, 4 * scale), true, `${scale * 100}%`);
  }
});

test('the marker is recognized in the colours that monitors with a profile capture', () => {
  // Measured with GDI on a calibrated monitor, then the values of a wide-gamut one.
  for (const [magenta, green] of [
    ['#f61ffc', '#45fb1e'],
    ['#fd00fd', '#00fd00'],
    ['#ea33f7', '#75fb4c'],
  ]) {
    const { pixels, width } = corner([magenta, green, magenta], 4);
    assert.equal(showsMarker(pixels, width, 4), true, `${magenta} ${green}`);
  }
});

test('other content in the corner is not taken for the marker', () => {
  for (const colors of [
    ['#f1f1f1', '#f1f1f1', '#f1f1f1'], // The marker window before it has painted.
    ['#000000', '#ffffff', '#000000'],
    ['#00ff00', '#ff00ff', '#00ff00'],
    ['#ff00ff', '#ff00ff', '#ff00ff'],
    ['#00ff00', '#00ff00', '#00ff00'],
    ['#ff00ff', '#00ff00', '#f1f1f1'],
    ['#c678dd', '#98c379', '#c678dd'], // Syntax colours of a code editor.
  ]) {
    const { pixels, width } = corner(colors, 4);
    assert.equal(showsMarker(pixels, width, 4), false, colors.join(' '));
  }
  assert.equal(showsMarker(new Uint8Array(0), 0, 0), false, 'an empty picture');
  const { pixels } = corner(MARKER_COLORS, 4);
  assert.equal(showsMarker(pixels, 8, 4), false, 'a picture smaller than the marker');
});
