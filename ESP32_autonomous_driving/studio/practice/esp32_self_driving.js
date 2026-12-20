// ESP32 단독 주행

// ---------------------------------------------------------
// 1. 모델
// ---------------------------------------------------------
const model = await models.choose('ESP32');

// ---------------------------------------------------------
// 2. 사진 맞추기
// ---------------------------------------------------------
// 카메라 화면 맞추기
function adjust(photo) {
  if (cfg.flip_h) photo = flipLeftRight(photo);
  if (cfg.flip_v) photo = flipUpDown(photo);
  return cover(photo, cfg.top, cfg.bottom, cfg.left, cfg.right);
}

// 사진을 모델에 넣을 크기로 바꿈. 학습할 때와 똑같이
function prepare(photo) {
  return toGray(shrink(photo, 80, 60));
}

// ---------------------------------------------------------
// 3. 판단하기
// ---------------------------------------------------------
const commands = ['fwd', 'right', 'left', 'stop'];

async function judge(photo) {
  const start = performance.now();
  const answer = await predict(model, prepare(photo)); // 방향마다의 확률
  const best = answer.indexOf(Math.max(...answer));
  screen.result(answer, performance.now() - start);

  if (controls.driving && answer[best] * 100 >= cfg.min_confidence) car.send(commands[best]);
  else car.send('stop');
}

// ---------------------------------------------------------
// 4. 올리기 전에 미리 달려 보기
// ---------------------------------------------------------
async function drive() {
  await car.connect();
  while (true) {
    const photo = adjust(await car.photo()); // 가장 최근 사진 한 장
    screen.show(photo);
    await judge(photo);
  }
}

// ---------------------------------------------------------
// 5. ESP32-CAM에 업로드
// ---------------------------------------------------------
async function upload() {
  while (true) {
    if (controls.upload) await board.upload(model); // 카메라 화면 설정(뒤집기, 가리기)도 함께 저장
    await sleep(100);
  }
}

await Promise.all([drive(), upload()]);

// 업로드한 뒤에는 USB를 뽑고 전원을 켠 다음,
// 손으로 렌즈를 1초 넘게 가렸다 떼면 1초 뒤 출발합니다. 달릴 때 다시 가리면 멈춥니다.
