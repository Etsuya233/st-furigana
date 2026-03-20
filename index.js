// SillyTavern Furigana Extension
// Automatically annotates kanji in AI messages with hiragana readings.

const MODULE_NAME = 'st-furigana';
const extensionFolderPath = `scripts/extensions/third-party/st-furigana`;

const KANJI_REGEX = /[\u4E00-\u9FFF]/;
const KANA_REGEX = /[\u3040-\u309F\u30A0-\u30FF]/;
const DICT_CDN = 'https://cdn.jsdelivr.net/npm/kuromoji@0.1.2/dict/';

const defaultSettings = Object.freeze({
    autoAnnotate: true,     // real-time annotation on new messages
    menuButton: false,      // show per-message annotation button
    detectionMode: 'smart', // 'smart' (skip likely-Chinese) or 'global' (annotate all CJK)
    displayMode: 'furigana', // 'furigana' (ruby) or 'okurigana' (bracket)
    rubyFontSize: 75,        // percentage (50-100)
    inclusionMode: 'all',        // 'all' (no restriction) or 'brackets' (only inside specified brackets)
    inclusionBrackets: {
        fullwidthParens: false,  // （）
        halfwidthParens: false,  // ()
        squareBrackets: false,   // 【】
        cornerBrackets: false,   // 「」
    },
    customInclusions: '',        // user-defined pairs, e.g. "《》,〈〉"
    exclusionBrackets: {
        fullwidthParens: true,   // （）
        halfwidthParens: true,   // ()
        squareBrackets: false,   // 【】
        cornerBrackets: false,   // 「」
    },
    customExclusions: '',        // user-defined pairs, e.g. "《》,〈〉"
});

let kuroshiroInstance = null;
let initPromise = null;

// ─── Settings ──────────────────────────────────────────────────────

function getSettings() {
    const context = SillyTavern.getContext();
    if (!context.extensionSettings[MODULE_NAME]) {
        context.extensionSettings[MODULE_NAME] = structuredClone(defaultSettings);
    }
    const settings = context.extensionSettings[MODULE_NAME];
    for (const key of Object.keys(defaultSettings)) {
        if (!Object.hasOwn(settings, key)) {
            settings[key] = defaultSettings[key];
        }
    }
    // Migration: old 'enabled' → new 'autoAnnotate'
    if (Object.hasOwn(settings, 'enabled')) {
        settings.autoAnnotate = settings.enabled;
        delete settings.enabled;
    }
    return settings;
}

function saveSettings() {
    const context = SillyTavern.getContext();
    context.saveSettingsDebounced();
}

function isEnabled() {
    const settings = getSettings();
    return settings.autoAnnotate || settings.menuButton;
}

function applyRubyFontSize() {
    const settings = getSettings();
    document.documentElement.style.setProperty('--furigana-rt-size', `${settings.rubyFontSize}%`);
}

// ─── Library Loading & Init ────────────────────────────────────────

function loadScript(src) {
    return new Promise((resolve, reject) => {
        if (document.querySelector(`script[src="${src}"]`)) {
            return resolve();
        }
        const script = document.createElement('script');
        script.src = src;
        script.onload = resolve;
        script.onerror = () => reject(new Error(`Failed to load script: ${src}`));
        document.head.appendChild(script);
    });
}

async function initKuroshiro() {
    if (kuroshiroInstance) return kuroshiroInstance;
    if (initPromise) return initPromise;

    initPromise = (async () => {
        try {
            // Load UMD bundles — they expose window.Kuroshiro and window.KuromojiAnalyzer
            await loadScript(`/${extensionFolderPath}/lib/kuroshiro.min.js`);
            await loadScript(`/${extensionFolderPath}/lib/kuroshiro-analyzer-kuromoji.min.js`);

            toastr.info('Loading Japanese dictionary (~20MB, first time only)...', 'Furigana', {
                timeOut: 10000,
            });

            // UMD bundle: Kuroshiro exports class on .default, KuromojiAnalyzer exports directly
            const KuroshiroClass = Kuroshiro.default || Kuroshiro;
            const KuromojiAnalyzerClass = KuromojiAnalyzer.default || KuromojiAnalyzer;
            const kuroshiro = new KuroshiroClass();
            const analyzer = new KuromojiAnalyzerClass({ dictPath: DICT_CDN });

            await kuroshiro.init(analyzer);

            kuroshiroInstance = kuroshiro;
            toastr.success('Dictionary loaded. Furigana is ready!', 'Furigana');
            return kuroshiroInstance;
        } catch (error) {
            initPromise = null;
            console.error('[Furigana] Failed to initialize kuroshiro:', error);
            toastr.error('Failed to load Japanese dictionary. Check console for details.', 'Furigana');
            throw error;
        }
    })();

    return initPromise;
}

