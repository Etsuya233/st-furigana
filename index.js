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
            try {
                const annotated = await kuroshiro.convert(text, {
                    mode: mode,
                    to: 'hiragana',
                });

                // Only replace if annotation actually produced different output
                if (annotated !== text) {
                    const span = document.createElement('span');
                    span.innerHTML = annotated;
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
    container.querySelectorAll('[data-furigana="done"]').forEach(el => {
        while (el.firstChild) {
            el.parentNode.insertBefore(el.firstChild, el);
        }
        el.remove();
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

        // Clear existing and re-annotate
        clearAllAnnotations();
        if (settings.autoAnnotate) {
            annotateAllMessages();
        }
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
