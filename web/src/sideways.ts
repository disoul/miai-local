// A phone held sideways at a live table.
//
// The viewer lays a table out two ways: an upright phone's (a canvas 656 wide, as wide as the window) and a desktop
// window's (1280 by 720, the table in the middle third of a wide pane, the whole of it fitted into the window). A
// phone held sideways gets the second, and with it a hand whose tiles are about 20 points wide, in a window with the
// width for tiles of 45. Here the same table, the viewer's own elements, is laid out for that window:
//
//   - the table (seats, rivers, the middle) as large as the window's height allows above the hand;
//   - the player's hand along the bottom edge, as wide as the window lets its tiles be;
//   - the call buttons at the table's right, in two columns, a finger's size;
//   - the table's switches at its left, the window's toolbar above them.
//
// This module only measures and names the numbers, as custom properties on <html>, where `data-lw-sideways` says the
// layout is on. localweb.css does the placing.
import { TOUCH } from './touch';

// The viewer's own measures, in the canvas's pixels (its styles.css): the table's board in its pane, and a hand's tile.
const PANE_MIDDLE = 620;
const BOARD_WIDTH = 640;
const HAND_WIDTH = 632;
const TILE = { width: 42, height: 56 };
const CALL = { width: 100, gap: 8 };

// This layout's own, in the window's points.
const SIDE = 8;          // clear of the window's left and right edges
const TOP = 4;           // above the table
const FOOT = 10;         // under the hand: the bottom edge of a phone's screen belongs to its home gesture
const ABOVE_HAND = 5;    // between the table and the hand
const WIDEST_TILE = 48;
const CALL_HEIGHT = 46;
const SWITCHES = 1.25;   // the switches and their names, against the viewer's own size

let applied = '';

function measure(): Record<string, string> | null {
  if (!TOUCH) return null;
  const width = window.innerWidth;
  const height = window.innerHeight;
  // Sideways, and a phone: a tablet's window has the height for the desktop layout as it is.
  if (width <= height || height > 520) return null;
  const room = document.querySelector<HTMLElement>('.canvas-wrap:not(.portrait) .rr-room.live');
  const area = room?.querySelector<HTMLElement>('.table-area');
  if (!room || !area) return null;
  const own = Number.parseFloat(getComputedStyle(area).getPropertyValue('--own')) || 579;
  // The table area starts under the pane's header, which this layout does not show but leaves in its place.
  const head = area.offsetTop;
  const hand = Math.min((width - 2 * SIDE) / HAND_WIDTH, WIDEST_TILE / TILE.width);
  const bar = ABOVE_HAND + TILE.height * hand + FOOT;
  const table = (height - bar - TOP) / own;
  // The table's part of the pane (from the area's top to the hand's line) stands between the top and the hand.
  const middle = head + own / 2 - room.offsetHeight / 2;
  const shift = TOP + (height - bar - TOP) / 2 - height / 2 - table * middle;
  const beside = (width - BOARD_WIDTH * table) / 2 - SIDE;
  const calls = Math.max(0.5, Math.min(1, (beside - 8) / (2 * CALL.width + CALL.gap)));
  const lower = room.querySelector<HTMLElement>('.table-switches.left');
  const px = (value: number) => `${value.toFixed(3)}px`;
  return {
    '--lw-table': table.toFixed(5),
    '--lw-shift': px(shift),
    '--lw-hand': (hand / table).toFixed(5),
    '--lw-above-hand': px(ABOVE_HAND / table),
    '--lw-calls': (calls / table).toFixed(5),
    '--lw-call-height': px(CALL_HEIGHT / calls),
    '--lw-beside': px(8 / table),
    '--lw-switches': (SWITCHES / table).toFixed(5),
    '--lw-edge': px(PANE_MIDDLE - (width / 2 - SIDE) / table),
    '--lw-switch-step': px(((lower?.offsetHeight ?? 16) + 14) * SWITCHES / table),
    '--lw-tools': px(Math.max(132, beside)),
  };
}

function update(): void {
  const root = document.documentElement;
  const numbers = measure();
  const next = numbers === null ? '' : JSON.stringify(numbers);
  if (next === applied) return;
  applied = next;
  if (numbers === null) {
    delete root.dataset.lwSideways;
    return;
  }
  for (const [name, value] of Object.entries(numbers)) root.style.setProperty(name, value);
  root.dataset.lwSideways = '';
}

/** Follow the window and the page: the layout is on while a live table shows in a phone's sideways window. */
export function startSideways(): void {
  if (!TOUCH) return;
  let waiting = false;
  const soon = () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      update();
    });
  };
  window.addEventListener('resize', soon);
  window.addEventListener('orientationchange', soon);
  // A table comes and goes with the page's route, with no page load.
  new MutationObserver(soon).observe(document.body, { childList: true, subtree: true });
  soon();
}
