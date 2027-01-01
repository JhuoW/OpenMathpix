<p align="center">
  <img src="image/readme/hero-en.png" alt="Snipping a formula from a PDF and getting its LaTeX in OpenMathpix" width="100%" />
</p>

<p align="center">
  <b>OpenMathpix: Snip any formula on screen and get LaTeX instantly.</b><br />
  Free and open source · Runs fully offline · Fast and accurate
</p>

<p align="center">
  <a href="https://github.com/JhuoW/OpenMathpix/releases/latest"><img src="https://img.shields.io/github/v/release/JhuoW/OpenMathpix?label=Download%20for%20Windows&logo=windows&color=2563eb" alt="Download for Windows" height="28" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-6b7280" alt="License: AGPL-3.0" height="28" /></a>
  <a href="README.zh-CN.md"><img src="https://img.shields.io/badge/README-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-0969da" alt="简体中文" height="28" /></a>
</p>

<p align="center">
  🎉 <b>OpenMathpix has been downloaded more than <a href="https://tooomm.github.io/github-release-stats/?username=JhuoW&repository=OpenMathpix">1,000</a> times!</b> 🎉
</p>

## Features

- 🚀 **New: we have released [screen2tex](https://huggingface.co/wei2hu0/screen2tex-student-104m),
  a brand-new formula recognition model for screenshots that is more powerful and faster.** It is
  already built into OpenMathpix as the default model. See the
  [Technical Report](https://arxiv.org/abs/2612.32425) for model details.

<p align="center">
  <a href="https://arxiv.org/abs/2612.32425"><img src="image/readme/tr.png" alt="First page of the screen2tex Technical Report" width="360" /></a>
</p>

- **Snip from anything.** PDFs, slides, web pages, videos, scanned notes. Press `Ctrl+Shift+S`, drag
  around a formula, and the LaTeX is already on your clipboard. You can also paste or drop an image.
- **Three local models.** The default, screen2tex, is fast and accurate on printed formulas and also
  reads handwriting. MFR-1.5 is the smallest download, and TexTeller is for long, multi-line and
  matrix-heavy formulas. Each downloads once with one click and then works offline.
- **Paste-ready output.** Copy as LaTeX, `$…$`, `$$…$$`, `\[…\]`, an `equation` environment, or
  MathML for an editable Microsoft Word equation. Need a picture instead? **Copy Image** or **Save Image…** as PNG or SVG.
- English and 简体中文 interface, light and dark themes, and update notifications.

## Download

1. Download **OpenMathpix-Setup-&lt;version&gt;-x64.exe** from the
   [latest release](https://github.com/JhuoW/OpenMathpix/releases/latest) (Windows 10 or 11, x64).
2. Run it. The installer is not code-signed yet, so Windows SmartScreen may say
   *Windows protected your PC*. Click **More info → Run anyway**. Each release also publishes a
   `.sha256` checksum you can compare with `certutil -hashfile <file> SHA256`.
3. Local models need the [Microsoft Visual C++ Redistributable (x64)](https://aka.ms/vc14/vc_redist.x64.exe),
   which most PCs already have. If a model fails to load, install it and try again.

<details>
<summary><b>macOS (Apple Silicon preview)</b></summary>

<br />

OpenMathpix now has a preview for Apple Silicon Macs.
Intel Macs aren't supported.
Download **OpenMathpix-&lt;version&gt;-arm64.dmg** and the matching `.sha256` file from the [latest release](https://github.com/JhuoW/OpenMathpix/releases/latest), then check the download:

```sh
shasum -a 256 -c OpenMathpix-*-arm64.dmg.sha256
```

Open the DMG, drag **OpenMathpix.app** to **Applications**, then eject the DMG.

We don't have an Apple Developer ID certificate, so the app is ad-hoc signed and not notarized.
macOS may warn that it can't verify the developer.
After checking the checksum, you can remove the download quarantine from OpenMathpix and launch it from Terminal:

```sh
xattr -dr com.apple.quarantine /Applications/OpenMathpix.app
open /Applications/OpenMathpix.app
```

This skips Gatekeeper's usual first-open check for this app copy only; it does not turn off Gatekeeper for other apps.
If you'd rather approve it in macOS, try opening the app once, then choose **Open Anyway** for OpenMathpix under **System Settings → Privacy & Security → Security**.

The first time you snip, macOS asks for Screen Recording access.
Allow OpenMathpix in **System Settings → Privacy & Security → Screen Recording**, then choose **Quit & Reopen** when prompted.
macOS may ask for permission again after an update.
The encrypted PaddleOCR token may also trigger another Keychain access prompt after an update.
**Start OpenMathpix when I sign in** is off by default on macOS.
Electron warns that login-item registration may fail in unsigned, unnotarized builds, so check **System Settings → General → Login Items & Extensions** after enabling it.

On macOS, **Help → Check for Updates** checks the latest version.
When a newer version is available, choose **Open Download Page** to get the DMG; updates are not installed in-app.
To update, quit OpenMathpix with **OpenMathpix → Exit**, download the new DMG and checksum, verify the checksum, then drag the app from the DMG into **Applications** and choose **Replace**.
If Gatekeeper blocks the replacement, repeat the Terminal quarantine-removal command above before launching it.

</details>

<details>
<summary><b>Linux (preview)</b></summary>

<br />

Download one of these x86-64 packages from the
[latest release](https://github.com/JhuoW/OpenMathpix/releases/latest):

- **`openmathpix_<version>_amd64.deb`** for Ubuntu, Debian and their derivatives:
  `sudo apt install ./openmathpix_<version>_amd64.deb`
- **`openmathpix_<version>_x86_64.AppImage`** for other distributions: make it executable with
  `chmod +x`, then run it.
- **`openmathpix_<version>_linux_x64.tar.gz`** to unpack anywhere and run `openmathpix`.

On an X11 session, the snip shortcut and screen capture work as on Windows. On Wayland (the
default on recent Ubuntu and Fedora), apps cannot grab keys or capture the screen by themselves:

- Add a keyboard shortcut in your desktop settings that runs `openmathpix --snip` (for the
  AppImage, the path of the `.AppImage` file followed by `--snip`).
- Your desktop may ask which screen to share when you snip.
- Or take an area screenshot to the clipboard with your desktop's own tool, then run
  `openmathpix --recognize-clipboard` (or press `Ctrl+Shift+V` in OpenMathpix).

The tray icon needs a desktop with a system tray; on GNOME, that is the AppIndicator extension,
which Ubuntu includes. Settings, history and models are stored in `~/.config/openmathpix`.
Uninstalling keeps them: to remove everything, also delete that folder and
`~/.config/autostart/openmathpix.desktop`.

</details>

## Getting started

1. **Pick a model.** On first launch, a short guide helps you choose and download a model
   (about 170 MB for the recommended one), then tests it on a sample formula.

   <img src="image/readme/guide-en.png" alt="The first-run guide for choosing a model" width="90%" />
2. **Snip.** Press `Ctrl+Shift+S` in any app, or click **New Snip**. The screen dims; drag around
   the formula, leaving a small margin. Press `Esc` or right-click to cancel.

   <img src="image/readme/snip.png" alt="Dragging a selection around a formula in a PDF" width="90%" />
3. **Paste.** The result is copied automatically. Change the default format in
   **Settings → Output**, or use **Copy as** on the result page.

## Choosing a model

|               | **screen2tex** (default)           | **MFR-1.5**            | **TexTeller**                                           |
| ------------- | ---------------------------------------- | ---------------------------- | ------------------------------------------------------------- |
| Best for      | Printed formulas; also reads handwriting | Single formulas, inline math | Long, multi-line formulas, matrices, cases, aligned equations |
| Speed         | Fastest, more accurate                   | Fast, smallest               | Slower, most accurate                                         |
| Download      | About 170 MB                             | About 120 MB                 | About 320 MB                                                  |
| Memory in use | About 0.3–0.4 GB                        | About 0.3 GB                 | About 0.8 GB                                                  |

You can install all three and switch any time in **Settings → Recognition**. Only the model in use is
loaded, and it is released after a few idle minutes. **Local Models** lets you test a model on a
sample formula, open its folder, or remove it.

Downloads come from Hugging Face, and every file is checked against a pinned SHA-256 hash.
Cancelled downloads resume where they stopped.

<p align="center">
  <img src="image/readme/settings-en.png" alt="Recognition settings with all three local models installed" width="460" />
</p>

## [screen2tex](https://huggingface.co/wei2hu0/screen2tex-student-104m), our own model

The default model, screen2tex, is our own work. We designed it, built its training data and trained
it ourselves for one job: turning a formula on screen into LaTeX on an ordinary CPU. How it was
built, trained and evaluated is described in the [Technical Report](https://arxiv.org/abs/2612.32425).

| Measured inside OpenMathpix                                   | [**screen2tex**](https://huggingface.co/wei2hu0/screen2tex-student-104m) | **MFR-1.5** | **TexTeller** |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------- | ------------------- |
| Public benchmark (UniMER-Test sample, 1,188 images)           | **77.6%**                                                               | 66.7%             | 74.7%               |
| Dark-theme screenshots (60)                                   | 85.0%                                                                         | **90.0%**   | 0%                  |
| Whole-screen capture with one formula on it (30)              | **100%**                                                                | 0%                | **100%**      |
| Equation number left out of a correct result (90 screenshots) | **64.4%**                                                               | 0%                | 0%                  |
| Result compiles with pdfLaTeX as returned (1,200)             | **98.8%**                                                               | 97.8%             | 95.0%               |
| Median time per formula                                       | **0.12 s**                                                              | 0.41 s            | 0.41 s              |

screen2tex is the fastest of the three and the only one that handles both dark themes and loose
selections. A result counts as correct when it renders to the same formula as the reference. Times
are from an Intel Core i9-12900K desktop CPU.

## Faster downloads with a mirror

Where Hugging Face is slow or blocked, for example in mainland China, download the models from the
[hf-mirror.com](https://hf-mirror.com) mirror instead:

1. Open **Settings → Recognition**. On first launch, click **Open Settings** at the bottom of the guide.
2. Under **Local Models**, expand **Advanced model options**.
3. Set **Download source** to **hf-mirror.com (mirror)**, then click **Download Local Model**
   (or **Download** next to a model).

<p align="center">
  <img src="image/readme/mirror-en.png" alt="Advanced model options with the download source set to hf-mirror.com" width="460" />
</p>

The setting applies to all three models and is remembered. Files from the mirror are checked against the
same pinned SHA-256 hashes, so the mirror cannot change what gets installed. Choose the source
before you start a download; it cannot be changed while one is running.

## Keyboard shortcuts

| Shortcut                | Action                                 |
| ----------------------- | -------------------------------------- |
| `Ctrl+Shift+S`        | Snip from any app (change in Settings) |
| `Ctrl+N`              | New snip from the app window           |
| `Ctrl+V`              | Recognize a pasted image               |
| `Ctrl+Shift+V`        | Recognize the image on the clipboard   |
| `Ctrl+Shift+C`        | Copy the current result                |
| `Ctrl+1` / `Ctrl+2` | Result / History                       |
| `Ctrl+,`              | Settings                               |
| `Esc` / right-click   | Cancel a snip                          |

## More

<details>
<summary><b>Text, tables and whole pages with PaddleOCR (optional, online)</b></summary>

<br />

The local models read formulas. For text, tables and mixed document pages, you can connect the
[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) service from Baidu AI Studio (free account)
or your own PaddleOCR server. With this engine, your snips are sent to that service.

1. Sign in at [aistudio.baidu.com/paddleocr](https://aistudio.baidu.com/paddleocr), click **API**,
   choose a model, and copy the `API_URL` and `TOKEN` from the example code.

   <img src="image/readme/aistudio-api.png" alt="Where to find the API URL and token on AI Studio" width="420" />
2. In **Settings → Recognition**, choose **PaddleOCR API**, paste the **API URL** and
   **Access Token**, and select the matching **Pipeline**.
3. Click **Connect & Use**. OpenMathpix sends one small test image and switches to PaddleOCR only
   if it works. The token is stored encrypted.

   <img src="image/readme/paddle-en.png" alt="PaddleOCR settings" width="420" />

| Pipeline         | Best for                                      |
| ---------------- | --------------------------------------------- |
| PP-OCRv5         | Plain text, Chinese and English               |
| PP-StructureV3   | Formulas, tables, charts and mixed layouts    |
| PaddleOCR-VL     | Document parsing with a vision-language model |
| PaddleOCR-VL-1.5 | Higher accuracy, seals and irregular text     |

Each pipeline has its own API URL. Update the URL when you switch pipelines. For a self-hosted
server, enter its address (for example `http://localhost:8080`) and leave the token empty.

</details>

<details>
<summary><b>Install a model without the in-app download</b></summary>

<br />

Download the files below with a browser (or copy them from another computer), put them in one
folder, then choose **Settings → Recognition → Local Models → Import…** and select that folder.
OpenMathpix checks every file and uses the folder in place, so keep it where it is.

- **screen2tex**, from [this revision](https://huggingface.co/wei2hu0/screen2tex-student-104m/tree/3319cbf24023f005d076999c6cc39e9e6ab71a3a):
  `encoder.int8.onnx`, `decoder_mtp.int8.onnx`, `student_onnx.json`, `vocab.json`
  (the repository's `decoder.int8.onnx` is not needed)
- **MFR-1.5**, from [this revision](https://huggingface.co/breezedeus/pix2text-mfr-1.5/tree/1cef9f0bdcd6a4c63df7de1311fb0894593340cc):
  `encoder_model.onnx`, `decoder_model.onnx`, `config.json`, `generation_config.json`,
  `preprocessor_config.json`, `special_tokens_map.json`, `tokenizer.json`, `tokenizer_config.json`
- **TexTeller**, from [this revision](https://huggingface.co/onnx-community/TexTeller3-ONNX/tree/ed90c6164810242882ca90863bb85697a76f4841):
  `onnx/encoder_model_int8.onnx`, `onnx/decoder_model_merged_int8.onnx`, `config.json`,
  `generation_config.json`, `preprocessor_config.json`, `tokenizer.json`
  (put the two `.onnx` files next to the others, not in a subfolder)

</details>

<details>
<summary><b>Build from source</b></summary>

<br />

Requires Node.js 22.12 or later.

```bash
git clone https://github.com/JhuoW/OpenMathpix.git
cd OpenMathpix
npm install
npm run dev        # run the app in development mode
npm run check      # type check, lint, tests and production build
npm run package    # build the Windows installer into dist/
# On Linux: build the AppImage, .deb and .tar.gz into dist/linux/
npx electron-builder --config electron-builder.linux.yml --linux --publish never
# On Apple Silicon macOS: build the arm64 DMG into dist/
npm run icons && npx electron-builder --config electron-builder.yml --mac dmg --arm64 --publish never
```

</details>

## Privacy

OpenMathpix has no accounts, ads or analytics. Its developers never receive your images, results or
settings.

**How images are recognized**

When you snip, OpenMathpix captures your screen in memory and recognizes only the area you select.

- **Local models** (screen2tex, MFR-1.5 and TexTeller) run on your computer. Your images are never
  uploaded.
- **PaddleOCR** is optional and off until you connect it. It is a third-party or self-hosted service
  that you choose. Every image you recognize with it is sent to that service, together with the
  processing options and your access token. The service processes them under its own privacy policy.

**What is stored, and how to delete it**

Everything is stored on your computer, in `%APPDATA%\openmathpix` on Windows and
`~/.config/openmathpix` on Linux:

| Data | How long it is kept | How to delete it |
| --- | --- | --- |
| **History:** the result, the time and a preview (at most 200 pixels wide) of each recognized image. Full screenshots are not saved. | The latest 100 entries; older ones are deleted automatically. You can choose 10 to 500 in **Settings → General**. | Delete single entries or use **Clear All** on the **History** page. |
| **Models** you download, here or in a folder you choose | Until you delete them | **Settings → Recognition → Uninstall**. Model folders you imported are never deleted. |
| **Settings**, including your PaddleOCR address and access token. The token is encrypted with your operating system's protection. | Until you change or delete them | Exit OpenMathpix (right-click its tray icon and choose **Exit**), then delete `config.json` in the folder above. This resets all settings; your history and model files are kept. |

To delete everything at once, uninstall OpenMathpix and choose **Delete all my data**. On Linux,
uninstalling keeps your data, so delete the folder above as well.

**When OpenMathpix goes online**

- **Updates:** it asks GitHub for the latest version at most once a day, and when you choose
  **Help → Check for Updates**. To turn the daily check off, go to **Settings → General** and clear
  **Check for updates automatically**. An update is downloaded only when you ask for it.
- **Models:** when you start a download, the files come from Hugging Face, or from hf-mirror.com if
  you select it.
- **PaddleOCR:** only if you have connected it.
- **Spell checking:** Electron, the framework OpenMathpix is built on, may download a dictionary from
  Google. What you type is not sent.

Update checks and downloads contain no personal data, but like any website, those servers can see
your IP address.

## Call for Contributions

Bug reports, recognition improvements, UI refinements, translations, documentation and code contributions are all welcome.

**Help us test the macOS preview.** The first release supports Apple Silicon only, not Intel Macs.
If you try it, reports about Screen Recording consent, native windows and menus, and installation are especially useful.

Have an idea or want to help? [Open an issue](https://github.com/JhuoW/OpenMathpix/issues) to discuss it, or [submit a pull request](https://github.com/JhuoW/OpenMathpix/pulls).

## Download Statistics

<p align="center">
  <img src="https://img.shields.io/badge/downloads-1%2C320-2563eb?logo=github" alt="1,320 downloads" height="28" />
</p>

<p align="center">
  As of 1 Jan 2027, OpenMathpix has been downloaded <b>1,320</b> times.
</p>

## License

OpenMathpix is licensed under the [GNU AGPL v3.0](LICENSE) (AGPL-3.0-only).

It builds on [screen2tex](https://huggingface.co/wei2hu0/screen2tex-student-104m),
[Pix2Text MFR](https://github.com/breezedeus/Pix2Text),
[TexTeller](https://github.com/OleehyO/TexTeller), [ONNX Runtime](https://onnxruntime.ai),
[KaTeX](https://katex.org), [MathJax](https://www.mathjax.org) and
[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR). Their code and model weights keep their
own licenses; see [Third-party notices](THIRD_PARTY_NOTICES.md).