// ─── Annotation Logic ──────────────────────────────────────────────

/**
 * Determine whether a text node should be annotated based on detection mode.
 * In 'smart' mode, skip text nodes whose parent element has no kana (likely Chinese).
 */
function shouldAnnotateText(textNode, settings) {
    if (settings.detectionMode === 'global') return true;

    // Smart mode: check if the parent element's text contains any kana.
    // Japanese text almost always has hiragana particles (は、が、を etc.)
    const parentEl = textNode.parentElement;
    if (!parentEl) return true;

    // Walk up to find the closest block-level context (p, div, li, etc.)
    // to get a meaningful sentence context, not just the immediate inline wrapper
    const blockParent = parentEl.closest('p, div, li, blockquote, td, th, dd, dt, .mes_text') || parentEl;
    const contextText = blockParent.textContent || '';
    return KANA_REGEX.test(contextText);
}

// ─── Exclusion Bracket Helpers ─────────────────────────────────────

const BUILTIN_BRACKETS = {
    fullwidthParens: { open: '\uff08', close: '\uff09' },
    halfwidthParens: { open: '(', close: ')' },
    squareBrackets:  { open: '\u3010', close: '\u3011' },
    cornerBrackets:  { open: '\u300c', close: '\u300d' },
};

/**
 * Build the list of active exclusion bracket pairs from settings.
 */
function getExclusionPairs(settings) {
    const pairs = [];
    // Built-in pairs
    for (const [key, pair] of Object.entries(BUILTIN_BRACKETS)) {
        if (settings.exclusionBrackets && settings.exclusionBrackets[key]) {
            pairs.push(pair);
        }
    }
    // Custom pairs — format: "《》,〈〉" (every 2-char group is open+close)
    const custom = (settings.customExclusions || '').trim();
    if (custom) {
        for (const token of custom.split(',')) {
            const t = token.trim();
            if (t.length === 2) {
                pairs.push({ open: t[0], close: t[1] });
            }
        }
    }
    return pairs;
}

/**
 * Build the list of active inclusion bracket pairs from settings.
 */
function getInclusionPairs(settings) {
    const pairs = [];
    for (const [key, pair] of Object.entries(BUILTIN_BRACKETS)) {
        if (settings.inclusionBrackets && settings.inclusionBrackets[key]) {
            pairs.push(pair);
        }
    }
    const custom = (settings.customInclusions || '').trim();
    if (custom) {
        for (const token of custom.split(',')) {
            const t = token.trim();
            if (t.length === 2) {
                pairs.push({ open: t[0], close: t[1] });
            }
        }
    }
    return pairs;
}

/**
 * Split text into segments by bracket pairs.
 * Each segment: { text: string, insideBracket: boolean }
 */
