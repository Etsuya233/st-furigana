# SillyTavern Furigana Extension Design

## Overview

A SillyTavern third-party extension that automatically annotates kanji in AI-generated Japanese messages with hiragana readings (furigana / 振り仮名). Processing is done entirely client-side using `kuroshiro` + `kuromoji.js`, requiring no external API calls.

## Core Requirements

| Requirement | Decision |
|---|---|
| Trigger | Automatic — after each character message renders |
| Annotation scope | Kanji only (平假名/片假名 left untouched) |
| Display modes | Ruby (`<ruby>`) AND bracket (`漢字（かんじ）`), switchable |
| Data source | Client-side: `kuroshiro` + `kuromoji.js` |
| Network dependency | None (offline-capable after first load) |

## Architecture

```
extensions/third-party/st-furigana/
├── manifest.json          # Extension metadata
├── index.js               # Entry point: events, settings UI, orchestration
├── lib/
│   ├── kuroshiro.min.js   # Japanese reading converter
│   └── kuroshiro-analyzer-kuromoji.min.js  # Morphological analyzer
└── style.css              # Ruby annotation styling
```

### Event Flow

1. `CHARACTER_MESSAGE_RENDERED` event fires (message is in DOM)
2. Check if extension is enabled
3. Extract text content from the message element
4. Detect kanji presence (regex `[\u4E00-\u9FFF]`)
5. Pass text to kuroshiro for annotation
6. Replace message innerHTML with annotated HTML

### Settings Panel

- **Enable/Disable** toggle
- **Display mode**: Ruby / Bracket (radio buttons)
- **Ruby font size**: slider (50%–100% of base font)

### Key Decisions

- Use `CHARACTER_MESSAGE_RENDERED` instead of `MESSAGE_RECEIVED` because we need DOM access to replace rendered HTML
- kuromoji dictionary files (~20MB) loaded from CDN on first init, then cached by browser
- Show a toast notification during first-time dictionary loading
