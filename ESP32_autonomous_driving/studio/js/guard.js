// 학생 코드 살펴보기: 반복문에 검사를 넣고, 오류를 쉬운 말로 바꾼다.

// 글자·주석·정규식을 뺀, 실제 코드인 자리만 1로 표시한다.
function codeMap(text) {
  const map = new Uint8Array(text.length), braces = [];
  let last = '', newline = false; // 바로 앞의 의미 있는 글자나 낱말, 그 뒤에 줄이 바뀌었는지
  const regexAfter = /^(?:[([{,;=:?!&|+\-*%^~<>]|return|typeof|case|in|of|void|delete|await|else|do)$/;
  for (let i = 0; i < text.length;) {
    const c = text[i], two = text.slice(i, i + 2);
    if (two === '//') { const end = text.indexOf('\n', i); i = end < 0 ? text.length : end; continue; }
    if (two === '/*') { const end = text.indexOf('*/', i + 2); i = end < 0 ? text.length : end + 2; continue; }
    if (c === "'" || c === '"') {
      for (i++; i < text.length && text[i] !== c && text[i] !== '\n'; i++) if (text[i] === '\\') i++;
      i++; last = 'x'; continue;
    }
    if (c === '`' || (c === '}' && braces.at(-1) === '`')) {
      if (c === '}') { braces.pop(); map[i] = 1; }
      for (i++; i < text.length; i++) {
        if (text[i] === '\\') i++;
        else if (text[i] === '`') { i++; last = 'x'; break; }
        else if (text[i] === '$' && text[i + 1] === '{') { braces.push('`'); map[i + 1] = 1; i += 2; last = '{'; break; }
      }
      continue;
    }
    // 블록을 닫는 } 다음 줄 첫머리의 /도 정규식이다
    if (c === '/' && (last === '' || regexAfter.test(last) || (last === '}' && newline))) {
      let inClass = false;
      for (i++; i < text.length && text[i] !== '\n' && (inClass || text[i] !== '/'); i++) {
        if (text[i] === '\\') i++;
        else if (text[i] === '[') inClass = true;
        else if (text[i] === ']') inClass = false;
      }
      i++; last = 'x'; newline = false; continue;
    }
    if (/\s/.test(c)) { if (c === '\n') newline = true; i++; continue; }
    newline = false;
    if ((c === '+' || c === '-') && text[i + 1] === c) { map.fill(1, i, i + 2); last = 'x'; i += 2; continue; } // x++ / 2 의 /는 나누기
    const word = /^[\p{L}\p{N}_$]+/u.exec(text.slice(i, i + 80))?.[0];
    map.fill(1, i, i + (word?.length ?? 1));
    if (c === '{') braces.push('{');
    if (c === '}') braces.pop();
    last = word ?? c;
    i += word?.length ?? 1;
  }
  return map;
}

// while와 for의 조건에 __tick(줄 번호)를 넣는다. 줄 수는 그대로다.
export function guardLoops(text) {
  const map = codeMap(text), add = [];
  const opens = '([{', closes = ')]}';
  for (const found of text.matchAll(/(?<![\p{L}\p{N}_$.])(while|for)(?![\p{L}\p{N}_$])/gu)) {
    const at = found.index;
    if (!map[at]) continue;
    let open = at + found[0].length;
    while (open < text.length && (!map[open] || /\s/.test(text[open]))) open++;
    if (text[open] !== '(') continue;
    let depth = 0, close = -1;
    const semicolons = [];
    for (let i = open; i < text.length; i++) {
      if (!map[i]) continue;
      if (opens.includes(text[i])) depth++;
      else if (closes.includes(text[i])) { if (--depth === 0) { close = i; break; } }
      else if (text[i] === ';' && depth === 1) semicolons.push(i);
    }
    if (close < 0) continue;
    if (found[1] === 'for' && semicolons.length !== 2) continue; // for…of는 끝이 있다
    const [from, to] = found[1] === 'while' ? [open + 1, close] : [semicolons[0] + 1, semicolons[1]];
    const line = text.slice(0, at).split('\n').length;
    const empty = !map.subarray(from, to).some(Boolean);
    add.push([from, ` __tick(${line})${empty ? '' : '&&('}`]);
    if (!empty) add.push([to, ')']);
  }
  add.sort((a, b) => b[0] - a[0]);
  for (const [at, words] of add) text = text.slice(0, at) + words + text.slice(at);
  return text;
}

// 브라우저의 영어 오류를 원인과 할 일로 바꾼다.
const RULES = [
  [/^(.+) is not defined$/, (m) => `만들지 않은 이름입니다: ${m[1]}. 철자를 확인하세요.`],
  [/^(.+) is not a function/, (m) => `함수가 아닙니다: ${m[1]}. 이름의 철자를 확인하세요.`],
  [/^(.+) is not iterable/, (m) => `하나씩 꺼낼 수 있는 목록이 아닙니다: ${m[1]}`],
  [/Cannot (?:read|set) properties of (?:undefined|null) \((?:reading|setting) '(.+)'\)/, (m) => `값이 비어 있어 「${m[1]}」 값을 쓸 수 없습니다. 바로 앞의 값이 제대로 만들어졌는지 확인하세요.`],
  [/Assignment to constant variable/, () => 'const로 만든 값은 바꿀 수 없습니다. let으로 만드세요.'],
  [/Cannot access '(.+)' before initialization/, (m) => `「${m[1]}」 이름을 만들기 전에 사용했습니다. 만드는 줄을 위로 옮기세요.`],
  [/Identifier '(.+)' has already been declared/, (m) => `「${m[1]}」 이름이 이미 있습니다. 다른 이름을 쓰세요.`],
  [/Maximum call stack size exceeded/, () => '함수가 자기 자신을 끝없이 부릅니다. 멈추는 조건을 넣으세요.'],
  [/missing \) after argument list/, () => '닫는 괄호 )가 빠졌거나 쉼표가 빠졌습니다.'],
  [/Unexpected end of input/, () => '닫는 괄호 }가 빠졌습니다. 여는 괄호와 닫는 괄호의 수를 맞추세요.'],
  [/Unexpected token '(.+)'/, (m) => `「${m[1]}」 근처의 문법이 맞지 않습니다. 앞줄의 괄호와 쉼표를 확인하세요.`],
  [/Unexpected identifier '(.+)'/, (m) => `「${m[1]}」 앞에 쉼표나 기호가 빠졌습니다.`],
  [/Unexpected (?:string|number|template string)/, () => '값 사이에 쉼표나 기호가 빠졌습니다.'],
  [/Invalid or unexpected token/, () => '따옴표가 닫히지 않았거나 쓸 수 없는 기호가 있습니다.'],
  [/Missing initializer in const declaration/, () => 'const로 만들 때는 = 뒤에 값을 넣어야 합니다.'],
  [/await is only valid/, () => 'await는 async 함수 안에서만 쓸 수 있습니다. function 앞에 async를 붙이세요.'],
  [/Invalid regular expression|missing \//, () => '/ 근처의 문법이 맞지 않습니다.'],
  [/Error when checking|expected .* to have shape|not compatible with|Input \d+ is incompatible/i, (m, all) => `사진의 크기와 모델의 입력 크기가 다릅니다. prepare의 크기와 inputShape를 맞추세요. (${all})`],
  [/Failed to (?:compile|link)|context lost|CONTEXT_LOST|device (?:is |was )?lost|external Instance reference|out of memory|Array buffer allocation failed/i, () => '그래픽 메모리가 부족하거나 그래픽 장치가 멈췄습니다. 다른 프로그램을 닫고, [학습] 설정에서 묶음 크기를 줄이거나 계산 장치를 바꾸세요.'],
];

export function explain(message) {
  const text = String(message ?? '').replace(/^(?:Uncaught )?(?:\w*Error: )?/, '');
  for (const [pattern, words] of RULES) {
    const m = pattern.exec(text);
    if (m) return words(m, text);
  }
  if (/[가-힣]/.test(text)) return text;
  return `실행 중 오류가 생겼습니다. (${text || '원인을 알 수 없음'})`;
}

// 실행하지 않고 문법만 확인한다. 문제가 있으면 { line, message }
export function checkSyntax(text) {
  const url = URL.createObjectURL(new Blob([`(async function () { ${text}\n});postMessage(1)`], { type: 'text/javascript' }));
  return new Promise((done) => {
    const worker = new Worker(url);
    const end = (result) => { clearTimeout(late); worker.terminate(); URL.revokeObjectURL(url); done(result); };
    const late = setTimeout(() => end(null), 5000);
    worker.onmessage = () => end(null);
    worker.onerror = (e) => {
      e.preventDefault();
      const lines = text.split('\n').length;
      const message = e.lineno > lines ? '닫는 괄호가 빠졌습니다. 여는 괄호와 닫는 괄호의 수를 맞추세요.' : explain(e.message);
      end({ line: Math.min(e.lineno || 1, lines), message });
    };
  });
}