function splitByBrackets(text, pairs) {
    if (!pairs.length) return [{ text, insideBracket: false }];

    // Build a regex that matches any open or close bracket
    const escaped = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = [];
    for (const p of pairs) {
        parts.push(escaped(p.open), escaped(p.close));
    }
    const splitRegex = new RegExp(`(${parts.join('|')})`);
    const tokens = text.split(splitRegex);

    // Build open→close map for quick lookup
    const openToClose = new Map();
    const closeSet = new Set();
    for (const p of pairs) {
        openToClose.set(p.open, p.close);
        closeSet.add(p.close);
    }

    const segments = [];
    let depth = 0;
    let expectedClose = null;
    let buffer = '';
    let bufferInside = false;

    for (const token of tokens) {
        if (openToClose.has(token) && depth === 0) {
            // Flush outside buffer
            if (buffer) segments.push({ text: buffer, insideBracket: false });
            buffer = token;
            bufferInside = true;
            expectedClose = openToClose.get(token);
            depth = 1;
        } else if (depth > 0 && token === expectedClose) {
            buffer += token;
            depth--;
            if (depth === 0) {
                segments.push({ text: buffer, insideBracket: true });
                buffer = '';
                bufferInside = false;
                expectedClose = null;
            }
        } else if (depth > 0 && openToClose.has(token) && openToClose.get(token) === expectedClose) {
            // Nested same-type bracket
            buffer += token;
            depth++;
        } else {
            buffer += token;
        }
    }
    // Flush remaining
    if (buffer) segments.push({ text: buffer, insideBracket: bufferInside && depth > 0 });

    return segments;
}

async function annotateElement(messageElement) {
    // Accept either a .mes block (finds .mes_text inside) or a .mes_text element directly
    let mesText;
    if (messageElement.classList && messageElement.classList.contains('mes_text')) {
        mesText = messageElement;
    } else {
        mesText = messageElement.querySelector ? messageElement.querySelector('.mes_text') : messageElement;
    }
    if (!mesText) return;

    const textContent = mesText.textContent || '';
    if (!KANJI_REGEX.test(textContent)) return;

    const settings = getSettings();

    // Smart mode early-exit: if entire message has no kana, skip
    if (settings.detectionMode === 'smart' && !KANA_REGEX.test(textContent)) return;

    let kuroshiro;
    try {
        kuroshiro = await initKuroshiro();
    } catch {
        return; // init failed, skip silently
    }

    // Process the HTML content
    // We need to annotate text while preserving existing HTML structure.
    // Walk through child nodes and annotate text content within them.
    await annotateNode(mesText, kuroshiro, settings);
}

async function annotateNode(node, kuroshiro, settings) {
    // Process child nodes in order
    const childNodes = Array.from(node.childNodes);

    for (const child of childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
            const text = child.textContent;
            if (!KANJI_REGEX.test(text)) continue;

            // Smart detection: skip text nodes in non-Japanese context
            if (!shouldAnnotateText(child, settings)) continue;

            const mode = settings.displayMode; // 'furigana' or 'okurigana'

            // Escape helper
            const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

            const isSmart = settings.detectionMode === 'smart';

            // Step 1: Inclusion — if mode is 'brackets', only text inside inclusion brackets is a candidate
            const inclusionPairs = (isSmart && settings.inclusionMode === 'brackets')
                ? getInclusionPairs(settings) : [];
            const inclusionSegments = inclusionPairs.length
                ? splitByBrackets(text, inclusionPairs)
                : [{ text, insideBracket: true }]; // 'all' mode: everything is included

            // Step 2: Exclusion — within included segments, skip bracket content without kana
            const exclusionPairs = isSmart ? getExclusionPairs(settings) : [];

            try {
                let resultHtml = '';
                let changed = false;

                for (const incSeg of inclusionSegments) {
                    // Outside inclusion brackets → pass through without annotation
                    if (inclusionPairs.length && !incSeg.insideBracket) {
                        resultHtml += esc(incSeg.text);
                        continue;
                    }

                    // Inside inclusion (or 'all' mode) → apply exclusion splitting
                    const exclSegments = splitByBrackets(incSeg.text, exclusionPairs);

                    for (const seg of exclSegments) {
                        // Inside exclusion bracket + no kana → skip (likely Chinese)
                        if (seg.insideBracket && !KANA_REGEX.test(seg.text)) {
                            resultHtml += esc(seg.text);
                            changed = true;
                            continue;
                        }
                        // Otherwise annotate normally
                        const annotated = await kuroshiro.convert(seg.text, {
                            mode: mode,
                            to: 'hiragana',
                        });
                        resultHtml += annotated;
                        if (annotated !== seg.text) changed = true;
                    }
                }

                // Also mark as changed if inclusion filtered out some segments
                if (inclusionPairs.length) changed = true;

                if (changed) {
                    const span = document.createElement('span');
                    span.classList.add('furigana-wrapper');
                    span.innerHTML = resultHtml;
                    child.parentNode.replaceChild(span, child);
                }
            } catch (error) {
                console.warn('[Furigana] Annotation failed for text chunk:', error);
            }
        } else if (child.nodeType === Node.ELEMENT_NODE) {
            // Skip <ruby> elements (already annotated), <script>, <style>, <code>, <pre>
            const tag = child.tagName.toLowerCase();
            if (['ruby', 'script', 'style', 'code', 'pre', 'textarea'].includes(tag)) continue;
            // Skip if already annotated
            if (child.dataset && child.dataset.furigana === 'done') continue;

            await annotateNode(child, kuroshiro, settings);
        }
    }

    // Mark as processed
    if (node.dataset) {
        node.dataset.furigana = 'done';
    }
}

