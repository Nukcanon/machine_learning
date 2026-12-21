// 화면 부품: 단추, 입력 칸, 알림, 대화 창, 막대, 그래프, 조이스틱
import { GROUPS, SCHEMA, MASK_KEYS, cfg, settings } from './settings.js';

const SVG = 'http://www.w3.org/2000/svg';

// h('button.main', { onclick }, 자식...) : 이름에 클래스를 점으로 붙인다
export function h(name, props = {}, ...children) {
  const [tag, ...classes] = name.split('.');
  const node = document.createElement(tag || 'div');
  if (classes.length) node.className = classes.join(' ');
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && !key.startsWith('aria') && key !== 'list') node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export function s(tag, props = {}, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

const PATHS = {
  right: 'M4.5 2.5 8 6l-3.5 3.5', up: 'M2.5 7.5 6 4l3.5 3.5', down: 'M2.5 4.5 6 8l3.5-3.5', check: 'M2.5 6.3l2.4 2.4 4.6-5', close: 'M2 2l8 8M10 2l-8 8',
};
const SHAPES = { forward: 'M6 1.5 11 10H1z', back: 'M6 10.5 1 2h10z', left: 'M1.5 6 10 1v10z', turn: 'M10.5 6 2 11V1z', square: 'M2 2h8v8H2z' };
export function icon(name) {
  const line = name in PATHS;
  const node = s('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true', fill: line ? 'none' : 'currentColor' });
  node.append(s('path', line ? { d: PATHS[name], stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } : { d: SHAPES[name] }));
  return node;
}

// 글자가 바뀌는 단추는 들어갈 글자를 wide에 모두 적어, 바뀌어도 너비가 그대로이게 한다
const wideText = (text, wide) => [text, ...wide].join('\n');
export const button = (text, onclick, kind = '', tip = '', wide = []) => h(`button.button${kind ? `.${kind}` : ''}`, { type: 'button', onclick, title: tip || undefined, 'data-wide': wideText(text, wide) }, text);
export const link = (text, onclick, tip = '', wide = []) => h('button.link', { type: 'button', onclick, title: tip || undefined, 'data-wide': wideText(text, wide) }, text);
export const equal = (...children) => h('div.equal', {}, ...children); // 너비가 같은 단추 묶음
export const row = (...children) => h('div.row', {}, ...children);

export function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

// ---------------------------------------------------------
// 알림
// ---------------------------------------------------------
let toasts;
export function toast(text, ms = 3200) {
  toasts ??= document.body.appendChild(h('div.toasts', { role: 'status', popover: 'manual' }));
  const node = h('div.toast', {}, text);
  toasts.replaceChildren(node); // 마지막 알림 하나만
  if (toasts.matches(':popover-open')) toasts.hidePopover();
  toasts.showPopover(); // 대화 창보다 위에 보이게
  setTimeout(() => { node.remove(); if (!toasts.childElementCount) toasts.hidePopover(); }, ms);
}

// 대화 창. 닫히면 결과를 돌려준다. make(body, footer, close)
export function openDialog(title, size, make, { closable = () => true } = {}) {
  return new Promise((done) => {
    let result;
    const body = h('div.body'), footer = h('footer');
    const dialog = h(`dialog.window${size ? `.${size}` : ''}`, { 'aria-label': title });
    const close = (value) => { result = value; dialog.close(); };
    dialog.append(h('header', {}, h('h2.title', {}, title), h('button.close', { type: 'button', 'aria-label': '닫기', onclick: () => { if (closable()) close(); } }, icon('close'))), body, footer);
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); if (closable()) close(); });
    dialog.addEventListener('close', () => { dialog.remove(); done(result); });
    document.body.append(dialog);
    make(body, footer, close, dialog);
    if (!footer.childElementCount) footer.remove();
    dialog.showModal();
    (dialog.querySelector('[autofocus]') ?? footer.querySelector('.main'))?.focus();
  });
}

