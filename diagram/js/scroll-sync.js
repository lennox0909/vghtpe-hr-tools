import { DOM } from './config.js';

let cachedAnchors = null;
let previewResizeObserver = null;

export function invalidateScrollSyncCache() {
    cachedAnchors = null;
}

function getPreviewScrollContainer() {
    if (!DOM.preview) return null;
    return DOM.preview.closest('.overflow-y-auto') || DOM.preview.parentElement;
}

function buildAnchorMap(scrollContainer, totalLines) {
    if (cachedAnchors) return cachedAnchors;

    const containerRect = scrollContainer.getBoundingClientRect();
    const scrollTop = scrollContainer.scrollTop;
    const maxPreviewScroll = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);

    const anchors = [{ line: 1, top: 0 }];
    const elements = DOM.preview.querySelectorAll('[data-source-line]');

    elements.forEach((el) => {
        const line = parseInt(el.dataset.sourceLine, 10);
        if (!Number.isFinite(line) || line < 1) return;

        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0 && !el.offsetParent) return;

        const top = Math.max(0, Math.min(maxPreviewScroll, scrollTop + (rect.top - containerRect.top)));
        const prev = anchors[anchors.length - 1];

        if (line > prev.line) {
            anchors.push({ line, top: Math.max(prev.top, top) });
        } else if (line === prev.line && top > prev.top) {
            prev.top = top;
        }
    });

    const endLine = Math.max(totalLines + 1, anchors[anchors.length - 1].line + 1);
    anchors.push({ line: endLine, top: maxPreviewScroll });

    cachedAnchors = anchors;
    return anchors;
}

function getEditorTopLine(cmEditor) {
    const scrollDOM = cmEditor.scrollDOM;
    const scrollTop = scrollDOM.scrollTop;
    const maxScroll = Math.max(0, scrollDOM.scrollHeight - scrollDOM.clientHeight);

    if (scrollTop <= 0) return 1;
    if (maxScroll > 0 && scrollTop >= maxScroll - 1) {
        return cmEditor.state.doc.lines + 1;
    }

    const block = cmEditor.lineBlockAtHeight(scrollTop);
    const line = cmEditor.state.doc.lineAt(block.from);
    const frac = block.height > 0
        ? Math.max(0, Math.min(1, (scrollTop - block.top) / block.height))
        : 0;
    return line.number + frac;
}

function scrollEditorToLine(cmEditor, targetLine) {
    const scrollDOM = cmEditor.scrollDOM;
    const doc = cmEditor.state.doc;
    const maxScroll = Math.max(0, scrollDOM.scrollHeight - scrollDOM.clientHeight);

    if (targetLine <= 1) {
        scrollDOM.scrollTop = 0;
        return;
    }
    if (targetLine >= doc.lines + 1) {
        scrollDOM.scrollTop = maxScroll;
        return;
    }

    const lineNum = Math.max(1, Math.min(doc.lines, Math.floor(targetLine)));
    const frac = Math.max(0, Math.min(1, targetLine - lineNum));
    const lineStart = doc.line(lineNum).from;
    const block = cmEditor.lineBlockAt(lineStart);
    const targetTop = block.top + frac * block.height;
    scrollDOM.scrollTop = Math.max(0, Math.min(maxScroll, targetTop));
}

function interpolateLineToPreviewTop(anchors, line) {
    if (line <= anchors[0].line) return anchors[0].top;
    const last = anchors[anchors.length - 1];
    if (line >= last.line) return last.top;

    let low = 0;
    let high = anchors.length - 1;
    while (low + 1 < high) {
        const mid = (low + high) >> 1;
        if (anchors[mid].line <= line) {
            low = mid;
        } else {
            high = mid;
        }
    }

    const a = anchors[low];
    const b = anchors[high];
    const span = b.line - a.line;
    const ratio = span > 0 ? (line - a.line) / span : 0;
    return a.top + ratio * (b.top - a.top);
}

function interpolatePreviewTopToLine(anchors, scrollTop) {
    if (scrollTop <= anchors[0].top) return anchors[0].line;
    const last = anchors[anchors.length - 1];
    if (scrollTop >= last.top) return last.line;

    let low = 0;
    let high = anchors.length - 1;
    while (low + 1 < high) {
        const mid = (low + high) >> 1;
        if (anchors[mid].top <= scrollTop) {
            low = mid;
        } else {
            high = mid;
        }
    }

    const a = anchors[low];
    const b = anchors[high];
    const span = b.top - a.top;
    const ratio = span > 0 ? (scrollTop - a.top) / span : 0;
    return a.line + ratio * (b.line - a.line);
}

export function initScrollSync(cmEditor) {
    const editorScroll = cmEditor?.scrollDOM;
    const previewScroll = getPreviewScrollContainer();
    if (!editorScroll || !previewScroll) return;

    let activeSource = null;
    let releaseTimer = null;
    let editorRaf = null;
    let previewRaf = null;

    const claimSource = (source) => {
        activeSource = source;
        clearTimeout(releaseTimer);
        releaseTimer = setTimeout(() => {
            activeSource = null;
        }, 120);
    };

    const syncPreviewFromEditor = () => {
        editorRaf = null;
        const totalLines = cmEditor.state.doc.lines;
        const anchors = buildAnchorMap(previewScroll, totalLines);
        const currentLine = getEditorTopLine(cmEditor);
        const targetTop = interpolateLineToPreviewTop(anchors, currentLine);
        if (Math.abs(previewScroll.scrollTop - targetTop) > 1) {
            previewScroll.scrollTop = targetTop;
        }
    };

    const syncEditorFromPreview = () => {
        previewRaf = null;
        const totalLines = cmEditor.state.doc.lines;
        const anchors = buildAnchorMap(previewScroll, totalLines);
        const targetLine = interpolatePreviewTopToLine(anchors, previewScroll.scrollTop);
        scrollEditorToLine(cmEditor, targetLine);
    };

    // 使用者主動操作任一側時，立即切換主導來源，避免快速切換捲動側產生延遲
    ['wheel', 'pointerdown', 'touchstart'].forEach((evt) => {
        editorScroll.addEventListener(evt, () => claimSource('editor'), { passive: true });
        previewScroll.addEventListener(evt, () => claimSource('preview'), { passive: true });
    });

    editorScroll.addEventListener('scroll', () => {
        if (activeSource === 'preview') return;
        claimSource('editor');
        if (!editorRaf) {
            editorRaf = requestAnimationFrame(syncPreviewFromEditor);
        }
    }, { passive: true });

    previewScroll.addEventListener('scroll', () => {
        if (activeSource === 'editor') return;
        claimSource('preview');
        if (!previewRaf) {
            previewRaf = requestAnimationFrame(syncEditorFromPreview);
        }
    }, { passive: true });

    if (previewResizeObserver) previewResizeObserver.disconnect();
    previewResizeObserver = new ResizeObserver(() => {
        invalidateScrollSyncCache();
    });
    previewResizeObserver.observe(DOM.preview);
    previewResizeObserver.observe(previewScroll);
}