// ─── Re-annotate all visible messages ──────────────────────────────

async function annotateAllMessages() {
    const messages = document.querySelectorAll('.mes[is_system="false"] .mes_text');
    for (const mesText of messages) {
        if (mesText.dataset && mesText.dataset.furigana === 'done') continue;
        const textContent = mesText.textContent || '';
        if (!KANJI_REGEX.test(textContent)) continue;

        try {
            let kuroshiro = await initKuroshiro();
            const settings = getSettings();
            await annotateNode(mesText, kuroshiro, settings);
        } catch {
            break; // init failed, stop
        }
    }
}

// Remove all furigana annotations from the DOM
function clearAllAnnotations() {
    document.querySelectorAll('.mes_text[data-furigana="done"]').forEach(mesText => {
        stripAnnotations(mesText);
    });
}

// ─── Per-message annotation (for manual button) ────────────────────

function stripAnnotations(container) {
    // Replace <ruby>base<rp>(</rp><rt>reading</rt><rp>)</rp></ruby> with just "base"
    container.querySelectorAll('ruby').forEach(ruby => {
        let baseText = '';
        for (const child of ruby.childNodes) {
            if (child.nodeType === Node.TEXT_NODE) {
                baseText += child.textContent;
            }
        }
        ruby.replaceWith(baseText);
    });

    // Unwrap annotation <span> wrappers (created by annotateNode) — merge their
    // text back into the parent so re-annotation gets clean sentence context.
    container.querySelectorAll('.furigana-wrapper').forEach(el => {
        while (el.firstChild) {
            el.parentNode.insertBefore(el.firstChild, el);
        }
        el.remove();
    });

    // Clean data-furigana attribute from structural elements (p, q, etc.)
    container.querySelectorAll('[data-furigana]').forEach(el => {
        delete el.dataset.furigana;
    });

    // Normalise adjacent text nodes that were split by the unwrapping
    container.normalize();

    // Clear marker on the container itself
    delete container.dataset.furigana;
}

async function annotateMessageByIndex(messageIndex) {
    const mesText = document.querySelector(`.mes[mesid="${messageIndex}"] .mes_text`);
    if (!mesText) return;

    // Toggle: if already annotated, just remove and return
    if (mesText.dataset.furigana === 'done') {
        stripAnnotations(mesText);
        return;
    }

    // Otherwise, annotate
    await annotateElement(mesText);
}

// ─── Message Menu Button ───────────────────────────────────────────

function addMenuButton(mesBlock) {
    const mesButtons = mesBlock.querySelector('.mes_buttons');
    if (!mesButtons) return;
    // Don't add if already present
    if (mesButtons.querySelector('.furigana-annotate-btn')) return;

    const btn = document.createElement('div');
    btn.classList.add('mes_button', 'furigana-annotate-btn', 'fa-solid', 'fa-language', 'interactable');
    btn.title = 'Toggle Furigana (振り仮名)';
    btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const mesId = mesBlock.getAttribute('mesid');
        if (mesId != null) {
            await annotateMessageByIndex(mesId);
        }
    });
    mesButtons.appendChild(btn);
}