// 묻는 창. yes를 주면 [취소](no)와 함께 묻고, 누르면 true
export const notice = (title, text, detail = '', yes = '', danger = false, no = '취소') => openDialog(title, 'small', (body, footer, close) => {
  body.append(h('p', {}, h('b', {}, text)));
  if (detail) body.append(h('p.soft', { style: 'white-space: pre-line' }, detail));
  const group = equal(yes && button(no, () => close(false)), button(yes || '확인', () => close(true), danger ? 'stop' : 'main'));
  group.classList.add('push');
  footer.append(group);
});

// ---------------------------------------------------------
// 설정 칸
// ---------------------------------------------------------
export function numberField(item, value, changed, name) {
  const show = (v) => (item.zero && v === 0 ? item.zero : `${item.digits ? Number(v.toFixed(item.digits)).toLocaleString('en', { maximumFractionDigits: item.digits, useGrouping: false }) : v}${item.unit}`);
  const input = h('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off', spellcheck: false, 'aria-label': name });
  const step = (way) => {
    let size = item.step;
    if (item.digits) { // 학습률은 자릿수에 맞춰 조금씩
      size = 10 ** Math.floor(Math.log10(value) + 1e-9);
      if (way < 0 && value - size < size * 0.5) size /= 10;
    }
    commit(value + way * size);
  };
  const up = h('button', { type: 'button', tabIndex: -1, 'aria-label': `${name} 늘리기`, onclick: () => step(1) }, icon('up'));
  const down = h('button', { type: 'button', tabIndex: -1, 'aria-label': `${name} 줄이기`, onclick: () => step(-1) }, icon('down'));
  const set = (v) => {
    value = v;
    if (document.activeElement !== input) input.value = show(v);
    up.disabled = v >= item.high;
    down.disabled = v <= item.low;
  };
  const commit = (v) => {
    const n = typeof v === 'number' ? v : Number(String(v).replace(/[^\d.eE-]/g, '') || NaN);
    if (Number.isFinite(n)) changed(Number(Math.min(Math.max(n, item.low), item.high).toFixed(item.digits)));
  };
  input.addEventListener('focus', () => { input.value = Number(value.toFixed(item.digits || 0)).toLocaleString('en', { maximumFractionDigits: 6, useGrouping: false }); input.select(); });
  input.addEventListener('blur', () => { commit(input.value); input.value = show(value); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); step(e.key === 'ArrowUp' ? 1 : -1); input.value = String(value); }
  });
  set(value);
  return { node: h('div.field.number', {}, input, h('div.steps', {}, up, down)), set };
}

const folded = () => new Set(cfg.folded.split(',').filter(Boolean));

// 접었다 펴는 설정 묶음. extra(본문)로 내용을 더할 수 있다
export function settingsGroup(name, extra) {
  const [title, items] = GROUPS[name], setters = {};
  const body = h('div.group-body', { id: `group-${name}` });
  const head = h('button.fold', { type: 'button', 'aria-controls': body.id, onclick: () => {
    const names = folded();
    if (!names.delete(name)) names.add(name);
    settings.update({ folded: [...names].join(',') });
  } }, icon('right'), title);
  const reset = link('처음 값으로', () => settings.update(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, v.value]))));
  let checks = null;
  for (const [key, item] of Object.entries(items)) {
    const tip = item.tip || undefined, change = (value) => settings.update({ [key]: value });
    if (item.kind === 'check') {
      const box = h('input', { type: 'checkbox', 'data-start': item.start ? '' : undefined, onchange: () => change(box.checked) });
      if (!checks) body.append(checks = h('div.checks.full'));
      const label = h('label.check', { title: tip }, box, item.label);
      if (item.label.length > 12) label.style.gridColumn = '1 / -1';
      checks.append(label);
      setters[key] = (v) => { box.checked = v; };
      continue;
    }
    if (item.kind === 'choice') {
      if (key === 'car_type') { // 자주 바꾸므로 나란히 둔다
        const tabs = item.options.map(([value, text]) => h('button', { type: 'button', role: 'radio', onclick: () => change(value) }, text));
        body.append(h('div.tabs.full', { role: 'radiogroup', 'aria-label': item.label, title: tip }, tabs));
        setters[key] = (v) => tabs.forEach((t, i) => t.setAttribute('aria-checked', String(item.options[i][0] === v)));
        continue;
      }
      const select = h('select', { 'aria-label': item.label, onchange: () => change(select.value) }, item.options.map(([value, text]) => h('option', { value }, text)));
      body.append(h('span', { title: tip }, item.label), h('div.last', {}, select));
      setters[key] = (v) => { select.value = v; };
      continue;
    }
    if (item.kind === 'number') {
      const field = numberField(item, cfg[key], change, item.label);
      body.append(h('span', { title: tip }, item.label));
      if (item.slider) {
        const slider = h('input', { type: 'range', min: item.low, max: item.high, step: item.step, 'aria-label': item.label, oninput: () => change(Number(slider.value)) });
        body.append(slider, field.node);
        setters[key] = (v) => { slider.value = v; slider.style.setProperty('--at', `${(v - item.low) / (item.high - item.low) * 100}%`); field.set(v); };
      } else {
        field.node.classList.add('last');
        body.append(field.node);
        setters[key] = field.set;
      }
    }
  }
  const group = h('section.card.group', {}, h('div.group-head', {}, head, reset), body);
  extra?.(body, setters);
  const refresh = () => {
    const open = !folded().has(name);
    head.setAttribute('aria-expanded', String(open));
    body.hidden = !open;
    reset.hidden = !open || !Object.entries(items).some(([k, v]) => cfg[k] !== v.value);
    for (const [key, set] of Object.entries(setters)) set(cfg[key]);
  };
  refresh();
  return { node: group, body, refresh };
}

