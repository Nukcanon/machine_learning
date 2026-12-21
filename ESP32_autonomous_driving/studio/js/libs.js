// 외부 라이브러리 주소는 이 파일에만 둔다. 내려받아 쓰려면 CDN을 './libs/' 같은 폴더로 바꾼다.
// hash는 파일이 바뀌지 않았는지 확인하는 값이며, 판 번호를 바꾸면 함께 바꾼다.
const CDN = 'https://cdn.jsdelivr.net/npm/';

export const LIBS = {
  tf: {
    name: 'TensorFlow.js', url: CDN + '@tensorflow/tfjs@4.22.0/dist/tf.min.js',
    hash: 'sha384-vE8hbVJ4lezako5rlvE7bY0BVzWlFhZncPlckrqNwcUQpVtgbENTgZ8TBbnPjZre',
  },
  tfWebgpu: {
    name: 'TensorFlow.js WebGPU', url: CDN + '@tensorflow/tfjs-backend-webgpu@4.22.0/dist/tf-backend-webgpu.min.js',
    hash: 'sha384-0cz8Hmjyhn7MyeyzI7MSTOuEdxiSNiwpDDPakM6XjdtC/Fb5/qRxkmLrTJROQqjQ',
  },
  esptool: {
    name: 'esptool-js', url: CDN + 'esptool-js@0.5.7/bundle.js',
    hash: 'sha384-8UdOBN5+WEnnfWwWUOSHscYEs1aRn70lqLdyDcyrMzruHDDf27JniTlN2wbsPIve',
  },
  editor: {
    name: 'CodeMirror',
    css: [CDN + 'codemirror@5.65.21/lib/codemirror.css', 'sha384-bsaAhvdduZPAwUb7RRLRvDgtEtOsggrgjkr/EjPO1i/vdoi+DmdLaG79UOt6M5hD'],
    scripts: [
      [CDN + 'codemirror@5.65.21/lib/codemirror.js', 'sha384-YbR2n4zUtdAz2YuqQsJFpjrgTl5SPEm0NG+y8/y3R63tAWTA3O7TOyIWyYYcqUqU'],
      [CDN + 'codemirror@5.65.21/mode/javascript/javascript.js', 'sha384-UEBcG5Bts/NmkO8UcF+Jq5qLb7Z1SVsz66bvds73oF8/I6p33YGu3l9bgAs27nNj'],
      [CDN + 'codemirror@5.65.21/addon/edit/matchbrackets.js', 'sha384-BR0XTjTC3KMLHwZITuYVfySwKtsCtaKjnWj5Rk0rSQRWxnq1kO82+K8EKFmw/sW5'],
      [CDN + 'codemirror@5.65.21/addon/edit/closebrackets.js', 'sha384-pF/JiVjqZ1pMXmw6/3YCvu7PgYNcVJTxusZ7AuvTvSFR9iw74b85dWF5WYXeQ5t5'],
      [CDN + 'codemirror@5.65.21/addon/comment/comment.js', 'sha384-ZkNvHhT9n7xLw7JQGSpYm5KgXoII4/ZU231iV1M5a7PTxi8RvkvDoXNcL3s6xXYg'],
    ],
  },
};

export const LICENSES = [
  ['TensorFlow.js 4.22.0', 'Apache-2.0', 'https://github.com/tensorflow/tfjs', '학습과 판단'],
  ['esptool-js 0.5.7', 'Apache-2.0', 'https://github.com/espressif/esptool-js', '펌웨어 업로드'],
  ['CodeMirror 5.65.21', 'MIT', 'https://codemirror.net/5/', '코드 편집기'],
  // 아래는 보드에 올리는 펌웨어(firmware 폴더의 bin)에 들어 있다. 펌웨어 코드는 ESP32 core 2.0.17로 빌드한다
  ['Arduino-ESP32 2.0.17', 'LGPL-2.1', 'https://github.com/espressif/arduino-esp32', '보드 펌웨어'],
  ['ESP-IDF 4.4', 'Apache-2.0', 'https://github.com/espressif/esp-idf', '보드 펌웨어'],
  ['esp32-camera', 'Apache-2.0', 'https://github.com/espressif/esp32-camera', 'ESP32-CAM 카메라'],
];

export const missing = (name) => new Error(`${name}를 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 실행하세요. `
  + '계속되면 학교에서 cdn.jsdelivr.net을 막았는지 선생님께 확인하세요.');

// 파일을 받아 내용이 맞는지 확인하고, 실행할 수 있는 주소로 돌려준다.
export async function fetchLib(key) {
  const { name, url, hash } = LIBS[key];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const reply = await fetch(url, { integrity: hash, signal: AbortSignal.timeout(60000) });
      if (reply.ok) return URL.createObjectURL(new Blob([await reply.text()], { type: 'text/javascript' }));
    } catch { /* 한 번 더 */ }
  }
  throw missing(name);
}

let editorJob;
export function loadEditor() {
  editorJob ??= (async () => {
    const { css, scripts, name } = LIBS.editor;
    const add = (tag, values) => new Promise((done, fail) => {
      const node = Object.assign(document.createElement(tag), values, { crossOrigin: 'anonymous', onload: done });
      node.onerror = () => { node.remove(); fail(missing(name)); };
      document.head.append(node);
    });
    await add('link', { rel: 'stylesheet', href: css[0], integrity: css[1] });
    for (const [src, integrity] of scripts) await add('script', { src, integrity });
    return window.CodeMirror;
  })().catch((error) => { editorJob = null; throw error; });
  return editorJob;
}
