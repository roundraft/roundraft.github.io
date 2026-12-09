import { MARKER_COLOR, PEN_COLORS, PEN_WIDTHS, type ToolState } from '../ink/tools';
import { button, h } from './dom';
import { S } from './strings';

/** 道具の帯（docs/spec.md 6.3）。ステップ3で投げ縄と図形を足す */
export interface InkToolbar {
  el: HTMLElement;
  /** 取り消し・やり直しのボタンを押せるか */
  setHistory(canUndo: boolean, canRedo: boolean): void;
}

export function inkToolbar(initial: ToolState, on: { change(s: ToolState): void; undo(): void; redo(): void }): InkToolbar {
  let state: ToolState = { ...initial };

  const dot = (color: string): HTMLElement => {
    const d = h('span', { class: 'dot', attrs: { 'aria-hidden': 'true' } });
    d.style.background = color;
    return d;
  };

  const penButtons = PEN_COLORS.map((color, i) => {
    const b = button(dot(color), () => set({ tool: 'pen', color }), 'tool', { 'aria-label': S.ink.pen(S.ink.colorNames[i] ?? '') });
    b.dataset.tool = 'pen';
    b.dataset.color = color;
    return b;
  });
  const marker = button([dot(MARKER_COLOR), h('span', null, S.ink.marker)], () => set({ tool: 'marker' }), 'tool');
  marker.dataset.tool = 'marker';
  const eraser = button(S.ink.eraser, () => set({ tool: 'eraser' }), 'tool');
  eraser.dataset.tool = 'eraser';
  const width = button('', () => set({ width: (state.width + 1) % PEN_WIDTHS.length }), 'tool');
  const pressure = button(S.ink.pressure, () => set({ pressure: !state.pressure }), 'tool');
  const undo = button('↶', () => on.undo(), 'tool icon', { 'aria-label': S.ink.undo, title: S.ink.undo });
  const redo = button('↷', () => on.redo(), 'tool icon', { 'aria-label': S.ink.redo, title: S.ink.redo });
  undo.disabled = redo.disabled = true;

  function render(): void {
    for (const b of penButtons) b.setAttribute('aria-pressed', String(state.tool === 'pen' && state.color === b.dataset.color));
    marker.setAttribute('aria-pressed', String(state.tool === 'marker'));
    eraser.setAttribute('aria-pressed', String(state.tool === 'eraser'));
    width.textContent = S.ink.width(S.ink.widthNames[state.width] ?? '');
    pressure.setAttribute('aria-pressed', String(state.pressure));
  }

  function set(patch: Partial<ToolState>): void {
    state = { ...state, ...patch };
    render();
    on.change({ ...state });
  }

  render();
  const sep = (): HTMLElement => h('span', { class: 'sep', attrs: { 'aria-hidden': 'true' } });
  const el = h('div', { class: 'toolband', attrs: { role: 'toolbar', 'aria-label': S.ink.toolbar } }, ...penButtons, marker, eraser, sep(), width, pressure, sep(), undo, redo);

  return {
    el,
    setHistory(canUndo, canRedo) {
      undo.disabled = !canUndo;
      redo.disabled = !canRedo;
    },
  };
}