export function maskLoader() {
  const pick = h('input', { type: 'file', accept: '.json', hidden: true, onchange: async () => {
    try {
      const data = JSON.parse(await pick.files[0].text()), found = Object.fromEntries(MASK_KEYS.filter((k) => k in data).map((k) => [k, data[k]]));
      if (!Object.keys(found).length) throw new Error();
      settings.update(found);
      toast('가리기 설정을 불러왔습니다.');
    } catch { notice('가리기 설정', '가리기 설정 파일이 아닙니다.', 'mask_config.json 파일을 선택하세요.'); }
    pick.value = '';
  } });
  return h('div.last', {}, pick, link('가리기 파일 불러오기', () => pick.click()));
}

// ---------------------------------------------------------
// 카메라 화면
// ---------------------------------------------------------
export class VideoView {
  constructor() {
    this.canvas = h('canvas', { width: 320, height: 240, role: 'img', 'aria-label': '카메라 화면' });
    this.cover = h('div.cover');
    this.node = h('div.room', {}, h('div.video', {}, this.canvas, this.cover));
    this.paper = this.canvas.getContext('2d');
  }

  show(width, height, data) {
    if (this.canvas.width !== width || this.canvas.height !== height) Object.assign(this.canvas, { width, height });
    this.paper.putImageData(new ImageData(data, width, height), 0, 0);
  }

  message(text, ...buttons) {
    this.cover.hidden = !text;
    this.cover.replaceChildren(...(text ? [h('div', { role: 'status' }, text), buttons.length ? row(...buttons) : ''] : []));
  }

  clear() { this.paper.clearRect(0, 0, this.canvas.width, this.canvas.height); }
}

// ---------------------------------------------------------
// 판단 막대
// ---------------------------------------------------------
export class ResultBars {
  constructor(speed, names) {
    this.speed = speed;
    this.lines = (speed ? ['꺾기', '속도'] : names).map((name, i) => {
      const fill = h('i'), line = { name: h('span', {}, name), fill, gauge: h(`div.gauge${speed && !i ? '.center' : ''}`, {}, fill), value: h('span.value') };
      return line;
    });
    this.node = h(`div.bars${speed ? '.speed' : ''}`, {}, this.lines.flatMap((l) => [l.name, l.gauge, l.value]));
  }