function addMenuButtonsToAll() {
    const settings = getSettings();
    if (!settings.menuButton) return;

    document.querySelectorAll('.mes[is_system="false"]').forEach(mes => {
        addMenuButton(mes);
    });
}

function removeMenuButtonsFromAll() {
    document.querySelectorAll('.furigana-annotate-btn').forEach(btn => btn.remove());
}

// ─── Settings UI ───────────────────────────────────────────────────

function buildSettingsHtml() {
    const settings = getSettings();
    return `
    <div id="furigana-settings" class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
            <b>Furigana (振り仮名)</b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content" style="display: none;">
            <label>
                <input id="furigana-auto-annotate" type="checkbox" ${settings.autoAnnotate ? 'checked' : ''} />
                <span>Auto-annotate (実時間)</span>
            </label>
            <label>
                <input id="furigana-menu-button" type="checkbox" ${settings.menuButton ? 'checked' : ''} />
                <span>Message menu button (メニューボタン)</span>
            </label>

            <div class="furigana-mode-group">
                <small>Detection Mode:</small>
                <label>
                    <input type="radio" name="furigana-detection-mode" value="smart"
                        ${settings.detectionMode === 'smart' ? 'checked' : ''} />
                    <span>Smart (日本語のみ)</span>
                </label>
                <label>
                    <input type="radio" name="furigana-detection-mode" value="global"
                        ${settings.detectionMode === 'global' ? 'checked' : ''} />
                    <span>Global (全部標記)</span>
                </label>
            </div>

            <div class="furigana-inclusion-group" id="furigana-inclusion-group"
                style="${settings.detectionMode === 'smart' ? '' : 'display:none;'}">
                <small>Inclusion Scope (標記範囲):</small>
                <label>
                    <input type="radio" name="furigana-inclusion-mode" value="all"
                        ${settings.inclusionMode === 'all' ? 'checked' : ''} />
                    <span>All (全部)</span>
                </label>
                <label>
                    <input type="radio" name="furigana-inclusion-mode" value="brackets"
                        ${settings.inclusionMode === 'brackets' ? 'checked' : ''} />
                    <span>Brackets only (括弧内のみ)</span>
                </label>
                <div class="furigana-inclusion-brackets" id="furigana-inclusion-brackets"
                    style="${settings.inclusionMode === 'brackets' ? '' : 'display:none;'}padding-left:12px;">
                    <label>
                        <input type="checkbox" id="furigana-incl-fullwidth"
                            ${settings.inclusionBrackets.fullwidthParens ? 'checked' : ''} />
                        <span>（）</span>
                    </label>
                    <label>
                        <input type="checkbox" id="furigana-incl-halfwidth"
                            ${settings.inclusionBrackets.halfwidthParens ? 'checked' : ''} />
                        <span>()</span>
                    </label>
                    <label>
                        <input type="checkbox" id="furigana-incl-square"
                            ${settings.inclusionBrackets.squareBrackets ? 'checked' : ''} />
                        <span>【】</span>
                    </label>
                    <label>
                        <input type="checkbox" id="furigana-incl-corner"
                            ${settings.inclusionBrackets.cornerBrackets ? 'checked' : ''} />
                        <span>「」</span>
                    </label>
                    <div style="margin-top: 4px;">
                        <small>Custom pairs (自定義):</small>
                        <input type="text" id="furigana-custom-inclusions" class="text_pole"
                            placeholder="《》,〈〉" value="${settings.customInclusions || ''}" />
                    </div>
                </div>
            </div>

            <div class="furigana-exclusion-group" id="furigana-exclusion-group"
                style="${settings.detectionMode === 'smart' ? '' : 'display:none;'}">
                <small>Exclusion Brackets (括弧除外):</small>
                <label>
                    <input type="checkbox" id="furigana-excl-fullwidth"
                        ${settings.exclusionBrackets.fullwidthParens ? 'checked' : ''} />
                    <span>（）</span>
                </label>
                <label>
                    <input type="checkbox" id="furigana-excl-halfwidth"
                        ${settings.exclusionBrackets.halfwidthParens ? 'checked' : ''} />
                    <span>()</span>
                </label>
                <label>
                    <input type="checkbox" id="furigana-excl-square"
                        ${settings.exclusionBrackets.squareBrackets ? 'checked' : ''} />
                    <span>【】</span>
                </label>
                <label>
                    <input type="checkbox" id="furigana-excl-corner"
                        ${settings.exclusionBrackets.cornerBrackets ? 'checked' : ''} />
                    <span>「」</span>
                </label>
                <div style="margin-top: 4px;">
                    <small>Custom pairs (自定義):</small>
                    <input type="text" id="furigana-custom-exclusions" class="text_pole"
                        placeholder="《》,〈〉" value="${settings.customExclusions || ''}" />
                </div>
            </div>

            <div class="furigana-mode-group">
                <small>Display Mode:</small>
                <label>
                    <input type="radio" name="furigana-display-mode" value="furigana"
                        ${settings.displayMode === 'furigana' ? 'checked' : ''} />
                    <span>Ruby (上付き)</span>
                </label>
                <label>
                    <input type="radio" name="furigana-display-mode" value="okurigana"
                        ${settings.displayMode === 'okurigana' ? 'checked' : ''} />
                    <span>Bracket （括弧）</span>
                </label>
            </div>

            <div class="furigana-slider-group">
                <small>Ruby Size:</small>
                <input id="furigana-font-size" type="range" min="50" max="100" step="5"
                    value="${settings.rubyFontSize}" />
                <span id="furigana-font-size-value" class="furigana-slider-value">${settings.rubyFontSize}%</span>
            </div>
        </div>
    </div>`;
}

