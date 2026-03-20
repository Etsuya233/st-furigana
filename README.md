# st-hrgn — Furigana for SillyTavern

A [SillyTavern](https://github.com/SillyTavern/SillyTavern) extension that automatically annotates Japanese kanji with **furigana** (振り仮名) — hiragana readings displayed above or beside the characters — making AI-generated Japanese text easier to read.

Powered by [Kuroshiro](https://github.com/hexenq/kuroshiro) + [Kuromoji](https://github.com/takuyaa/kuromoji.js) for accurate morphological analysis.

## ✨ Features

- **Auto-annotation** — New AI messages are annotated in real time as they appear.
- **Smart detection** — Distinguishes Japanese text from Chinese by checking for kana in the surrounding context, avoiding false positives.
- **Per-message toggle** — Optional button on each message to manually add/remove furigana.
- **Display modes**
  - *Ruby* — Standard `<ruby>` text above kanji (上付き).
  - *Bracket* — Readings in parentheses after kanji （括弧）.
- **Adjustable ruby size** — Slider to set the annotation font size (50%–100%).
- **Survives edits** — Annotations are automatically reapplied after a message is edited.
- **Chat switching** — All visible messages are re-annotated when switching chats.

## 📦 Installation

1. Open **SillyTavern** → *Extensions* → *Install Extension*.
2. Paste the repository URL:
   ```
   https://github.com/Etsuya/st-hrgn
   ```
3. Click **Install** and reload the page.

> [!NOTE]
> On first use, Kuroshiro downloads its Japanese dictionary (~20 MB) from a CDN. This is a one-time download and will be cached by the browser.

## ⚙️ Settings

After installation, open **Extensions** in the right sidebar and expand the **Furigana (振り仮名)** panel:

| Setting | Description |
|---|---|
| **Auto-annotate** | Annotate new messages automatically in real time. |
| **Message menu button** | Show a 🔤 button on each message to toggle furigana manually. |
| **Detection Mode — Smart** | Only annotate text that contains kana (skips likely-Chinese text). |
| **Detection Mode — Global** | Annotate all CJK text regardless of context. |
| **Display Mode — Ruby** | Standard ruby text above kanji. |
| **Display Mode — Bracket** | Readings in parentheses after kanji. |
| **Ruby Size** | Adjust the font size of ruby annotations (50%–100%). |

## 🛠️ Tech Stack

| Component | Purpose |
|---|---|
| [Kuroshiro](https://github.com/hexenq/kuroshiro) | Japanese text conversion (kanji → hiragana) |
| [Kuromoji.js](https://github.com/takuyaa/kuromoji.js) | Morphological analyzer (tokenizer + dictionary) |
| SillyTavern Extension API | Event hooks, settings persistence, UI integration |

## 📁 Project Structure

```
st-hrgn/
├── index.js          # Extension entry point & all logic
├── style.css         # Ruby, settings panel & button styles
├── manifest.json     # SillyTavern extension manifest
└── lib/
    ├── kuroshiro.min.js                  # Kuroshiro UMD bundle
    └── kuroshiro-analyzer-kuromoji.min.js # Kuromoji analyzer bundle
```

## 📄 License

MIT