  set(values) {
    if (this.speed) {
      const [steer, speed] = values ?? [0, 0], size = Math.min(Math.abs(steer), 1) * 50;
      Object.assign(this.lines[0].fill.style, { left: `${steer < 0 ? 50 - size : 50}%`, width: `${size}%` });
      this.lines[1].fill.style.width = `${Math.min(Math.max(speed, 0), 1) * 100}%`;
      this.lines[0].value.textContent = !values ? '' : Math.abs(steer) < 0.005 ? '가운데' : `${steer < 0 ? '왼쪽' : '오른쪽'} ${Math.round(Math.abs(steer) * 100)}%`;
      this.lines[1].value.textContent = values ? `${Math.round(speed * 100)}%` : '';
      return;
    }
    // 모델이 배우지 않은 방향(정지를 빼고 학습, 출력이 모자람)은 막대 없이 「배우지 않음」
    const off = (i) => this.ways?.[i] === false || (values && i >= values.length);
    const best = values ? values.reduce((b, v, i) => (!off(i) && (b < 0 || v > values[b]) ? i : b), -1) : -1;
    this.lines.forEach((line, i) => {
      const v = off(i) ? 0 : Math.min(Math.max(values?.[i] ?? 0, 0), 1);
      line.fill.style.width = v > 0.005 ? `max(${v * 100}%, 10px)` : '0';
      line.value.textContent = !values ? '' : off(i) ? '배우지 않음' : `${Math.round(v * 100)}%`;
      for (const part of [line.name, line.gauge, line.value]) part.classList.toggle('best', i === best);
    });
  }

  // 모델이 배운 방향 [true, true, true, false] (모르면 null)
  learned(ways) { this.ways = ways; this.set(null); }
}

// ---------------------------------------------------------
// 조이스틱: 원 안에서 끌어 움직이고, 놓으면 가운데로 돌아온다
// ---------------------------------------------------------
export class Joystick {
  constructor(moved) {
    this.moved = moved;
    const shade = (id, stops, light) => s('radialGradient', { id, cx: '50%', cy: light, r: '72%' }, ...stops.map(([at, color]) => s('stop', { offset: at, 'stop-color': color })));
    this.knob = s('g', {}, s('circle', { cy: 4, r: 18, fill: '#000', opacity: 0.22 }), s('circle', { r: 16, fill: 'url(#knob-out)' }), s('circle', { r: 10.5, fill: 'url(#knob-in)' }));
    this.node = s('svg', { viewBox: '-70 -70 140 140', class: 'stick', role: 'img', 'aria-label': '조이스틱. 끌어서 조종합니다' },
      s('defs', {}, shade('knob-out', [[0, '#5a5e66'], [0.5, '#2f3238'], [1, '#131519']], '20%'), shade('knob-in', [[0, '#4a4e56'], [0.5, '#2f3238'], [1, '#131519']], '85%')),
      s('circle', { class: 'base', r: 50 }), s('path', { class: 'cross', d: 'M0 -49V49M-49 0H49' }));
    for (const [word, y] of [['앞', -56], ['뒤', 64]]) { const t = s('text', { y }); t.textContent = word; this.node.append(t); }
    this.node.append(this.knob);
    this.held = null;
    this.node.addEventListener('pointerdown', (e) => {
      if (this.held !== null || e.button > 0) return;
      this.held = e.pointerId;
      try { this.node.setPointerCapture(e.pointerId); } catch { /* 놓친 손가락 */ }
      this.node.classList.add('held');
      this.move(e);
    });
    this.node.addEventListener('pointermove', (e) => { if (e.pointerId === this.held) this.move(e); });
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) this.node.addEventListener(end, (e) => { if (e.pointerId === this.held) this.release(); });
  }

  move(e) {
    const box = this.node.getBoundingClientRect(), size = box.width / 140;
    let x = (e.clientX - box.left - box.width / 2) / size, y = (e.clientY - box.top - box.height / 2) / size;
    const far = Math.hypot(x, y);
    if (far > 50) { x *= 50 / far; y *= 50 / far; }
    this.knob.style.transition = 'none';
    this.knob.setAttribute('transform', `translate(${x} ${y})`);
    this.moved(x / 50, -y / 50);
  }

  release() {
    if (this.held === null) return;
    this.held = null;
    this.node.classList.remove('held');
    this.knob.setAttribute('transform', 'translate(0 0)');
    this.moved(0, 0);
  }
}

