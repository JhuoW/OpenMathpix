import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localizeError, translate } from '../src/shared/i18n';

test('model setup and cache actions have English and Chinese copy', () => {
  assert.equal(translate('en', 'Download Local Model'), 'Download Local Model');
  assert.equal(translate('zh-CN', 'Download Local Model'), '下载本地模型');
  assert.equal(translate('zh-CN', 'Clear Model Cache'), '清理模型缓存');
  assert.equal(translate('zh-CN', 'MFR-1.5 is ready'), 'MFR-1.5 已就绪');
  assert.equal(translate('en', 'Settings'), 'Settings');
  assert.equal(translate('zh-CN', 'Settings'), '设置');
});

test('model import, automatic setup and repair guidance use the new bilingual actions', () => {
  assert.equal(translate('en', 'Import Existing Model...'), 'Import Existing Model...');
  assert.equal(translate('zh-CN', 'Import Existing Model...'), '导入已有模型…');
  assert.equal(translate('zh-CN', 'Recommended'), '推荐');
  assert.match(
    translate('zh-CN', 'Model setup complete. Click New Snip in the top-right corner to start.'),
    /右上角.*新建截图/,
  );
  assert.match(
    localizeError(
      'zh-CN',
      'MFR-1.5 model is not ready. Download it or use Import Existing Model in Settings.',
    ),
    /导入已有模型/,
  );
});

test('translated labels interpolate paths without translating or interpreting their contents', () => {
  const path = 'C:\\Settings\\History\\Text\\{model}';
  assert.equal(translate('zh-CN', 'Model folder: {path}', { path }), `模型目录：${path}`);
  assert.equal(translate('en', 'Model folder: {path}', { path }), `Model folder: ${path}`);
});

test('engine activation and local model setup have clear localized messages', () => {
  assert.equal(translate('en', 'Local TexTeller'), 'Local TexTeller');
  assert.notEqual(translate('zh-CN', 'Local TexTeller'), 'Local TexTeller');
  assert.match(translate('zh-CN', '{model} is ready', { model: 'TexTeller' }), /TexTeller/);
  assert.equal(translate('en', 'Local screen2tex'), 'Local screen2tex');
  assert.equal(translate('zh-CN', 'Local screen2tex'), '本地 screen2tex');
  // What Settings and the first-run guide say about the model, in both languages.
  assert.equal(
    translate('zh-CN', 'Fast offline model for printed and handwritten formulas'),
    '快速的离线模型，可识别印刷体和手写公式',
  );
  assert.equal(
    translate('zh-CN', 'Fast and accurate on printed formulas; also reads handwriting.'),
    '速度快，印刷体公式识别准确，也能识别手写公式。',
  );
  assert.equal(translate('zh-CN', 'Smallest download'), '体积最小');
  assert.equal(
    localizeError('en', 'screen2tex 模型文件不兼容或已损坏，请重新下载模型。'),
    'The screen2tex model files are incompatible or corrupt. Please download the model again.',
  );
  assert.equal(
    localizeError(
      'zh-CN',
      'screen2tex model is not ready. Download it or use Import Existing Model in Settings.',
    ),
    'screen2tex 模型尚未就绪，请在设置中下载模型或点击“导入已有模型”。',
  );
  assert.match(
    localizeError(
      'zh-CN',
      'Missing or unreadable files: vocab.json. Download the four original files from the linked screen2tex revision, then select the folder containing them.',
    ),
    /^缺失或无法读取的文件：vocab\.json。 请从链接中的 screen2tex 版本页面下载全部四个原始文件/,
  );
  assert.match(
    translate('en', 'Offline formula recognition, about {size} MB, no API account needed', {
      size: 179,
    }),
    /179 MB/,
  );
});

test('common IPC errors and composed success/warning toasts follow the selected language', () => {
  assert.equal(
    localizeError(
      'zh-CN',
      "Error invoking remote method 'settings:set': Error: Enter a valid HTTP or HTTPS API URL.",
    ),
    '请输入有效的 HTTP 或 HTTPS API 地址。',
  );
  assert.equal(
    localizeError('zh-CN', 'Copied! Could not update recognition history.'),
    '已复制！ 无法更新识别历史记录。',
  );
  assert.equal(
    localizeError(
      'zh-CN',
      'Model is already ready. Clear the model cache before downloading again.',
    ),
    '模型已就绪，如需重新下载，请先清理模型缓存。',
  );
});