function bindSettingsEvents() {
    // Auto-annotate toggle
    $('#furigana-auto-annotate').on('change', function () {
        const settings = getSettings();
        settings.autoAnnotate = $(this).prop('checked');
        saveSettings();

        if (settings.autoAnnotate) {
            annotateAllMessages();
        }
    });

    // Menu button toggle
    $('#furigana-menu-button').on('change', function () {
        const settings = getSettings();
        settings.menuButton = $(this).prop('checked');
        saveSettings();

        if (settings.menuButton) {
            addMenuButtonsToAll();
        } else {
            removeMenuButtonsFromAll();
        }
    });

    // Detection mode radio
    $('input[name="furigana-detection-mode"]').on('change', function () {
        const settings = getSettings();
        settings.detectionMode = $(this).val();
        saveSettings();

        // Show/hide inclusion & exclusion bracket sections
        if (settings.detectionMode === 'smart') {
            $('#furigana-inclusion-group').show();
            $('#furigana-exclusion-group').show();
        } else {
            $('#furigana-inclusion-group').hide();
            $('#furigana-exclusion-group').hide();
        }

        // Clear existing and re-annotate
        clearAllAnnotations();
        if (settings.autoAnnotate) {
            annotateAllMessages();
        }
    });

    // Inclusion mode radio
    $('input[name="furigana-inclusion-mode"]').on('change', function () {
        const settings = getSettings();
        settings.inclusionMode = $(this).val();
        saveSettings();

        if (settings.inclusionMode === 'brackets') {
            $('#furigana-inclusion-brackets').show();
        } else {
            $('#furigana-inclusion-brackets').hide();
        }

        clearAllAnnotations();
        if (settings.autoAnnotate) annotateAllMessages();
    });

    // Inclusion bracket checkboxes
    const inclBracketMap = {
        'furigana-incl-fullwidth': 'fullwidthParens',
        'furigana-incl-halfwidth': 'halfwidthParens',
        'furigana-incl-square': 'squareBrackets',
        'furigana-incl-corner': 'cornerBrackets',
    };
    for (const [id, key] of Object.entries(inclBracketMap)) {
        $(`#${id}`).on('change', function () {
            const settings = getSettings();
            settings.inclusionBrackets[key] = $(this).prop('checked');
            saveSettings();
            clearAllAnnotations();
            if (settings.autoAnnotate) annotateAllMessages();
        });
    }

    // Custom inclusions text input
    $('#furigana-custom-inclusions').on('change', function () {
        const settings = getSettings();
        settings.customInclusions = $(this).val();
        saveSettings();
        clearAllAnnotations();
        if (settings.autoAnnotate) annotateAllMessages();
    });

    // Exclusion bracket checkboxes
    const exclBracketMap = {
        'furigana-excl-fullwidth': 'fullwidthParens',
        'furigana-excl-halfwidth': 'halfwidthParens',
        'furigana-excl-square': 'squareBrackets',
        'furigana-excl-corner': 'cornerBrackets',
    };
    for (const [id, key] of Object.entries(exclBracketMap)) {
        $(`#${id}`).on('change', function () {
            const settings = getSettings();
            settings.exclusionBrackets[key] = $(this).prop('checked');
            saveSettings();
            clearAllAnnotations();
            if (settings.autoAnnotate) annotateAllMessages();
        });
    }

    // Custom exclusions text input
    $('#furigana-custom-exclusions').on('change', function () {
        const settings = getSettings();
        settings.customExclusions = $(this).val();
        saveSettings();
        clearAllAnnotations();
        if (settings.autoAnnotate) annotateAllMessages();
    });

    // Display mode radio
    $('input[name="furigana-display-mode"]').on('change', function () {
        const settings = getSettings();
        settings.displayMode = $(this).val();
        saveSettings();

        // Clear existing and re-annotate
        clearAllAnnotations();
        if (settings.autoAnnotate) {
            annotateAllMessages();
        }
    });

    // Ruby font size slider
    $('#furigana-font-size').on('input', function () {
        const val = parseInt($(this).val());
        const settings = getSettings();
        settings.rubyFontSize = val;
        $('#furigana-font-size-value').text(`${val}%`);
        applyRubyFontSize();
        saveSettings();
    });
}