// ---------------------------------------------------------
// 에폭마다 이어 그리는 그래프
// ---------------------------------------------------------
export class LineChart {
  constructor(title, percent = false, full = percent) {
    Object.assign(this, { percent, full, lines: [[], []], goal: 0 });
    this.keys = ['학습', '검증'].map((name, i) => { const value = h('span'); return { value, node: h('span.key', { style: `--color: var(--line${i + 1})` }, h('i'), name, value) }; });
    this.svg = s('svg', { role: 'img', 'aria-label': `${title} 그래프` });
    this.plot = h('div.plot', {}, this.svg);
    this.node = h('section.card.chart', {}, h('header', {}, h('b', {}, title), this.keys.map((k) => k.node)), this.plot);
    this.watch = new ResizeObserver(() => this.draw());
    this.watch.observe(this.plot);
  }

  word(v) { return this.percent ? `${Math.round(v * 100)}%` : v.toFixed(2); }

  static round(value) { // 눈금이 딱 떨어지도록 올림
    let unit = 0.1;
    while (value > unit * 10) unit *= 10;
    return [1, 2, 4, 6, 8, 10].map((n) => n * unit).find((n) => value <= n + 1e-9);
  }

  set(lines) { this.lines = lines; this.draw(); }

  draw() {
    const { clientWidth: w, clientHeight: hh } = this.plot, em = parseFloat(getComputedStyle(this.plot).fontSize);
    if (w < 40 || hh < 30) return;
    this.keys.forEach((k, i) => { k.value.textContent = this.lines[i].length ? this.word(this.lines[i].at(-1)) : ''; });
    const values = this.lines.flat(), high = this.full ? 1 : LineChart.round(Math.max(0.09, ...values));
    const left = em * 3.4, top = em * 0.6, right = w - em * 0.5, bottom = hh - em * 1.5, count = Math.max(this.lines[0].length, 2);
    const x = (i) => left + (right - left) * i / (count - 1), y = (v) => bottom - (bottom - top) * Math.min(v / high, 1);
    const parts = [];
    const text = (words, px, py, anchor = 'start') => { const t = s('text', { x: px, y: py, 'text-anchor': anchor }); t.textContent = words; parts.push(t); };
    const line = (py, dash) => parts.push(s('line', { x1: left, x2: right, y1: py, y2: py, stroke: dash ? 'var(--soft)' : 'var(--line)', 'stroke-dasharray': dash ? '5 4' : 'none' }));
    for (const v of [0, high / 2, high]) { line(y(v)); text(this.word(v), left - em * 0.6, y(v) + em * 0.33, 'end'); }
    if (this.goal && this.goal < high) { line(y(this.goal), true); text(`목표 ${this.word(this.goal)}`, left + em * 0.5, y(this.goal) + (y(this.goal) - top < em * 1.4 ? em * 1.2 : -em * 0.4)); }
    if (!values.length) text('첫 에폭이 끝나면 표시됩니다', (left + right) / 2, (top + bottom) / 2 + em * 1.6, 'middle');
    else {
      text('1에폭', left, hh - em * 0.25);
      if (this.lines[0].length > 1) text(`${count}에폭`, right, hh - em * 0.25, 'end');
    }
    this.lines.forEach((list, n) => {
      if (!list.length) return;
      const color = `var(--line${n + 1})`;
      parts.push(s('polyline', { points: list.map((v, i) => `${x(i)},${y(v)}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 2.2, 'stroke-linejoin': 'round' }),
        s('circle', { cx: x(list.length - 1), cy: y(list.at(-1)), r: 4, fill: color }));
    });
    this.svg.replaceChildren(...parts);
  }

  close() { this.watch.disconnect(); }
}

export const size = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.max(Math.round(bytes / 1e3), bytes ? 1 : 0)} KB`);
export const when = (ms) => new Date(ms).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
export const duration = (seconds) => { const n = Math.max(0, Math.round(seconds)); return n >= 60 ? `${Math.floor(n / 60)}분 ${n % 60}초` : `${n}초`; };

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export { SCHEMA };