test('missing-file and cleanup errors preserve file paths that contain UI words', () => {
  const path = '/tmp/Settings/History/Text/tokenizer.json';
  assert.equal(
    localizeError('zh-CN', `Missing or unreadable files: ${path}.`),
    `缺失或无法读取的文件：${path}。`,
  );
  const cleanup = `The model is disabled, but some cached files could not be removed. Remaining cache: ${path}. Close programs using these files and retry Clear Model Cache.`;
  const translated = localizeError('zh-CN', cleanup);
  assert.ok(translated.includes(path));
  assert.match(translated, /模型已停用/);
  const diagnostic = `EACCES: permission denied, unlink '${path}'`;
  assert.equal(localizeError('zh-CN', diagnostic), diagnostic);
});

test('legacy model errors are English in English mode and remain Chinese in Chinese mode', () => {
  const blank = '截图中没有可辨认的公式，请重新框选公式区域。';
  assert.equal(localizeError('zh-CN', blank), blank);
  assert.equal(
    localizeError('en', blank),
    'No recognizable formula in the screenshot. Please capture a formula region again.',
  );
  assert.match(
    localizeError('en', '公式输出超过 256 个 token，结果可能不完整，请分别框选较短的公式。'),
    /exceeded 256 tokens/,
  );
});

test('the option to snip without dimming has English and Chinese copy', () => {
  assert.equal(
    translate('en', "Don't dim the screen while snipping"),
    "Don't dim the screen while snipping",
  );
  assert.equal(translate('zh-CN', "Don't dim the screen while snipping"), '截图时不调暗屏幕');
  assert.equal(
    localizeError(
      'zh-CN',
      "Error invoking remote method 'settings:set': Error: Snipping without dimming must be on or off.",
    ),
    '截图时不调暗屏幕必须为开启或关闭。',
  );
});

test('the offer to restart for a screen that cannot be captured has English and Chinese copy', () => {
  assert.equal(translate('zh-CN', 'Restart to snip on this screen'), '重启后才能截取这块屏幕');
  assert.equal(
    translate(
      'zh-CN',
      'The normal capture method does not work here. After one restart, every screen works.',
    ),
    '常规截屏方式在这块屏上不可用。重启一次后会改用兼容方式，所有屏幕都能截取。',
  );
  assert.equal(translate('zh-CN', 'Click to restart OpenMathpix now'), '点击立即重启 OpenMathpix');
});

test('no error about snipping or model folders stays in English in the Chinese app', () => {
  for (const [english, chinese] of [
    ['Screen capture failed. Please try again.', '截取屏幕失败，请重试。'],
    [
      'Invalid or empty selection. Please select a larger area.',
      '选区太小或无效，请框选更大的区域。',
    ],
    ['The capture window stopped responding. Please try again.', '截图窗口停止响应，请重试。'],
    ['The capture window did not become ready. Please try again.', '截图窗口未能打开，请重试。'],
    ['The model folder is not available.', '找不到模型文件夹。'],
    [
      'Model storage is unavailable. Reconnect the drive and retry: E:\\',
      '模型所在的磁盘不可用，请重新连接后重试：E:\\',
    ],
    [
      'Refusing to follow a linked or non-directory data path: D:\\Models',
      '不能使用链接或并非文件夹的路径：D:\\Models',
    ],
  ]) {
    assert.equal(localizeError('en', english), english);
    assert.equal(localizeError('zh-CN', english), chinese);
  }
});

test('a failed screen capture is explained in both languages, for Windows without permissions', () => {
  const windows =
    'Windows did not provide a screen capture. Try again, or press Win+Shift+S and paste it with Ctrl+V.';
  assert.equal(localizeError('en', windows), windows);
  assert.equal(
    localizeError('zh-CN', windows),
    '未能从 Windows 获取屏幕画面。请重试，或按 Win+Shift+S 截图后用 Ctrl+V 粘贴。',
  );
  assert.equal(
    localizeError(
      'zh-CN',
      'Unable to capture a display. Check screen recording permissions and try again.',
    ),
    '无法截取屏幕，请检查屏幕录制权限后重试。',
  );
});

// TODO: Enable when translations are implemented.
// test('macOS screen recording recovery is localized and offers a settings action', () => {
//   assert.equal(
//     localizeError('en', SCREEN_CAPTURE_PERMISSION_ERROR),
//     SCREEN_CAPTURE_PERMISSION_ERROR,
//   );
//   assert.match(localizeError('zh-CN', SCREEN_CAPTURE_PERMISSION_ERROR), /隐私与安全性.*屏幕录制/);
//   assert.equal(translate('zh-CN', 'Open Screen Recording Settings'), '打开屏幕录制设置');
// });
