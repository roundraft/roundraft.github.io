/**
 * 画面を組み立てる小さな道具（UI フレームワークは使わない。docs/spec.md 2）。
 * 文字は必ずテキストとして入れる（GitHub から来た名前やメッセージを HTML として解釈しない）。
 */

export type Child = Node | string | number | null | undefined | false | readonly Child[];

type Handler<E extends Event = Event> = (ev: E) => void;

export interface Props {
  class?: string;
  /** aria-* や data-* など、そのまま属性にするもの */
  attrs?: Record<string, string | number | boolean | null | undefined>;
  on?: { [K in keyof HTMLElementEventMap]?: Handler<HTMLElementEventMap[K]> };
  [key: string]: unknown;
}

function append(el: Node, child: Child): void {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) {
    for (const c of child as readonly Child[]) append(el, c);
    return;
  }
  el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
}

/** 要素を作る。h('button', { class: 'btn', on: { click } }, '戻る') */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'attrs') {
        for (const [a, av] of Object.entries(v as NonNullable<Props['attrs']>)) {
          if (av === null || av === undefined || av === false) continue;
          el.setAttribute(a, av === true ? '' : String(av));
        }
      } else if (k === 'on') {
        for (const [ev, fn] of Object.entries(v as Record<string, Handler>)) if (fn) el.addEventListener(ev, fn);
      } else if (k in el) (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, String(v));
    }
  }
  for (const c of children) append(el, c);
  return el;
}

/** 中身を入れ替える */
export function replace(el: Element, ...children: Child[]): void {
  el.replaceChildren();
  for (const c of children) append(el, c);
}

/** ボタン（type=button） */
export function button(label: Child, onClick: (ev: MouseEvent) => void, cls = 'btn', attrs: Props['attrs'] = {}): HTMLButtonElement {
  return h('button', { type: 'button', class: cls, attrs, on: { click: onClick } }, label);
}

/** 外のサイトを新しいタブで開くリンク（案内の途中で GitHub を開くとき。docs/spec.md 6.1） */
export function externalLink(href: string, label: Child, cls = 'btn'): HTMLAnchorElement {
  return h('a', { href, target: '_blank', rel: 'noopener noreferrer', class: cls }, label);
}

/** 確認のダイアログ（confirm は使わず、画面の中に出す） */
export function confirmDialog(message: string, yes: string, no: string): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (v: boolean) => {
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    const dlg = h(
      'dialog',
      { class: 'dialog' },
      h('p', null, message),
      h('div', { class: 'row end' }, button(no, () => done(false), 'btn'), button(yes, () => done(true), 'btn primary')),
    );
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(false);
    });
    document.body.append(dlg);
    dlg.showModal();
  });
}

/** 文字をクリップボードへ（クリックの中から呼ぶ） */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** クリップボードから読む（iOS では「ペースト」の確認が出る）。読めなければ null */
export async function readClipboard(): Promise<string | null> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}
