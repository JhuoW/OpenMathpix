<p align="center">
  <img src="image/readme/hero-zh.png" alt="从 PDF 中截取公式，并在 OpenMathpix 中得到 LaTeX" width="100%" />
</p>

<p align="center">
  <b>OpenMathpix：框选屏幕上的任意公式，即刻转为 LaTeX。</b><br />
  免费开源 · 本地离线识别 · 高效准确
</p>

<p align="center">
  <a href="https://github.com/JhuoW/OpenMathpix/releases/latest"><img src="https://img.shields.io/github/v/release/JhuoW/OpenMathpix?label=%E4%B8%8B%E8%BD%BD%20Windows%20%E7%89%88&logo=windows&color=2563eb" alt="下载 Windows 版" height="28" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-AGPL--3.0-6b7280" alt="许可证：AGPL-3.0" height="28" /></a>
  <a href="README.md"><img src="https://img.shields.io/badge/README-English-0969da" alt="English" height="28" /></a>
</p>

<p align="center">
  🎉 <b>OpenMathpix 已被下载超过 <a href="https://tooomm.github.io/github-release-stats/?username=JhuoW&repository=OpenMathpix">1,000</a> 次！</b>🎉
</p>

## 功能亮点

- 🚀 **新模型：我们开放了全新的公式截图识别模型 [screen2tex](https://huggingface.co/wei2hu0/screen2tex-student-104m)，更强大，也更快。**
  它已经部署在 OpenMathpix 中，并作为默认模型。模型细节见 [Technical Report（技术报告）](https://arxiv.org/abs/2612.32425)。

<p align="center">
  <a href="https://arxiv.org/abs/2612.32425"><img src="image/readme/tr.png" alt="screen2tex 技术报告首页" width="360" /></a>
</p>

- **随处截取。** PDF、幻灯片、网页、视频、扫描笔记都可以。按下 `Ctrl+Shift+S`，框选公式，
  LaTeX 就已经在剪贴板里了。也可以直接粘贴或拖入图片。
- **三个本地模型。** 默认的 screen2tex 速度快，印刷体公式识别准确，也能识别手写公式；MFR-1.5 体积最小；
  TexTeller 擅长长公式、多行公式和矩阵。点击一次即可下载，之后完全离线使用。
- **复制即可用。** 可复制为 LaTeX、`$…$`、`$$…$$`、`\[…\]`、`equation` 环境，或 MathML
  （粘贴到 Microsoft Word 中即为可编辑公式）。需要图片时，可 **复制图片** 或 **保存图片…** 为 PNG / SVG。
- 支持 English / 简体中文界面、浅色与深色主题，以及应用内更新。

## 下载安装

1. 在 [最新发布页面](https://github.com/JhuoW/OpenMathpix/releases/latest) 下载
   **OpenMathpix-Setup-&lt;版本号&gt;-x64.exe**（Windows 10 / 11，x64）。
2. 运行安装程序。安装程序暂未进行代码签名，Windows SmartScreen 可能提示“Windows 已保护你的电脑”，
   点击 **更多信息 → 仍要运行** 即可。每个版本都附有 `.sha256` 校验文件，可用
   `certutil -hashfile <文件> SHA256` 核对。
3. 本地模型依赖 [Microsoft Visual C++ x64 运行库](https://aka.ms/vc14/vc_redist.x64.exe)，大多数电脑已经安装。
   如果模型加载失败，请安装后重试。

<details>
<summary><b>Linux（预览版）</b></summary>

<br />

在[最新发布页面](https://github.com/JhuoW/OpenMathpix/releases/latest)下载以下任一 x86-64 安装包：

- **`openmathpix_<版本号>_amd64.deb`**：适用于 Ubuntu、Debian 及其衍生发行版，
  安装命令：`sudo apt install ./openmathpix_<版本号>_amd64.deb`
- **`openmathpix_<版本号>_x86_64.AppImage`**：适用于其他发行版，用 `chmod +x` 加上可执行权限后直接运行。
- **`openmathpix_<版本号>_linux_x64.tar.gz`**：解压到任意位置，运行其中的 `openmathpix`。

在 X11 会话中，截图快捷键和屏幕截图的用法与 Windows 相同。在 Wayland 会话中（较新的 Ubuntu 和
Fedora 默认使用 Wayland），应用无法自行注册全局快捷键或截取屏幕：

- 在桌面系统的设置中添加一个键盘快捷键，命令为 `openmathpix --snip`
  （AppImage 版请写 `.AppImage` 文件的完整路径，再加上 `--snip`）。
- 截图时，桌面系统可能会询问要共享哪个屏幕。
- 也可以先用桌面系统自带的截图工具把选区截到剪贴板，再运行 `openmathpix --recognize-clipboard`
  （或在 OpenMathpix 中按 `Ctrl+Shift+V`）。

托盘图标需要桌面系统支持系统托盘；GNOME 需要 AppIndicator 扩展，Ubuntu 已自带。设置、历史记录和模型
保存在 `~/.config/openmathpix`。卸载时会保留这些数据；如需彻底删除，请同时删除该文件夹和
`~/.config/autostart/openmathpix.desktop`。

</details>

## 快速上手

1. **选择模型。** 首次启动时，引导页会帮你选择并下载模型（推荐的模型约 170 MB），然后用示例公式测试。

   <img src="image/readme/guide-zh.png" alt="首次启动时选择模型的引导页" width="90%" />
2. **截图。** 在任意应用中按 `Ctrl+Shift+S`，或点击 **新建截图**。屏幕变暗后，拖动鼠标框选公式并保留少量边距。
   按 `Esc` 或单击右键可取消。

   <img src="image/readme/snip.png" alt="在 PDF 中框选公式" width="90%" />
3. **粘贴。** 识别结果会自动复制。可在 **设置 → 输出** 中更改默认格式，也可以在结果页使用 **复制为**。

## 选择模型

|          | **screen2tex**（默认） | **MFR-1.5**  | **TexTeller**                          |
| -------- | ---------------------------- | ------------------ | -------------------------------------------- |
| 适合     | 印刷体公式，也能识别手写公式 | 单个公式、行内公式 | 长公式、多行公式、矩阵、分段函数、对齐方程组 |
| 速度     | 最快，更准确                 | 快，最小           | 较慢，但最准确                               |
| 下载大小 | 约 170 MB                    | 约 120 MB          | 约 320 MB                                    |
| 运行内存 | 约 0.3–0.4 GB               | 约 0.3 GB          | 约 0.8 GB                                    |

三个模型可以同时安装，随时在 **设置 → 识别** 中切换。只有正在使用的模型会被加载，空闲几分钟后自动释放。
在 **本地模型** 列表中可以用示例公式测试模型、打开模型文件夹或删除模型。

模型从 Hugging Face 下载，每个文件都会按固定的 SHA-256 校验。取消的下载会从中断处继续。

<p align="center">
  <img src="image/readme/settings-zh.png" alt="已安装三个本地模型的识别设置" width="460" />
</p>

## [screen2tex](https://huggingface.co/wei2hu0/screen2tex-student-104m)：我们自研的模型

默认模型 screen2tex 是我们自己的工作：模型设计、训练数据的构建和训练全部由我们自行完成，目标只有一个，
在普通 CPU 上把屏幕上的公式转成 LaTeX。模型的设计、训练和评测详见
[Technical Report（技术报告）](https://arxiv.org/abs/2612.32425)。

| 在 OpenMathpix 中实测                           | [**screen2tex**](https://huggingface.co/wei2hu0/screen2tex-student-104m) | **MFR-1.5** | **TexTeller** |
| ----------------------------------------------- | ----------------------------------------------------------------------------- | ----------------- | ------------------- |
| 公开基准（UniMER-Test 抽样，1,188 张）          | **77.6%**                                                               | 66.7%             | 74.7%               |
| 深色主题截图（60 张）                           | 85.0%                                                                         | **90.0%**   | 0%                  |
| 截了整个屏幕，公式只占其中一小块（30 张）       | **100%**                                                                | 0%                | **100%**      |
| 截图带公式编号时，结果正确且已去掉编号（90 张） | **64.4%**                                                               | 0%                | 0%                  |
| 结果可直接用 pdfLaTeX 编译（1,200 条）          | **98.8%**                                                               | 97.8%             | 95.0%               |
| 单次识别耗时（中位数）                          | **0.12 秒**                                                             | 0.41 秒           | 0.41 秒             |

三个模型中 screen2tex 最快，也是唯一在深色主题和宽松框选下都能用的。“正确”指结果渲染出的公式与参考答案一致；
耗时在 Intel Core i9-12900K 台式机 CPU 上测得。

## 使用镜像加速下载

在直连 Hugging Face 很慢或无法访问的地区（例如中国大陆），可以改从 [hf-mirror.com](https://hf-mirror.com) 镜像下载模型：

1. 打开 **设置 → 识别**。首次启动时，可点击引导页底部的 **打开设置**。
2. 在 **本地模型** 下展开 **高级模型选项**。
3. 将 **下载源** 设为 **hf-mirror.com（镜像）**，然后点击 **下载本地模型**（或模型旁的 **下载**）。

<p align="center">
  <img src="image/readme/mirror-zh.png" alt="下载源已设为 hf-mirror.com 镜像的高级模型选项" width="460" />
</p>

该设置对三个模型都生效，并会被记住。从镜像下载的文件同样按固定的 SHA-256 校验，镜像无法篡改安装的模型。
下载进行中无法更改下载源，请在开始下载前选好。

## 快捷键

| 快捷键                  | 功能                               |
| ----------------------- | ---------------------------------- |
| `Ctrl+Shift+S`        | 在任意应用中截图（可在设置中修改） |
| `Ctrl+N`              | 在主窗口中新建截图                 |
| `Ctrl+V`              | 识别粘贴的图片                     |
| `Ctrl+Shift+V`        | 识别剪贴板中的图片                 |
| `Ctrl+Shift+C`        | 复制当前识别结果                   |
| `Ctrl+1` / `Ctrl+2` | 结果 / 历史记录                    |
| `Ctrl+,`              | 设置                               |
| `Esc` / 右键          | 取消截图                           |

## 更多

<details>
<summary><b>用 PaddleOCR 识别文字、表格和整页文档（可选，需联网）</b></summary>

<br />

本地模型专注于公式。如需识别文字、表格和图文混排页面，可以连接百度 AI Studio 的
[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) 服务（免费账号），或你自己部署的 PaddleOCR 服务。
使用此引擎时，截图会发送到该服务。

1. 登录 [aistudio.baidu.com/paddleocr](https://aistudio.baidu.com/paddleocr)，点击 **API**，选择模型，
   从示例代码中复制 `API_URL` 和 `TOKEN`。

   <img src="image/readme/aistudio-api.png" alt="在 AI Studio 中找到 API 地址和令牌" width="420" />
2. 在 **设置 → 识别** 中选择 **PaddleOCR API**，填写 **API 地址** 和 **访问令牌**，并选择对应的 **识别流程**。
3. 点击 **连接并使用**。OpenMathpix 会发送一张小测试图片，成功后才切换到 PaddleOCR。令牌会加密保存。

   <img src="image/readme/paddle-zh.png" alt="PaddleOCR 设置" width="420" />

| 识别流程         | 适用场景                       |
| ---------------- | ------------------------------ |
| PP-OCRv5         | 纯文字，支持中文和英文         |
| PP-StructureV3   | 公式、表格、图表及图文混排     |
| PaddleOCR-VL     | 基于视觉语言模型的文档解析     |
| PaddleOCR-VL-1.5 | 更高精度，支持印章和不规则文字 |

每个识别流程都有各自的 API 地址，切换流程时请同步更新。使用自行部署的服务时，填写其地址
（例如 `http://localhost:8080`），令牌留空即可。

</details>

<details>
<summary><b>不通过应用下载，手动安装模型</b></summary>

<br />

用浏览器下载以下文件（或从另一台电脑复制），放入同一个文件夹，然后在
**设置 → 识别 → 本地模型** 中点击 **导入…** 并选择该文件夹。OpenMathpix 会校验每个文件，
并直接使用该文件夹，请不要移动或删除它。

- **screen2tex**，来自[此固定版本](https://huggingface.co/wei2hu0/screen2tex-student-104m/tree/3319cbf24023f005d076999c6cc39e9e6ab71a3a)：
  `encoder.int8.onnx`、`decoder_mtp.int8.onnx`、`student_onnx.json`、`vocab.json`
  （仓库中的 `decoder.int8.onnx` 不需要下载）
- **MFR-1.5**，来自[此固定版本](https://huggingface.co/breezedeus/pix2text-mfr-1.5/tree/1cef9f0bdcd6a4c63df7de1311fb0894593340cc)：
  `encoder_model.onnx`、`decoder_model.onnx`、`config.json`、`generation_config.json`、
  `preprocessor_config.json`、`special_tokens_map.json`、`tokenizer.json`、`tokenizer_config.json`
- **TexTeller**，来自[此固定版本](https://huggingface.co/onnx-community/TexTeller3-ONNX/tree/ed90c6164810242882ca90863bb85697a76f4841)：
  `onnx/encoder_model_int8.onnx`、`onnx/decoder_model_merged_int8.onnx`、`config.json`、
  `generation_config.json`、`preprocessor_config.json`、`tokenizer.json`
  （两个 `.onnx` 文件需与其他文件放在同一层，不要放在子文件夹中）

</details>

<details>
<summary><b>从源码构建</b></summary>

<br />

需要 Node.js 22.12 或更高版本。

```bash
git clone https://github.com/JhuoW/OpenMathpix.git
cd OpenMathpix
npm install
npm run dev        # 以开发模式运行
npm run check      # 类型检查、代码检查、测试和生产构建
npm run package    # 在 dist/ 中生成 Windows 安装包
# 在 Linux 上：在 dist/linux/ 中生成 AppImage、.deb 和 .tar.gz
npx electron-builder --config electron-builder.linux.yml --linux --publish never
```

</details>

## 隐私

OpenMathpix 没有账号、广告或数据统计，开发者不会收到你的图片、识别结果或设置。

**图片如何识别**

截图时，OpenMathpix 在内存中截取屏幕，只识别你框选的区域。

- **本地模型**（screen2tex、MFR-1.5 和 TexTeller）在你的电脑上运行，图片不会上传。
- **PaddleOCR** 是可选功能，连接之前不会启用。它是由你自己选择的第三方服务或自建服务。用它识别时，每张图片会连同处理选项和你的访问令牌一起发送给该服务，由该服务按照它自己的隐私政策处理。

**保存了什么，如何删除**

所有数据都保存在你的电脑上，Windows 在 `%APPDATA%\openmathpix`，Linux 在 `~/.config/openmathpix`：

| 数据 | 保留多久 | 如何删除 |
| --- | --- | --- |
| **历史记录**：每次识别的结果、时间和预览图（宽度不超过 200 像素），不保存完整截图 | 最近 100 条，更早的会自动删除；可在 **设置 → 通用** 中改为 10～500 条 | 在 **历史记录** 页逐条删除，或点击 **全部清空** |
| **模型**：下载到上述文件夹或你选择的位置 | 直到你删除 | **设置 → 识别 → 卸载**；导入的模型文件夹不会被删除 |
| **设置**，包括 PaddleOCR 的服务地址和访问令牌；令牌由操作系统提供的保护机制加密 | 直到你修改或删除 | 退出 OpenMathpix（右键点击托盘图标，选择 **退出**），再删除上述文件夹中的 `config.json`。所有设置会恢复默认，历史记录和模型文件会保留 |

如需一次删除全部数据，请在卸载 OpenMathpix 时选择 **删除我的所有数据**。在 Linux 上，卸载会保留数据，请再手动删除上述文件夹。

**什么时候会联网**

- **更新**：每天最多一次向 GitHub 查询最新版本，你点击 **帮助 → 检查更新** 时也会查询。如需关闭每天的自动检查，请在 **设置 → 通用** 中取消勾选 **自动检查更新**。只有你选择下载时，才会下载更新。
- **模型**：由你点击下载，文件来自 Hugging Face，或你选择的镜像站 hf-mirror.com。
- **PaddleOCR**：仅在你连接之后。
- **拼写检查**：OpenMathpix 所用的 Electron 框架可能会从 Google 下载词典，不会发送你输入的内容。

检查更新和下载时不会附带个人信息，但和访问任何网站一样，对方服务器能看到你的 IP 地址。

## 参与贡献

欢迎有兴趣的开发者协助开发和测试 Mac 版本（*我还在攒钱买 Mac 😄*），包括屏幕录制权限适配、原生窗口与菜单交互，以及 Apple Silicon 和 Intel Mac 的应用打包。

欢迎[提交 Issue](https://github.com/JhuoW/OpenMathpix/issues) 交流，或[提交 Pull Request](https://github.com/JhuoW/OpenMathpix/pulls)。

## 下载统计

<p align="center">
  <img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD%E9%87%8F-1%2C320-2563eb?logo=github" alt="下载量 1,320" height="28" />
</p>

<p align="center">
  截至 2027 年 1 月 1 日，OpenMathpix 累计被下载 <b>1,320</b> 次。
</p>

## 许可证

OpenMathpix 采用 [GNU AGPL v3.0](LICENSE)（AGPL-3.0-only）许可证。

本项目基于 [screen2tex](https://huggingface.co/wei2hu0/screen2tex-student-104m)、
[Pix2Text MFR](https://github.com/breezedeus/Pix2Text)、[TexTeller](https://github.com/OleehyO/TexTeller)、
[ONNX Runtime](https://onnxruntime.ai)、[KaTeX](https://katex.org)、[MathJax](https://www.mathjax.org) 和
[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) 构建。这些项目的代码和模型权重保留各自的许可证，
详见[第三方声明](THIRD_PARTY_NOTICES.md)。
