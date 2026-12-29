// Whether the page is used by finger: a phone or a tablet, held either way.
//
// The viewer gives its tiles and buttons to a finger's hold (press, slide to another, let go to pick; the piece under
// the finger shown twice its size) on its upright phone layout only. A phone held sideways is still played by finger:
// the build puts this in beside the viewer's own test (vite.config.ts).
export const TOUCH: boolean = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
