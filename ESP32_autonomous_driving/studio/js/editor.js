// 학생 코드 편집기와 출력 창. 고친 코드는 이 브라우저에 저장된다.
import { cfg, settings } from './settings.js';
import { getCode, saveCode, removeCode } from './store.js';
import { loadEditor } from './libs.js';
import { h, link, notice, toast } from './ui.js';

export class CodePanel {
  constructor() {
    this.name = '';
    this.original = '';
    this.value = '';
    this.loading = Promise.resolve();
    this.failed = false; // 코드를 불러오지 못함: 실행·저장하지 않는다
    this.state = h('span.soft.grow', { role: 'status' });
    this.reset = link('처음 코드로 되돌리기', () => this.restore());
    this.retry = link('다시 불러오기', () => this.open(this.name));
    this.retry.hidden = true;
    this.area = h('textarea', { spellcheck: false, 'aria-label': '코드', oninput: () => this.changed(this.area.value) });
    this.box = h('div.editor', {}, this.area);
    this.log = h('pre.console', { tabIndex: 0, 'aria-label': '출력' });
    this.node = h('div.stack.grow', { hidden: true, style: 'min-height: 0; display: flex' }, h('div.row', {}, this.state, this.reset, this.retry), this.box, this.log);
    settings.addEventListener('change', () => this.look());
    addEventListener('pagehide', () => this.store());
  }

  // 파일을 읽는 중이면 끝날 때까지 기다린다
  async text() { await this.loading; await this.store(); return this.value; }

  // 다 불러온 뒤에 이름을 바꾼다. 못 불러오면 내용을 비우고 실행·저장을 막는다
  open(name) {
    this.loading = this.loading.then(async () => {
      await this.store();
      this.lock(true);
      this.retry.hidden = true;
      this.state.textContent = '코드를 불러오는 중';
      this.state.className = 'soft grow';
      let text = null;
      try {
        const reply = await fetch(new URL(`../practice/${name}.js`, import.meta.url), { signal: AbortSignal.timeout(20000) });
        if (reply.ok) text = await reply.text();
      } catch { /* 아래에서 안내 */ }
      const mine = text === null ? undefined : await getCode(name).catch(() => undefined);
      clearTimeout(this.timer);
      this.dirty = false;
      this.name = name;
      this.clear();
      if (text === null) {
        this.failed = true;
        this.original = '';
        this.put('');
        this.state.textContent = '코드를 불러오지 못했습니다. 인터넷 연결을 확인하고 [다시 불러오기]를 누르세요.';
        this.state.className = 'warn grow';
        this.reset.hidden = true; // 이 자리에 [다시 불러오기]
        this.retry.hidden = false;
        return;
      }
      this.failed = false;
      this.reset.hidden = false;
      this.original = text.replace(/\r\n/g, '\n').trimEnd();
      this.put(mine ?? this.original);
      this.lock(false);
    });
    return this.loading;
  }

  lock(on) { // 불러오는 동안과 못 불러왔을 때는 고치지 못하게
    this.locked = on;
    this.area.readOnly = on;
    this.mirror?.setOption('readOnly', on);
  }

  put(text) {
    this.value = text;
    this.area.value = text;
    if (this.mirror) { this.mirror.setValue(text); this.mirror.clearHistory(); }
    this.show();
  }

  show() {
    const changed = this.value !== this.original;
    this.state.textContent = changed ? '고친 코드 (자동 저장됨)' : '처음 코드';
    this.state.className = 'soft grow';
    this.reset.disabled = !changed;
  }

  changed(text) {
    if (text === this.value) return;
    this.value = text;
    this.dirty = true;
    this.unmark();
    this.show();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.store(), 400);
  }

  async store() {
    clearTimeout(this.timer);
    if (!this.dirty || this.failed) return;
    this.dirty = false;
    try { await (this.value === this.original ? removeCode(this.name) : saveCode(this.name, this.value)); } catch (error) {
      this.dirty = true;
      this.state.textContent = `코드를 저장하지 못했습니다. ${error.message}`;
      this.state.className = 'warn grow';
    }
  }

  async restore() {
    if (!(await notice('처음 코드로 되돌리기', '고친 코드를 지우고 처음 코드로 되돌릴까요?', '고친 코드는 사라집니다.', '되돌리기'))) return;
    this.put(this.original);
    this.dirty = true;
    await this.store();
    toast('처음 코드로 되돌렸습니다.');
  }

  // 코드 칸을 처음 열 때 편집기를 불러온다. 못 불러오면 글상자를 그대로 쓴다
  async shown() {
    if (this.mirror) { this.mirror.refresh(); return; }
    if (this.making) return;
    this.making = true;
    try {
      const CodeMirror = await loadEditor();
      const comment = (cm) => cm.toggleComment({ indent: true });
      this.mirror = CodeMirror((node) => this.area.replaceWith(node), {
        value: this.value, readOnly: Boolean(this.locked), mode: 'javascript', lineNumbers: cfg.line_numbers, matchBrackets: true, autoCloseBrackets: true, tabSize: 2, indentUnit: 2, viewportMargin: 30,
        extraKeys: { 'Ctrl-/': comment, Tab: (cm) => (cm.somethingSelected() ? cm.indentSelection('add') : cm.replaceSelection('  ', 'end')), 'Shift-Tab': (cm) => cm.indentSelection('subtract'), Esc: (cm) => cm.getInputField().blur() },
      });
      this.mirror.getInputField().setAttribute('aria-label', '코드. Esc를 누르면 편집기에서 나갑니다');
      this.mirror.on('change', () => this.changed(this.mirror.getValue()));
      this.look();
      if (this.wrong) this.mark(this.wrong);
    } catch (error) { toast(`${error.message.split('.')[0]}. 기본 글상자로 엽니다.`); }
    this.making = false;
  }

  look() {
    if (!this.mirror) return;
    this.mirror.setOption('lineNumbers', cfg.line_numbers);
    requestAnimationFrame(() => this.mirror.refresh());
  }

  mark(line) {
    this.unmark();
    this.wrong = line;
    if (line) this.mirror?.addLineClass(line - 1, 'background', 'wrong');
  }

  unmark() {
    if (this.wrong) this.mirror?.removeLineClass(this.wrong - 1, 'background', 'wrong');
    this.wrong = 0;
  }

  async goTo(line) {
    while (this.making) await new Promise((done) => setTimeout(done, 50));
    if (!this.mirror) return;
    this.mirror.setCursor(line - 1, 0);
    this.mirror.scrollIntoView({ line: line - 1, ch: 0 }, 120);
    this.mirror.focus();
  }

  print(lines) {
    const follow = this.log.scrollTop + this.log.clientHeight > this.log.scrollHeight - 20;
    this.log.append(...lines.map((l) => `${l}\n`));
    while (this.log.childNodes.length > 1000) this.log.firstChild.remove();
    if (follow) this.log.scrollTop = this.log.scrollHeight;
  }

  clear() { this.log.textContent = ''; }
}