// ─── Entry Point ───────────────────────────────────────────────────

jQuery(async () => {
    const context = SillyTavern.getContext();

    // Inject settings panel (right column — visual/UI extensions)
    $('#extensions_settings2').append(buildSettingsHtml());
    bindSettingsEvents();
    applyRubyFontSize();

    // Listen for new character messages rendered in the DOM
    context.eventSource.on(context.event_types.CHARACTER_MESSAGE_RENDERED, async (messageIndex) => {
        const settings = getSettings();
        if (!settings.autoAnnotate) return;

        // Find the message element by index
        const messageElement = document.querySelector(`.mes[mesid="${messageIndex}"] .mes_text`);
        if (!messageElement) return;

        await annotateElement(messageElement);

        // Add menu button if enabled
        if (settings.menuButton) {
            const mesBlock = document.querySelector(`.mes[mesid="${messageIndex}"]`);
            if (mesBlock) addMenuButton(mesBlock);
        }
    });

    // Re-annotate after message edit (Bug 2 fix)
    context.eventSource.on(context.event_types.MESSAGE_UPDATED, async (messageIndex) => {
        const settings = getSettings();
        if (!settings.autoAnnotate) return;

        // Small delay to let the DOM re-render after edit
        await new Promise(resolve => setTimeout(resolve, 200));

        const messageElement = document.querySelector(`.mes[mesid="${messageIndex}"] .mes_text`);
        if (!messageElement) return;

        // Strip old annotations before re-annotating to prevent double-nested ruby
        stripAnnotations(messageElement);

        await annotateElement(messageElement);
    });

    // Re-annotate all messages when chat switches
    context.eventSource.on(context.event_types.CHAT_CHANGED, async () => {
        const settings = getSettings();

        // Small delay to let messages render
        await new Promise(resolve => setTimeout(resolve, 300));

        if (settings.autoAnnotate) {
            await annotateAllMessages();
        }
        if (settings.menuButton) {
            addMenuButtonsToAll();
        }
    });

    // Annotate existing messages on load if a chat is already open
    const settings = getSettings();
    if (context.chat && context.chat.length > 0) {
        await new Promise(resolve => setTimeout(resolve, 500));
        if (settings.autoAnnotate) {
            await annotateAllMessages();
        }
        if (settings.menuButton) {
            addMenuButtonsToAll();
        }
    }

    console.log('[Furigana] Extension loaded.');
});
