import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@13/dist/mermaid.esm.min.mjs';
import katex from 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.mjs';
import renderMathInElement from 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.mjs';
import DOMPurify from 'https://cdn.jsdelivr.net/npm/dompurify@3.5.1/+esm';
import { DOM } from './config.js';
import { handleSvgDownload, handlePngDownload, buildSvgFromMathElement } from './image-export.js';
import { invalidateScrollSyncCache } from './scroll-sync.js';

let isWasmReady = false;
let isPreviewLinkHandlerBound = false;

function slugifyHeading(text) {
    return text
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .replace(/\s+/g, '-');
}

function enhancePreviewLinksAndAnchors() {
    // 1. 為預覽區標題補上相容 GitHub 規則的 id，讓目錄錨點連結可正確對應
    const usedIds = new Set(
        Array.from(DOM.preview.querySelectorAll('[id]')).map((el) => el.id)
    );
    const slugCounts = new Map();

    DOM.preview.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((heading) => {
        if (heading.id) return;
        const baseSlug = slugifyHeading(heading.textContent || '');
        if (!baseSlug) return;

        let count = slugCounts.get(baseSlug) || 0;
        let candidate = count === 0 ? baseSlug : `${baseSlug}-${count}`;
        while (usedIds.has(candidate)) {
            count += 1;
            candidate = `${baseSlug}-${count}`;
        }
        slugCounts.set(baseSlug, count + 1);
        usedIds.add(candidate);
        heading.id = candidate;
    });

    // 2. 外部超連結改為新分頁開啟，避免跳離編輯器
    DOM.preview.querySelectorAll('a[href]').forEach((link) => {
        const href = (link.getAttribute('href') || '').trim();
        if (/^https?:\/\//i.test(href)) {
            link.setAttribute('target', '_blank');
            link.setAttribute('rel', 'noopener noreferrer');
        }
    });

    // 3. 委派處理預覽區內部錨點點擊，於預覽捲動容器內平滑捲動
    if (!isPreviewLinkHandlerBound) {
        isPreviewLinkHandlerBound = true;
        DOM.preview.addEventListener('click', (event) => {
            const link = event.target.closest('a[href^="#"]');
            if (!link || !DOM.preview.contains(link)) return;

            const rawHash = link.getAttribute('href').slice(1);
            if (!rawHash) return;

            let targetId = rawHash;
            try {
                targetId = decodeURIComponent(rawHash);
            } catch (_) {
                // 保留原始字串
            }

            const scrollContainer = DOM.preview.closest('.overflow-y-auto') || DOM.preview.parentElement;
            if (!scrollContainer) return;

            event.preventDefault();

            if (targetId === 'top') {
                scrollContainer.scrollTo({ top: 0, behavior: 'smooth' });
                return;
            }

            const targetEl =
                DOM.preview.querySelector(`[id="${CSS.escape(targetId)}"]`) ||
                document.getElementById(targetId);
            if (!targetEl) return;

            const rect = targetEl.getBoundingClientRect();
            const refEl = (rect.width === 0 && rect.height === 0 && targetEl.parentElement)
                ? targetEl.parentElement
                : targetEl;
            const containerRect = scrollContainer.getBoundingClientRect();
            const targetTop = scrollContainer.scrollTop + (refEl.getBoundingClientRect().top - containerRect.top) - 16;
            scrollContainer.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
        });
    }
}

// 初始化 Wasm (具備降級保護機制)
export const initWasm = async () => {
    try {
        if (!window.Go) {
            const script = document.createElement('script');
            script.src = './js/wasm_exec.js';
            document.head.appendChild(script);
            await new Promise((resolve) => script.onload = resolve);
        }
        
        const go = new window.Go();
        const response = await fetch('./js/diagram_opts.wasm');
        if (!response.ok) throw new Error(`HTTP 錯誤: ${response.status}`);

        let result;
        const contentType = response.headers.get('Content-Type');
        if (contentType && contentType.includes('application/wasm')) {
            result = await WebAssembly.instantiateStreaming(response, go.importObject);
        } else {
            console.warn("啟用 ArrayBuffer 降級載入 Wasm 模式");
            const buffer = await response.arrayBuffer();
            result = await WebAssembly.instantiate(buffer, go.importObject);
        }
        
        go.run(result.instance);
        isWasmReady = true;
        console.log("✅ Diagram Wasm 加速引擎載入完成");
    } catch (error) {
        console.error("❌ Wasm 載入失敗:", error);
    }
};

function buildMathCardHtml(renderedKatexHtml) {
    return `<div class="math-block-wrapper group relative my-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 transition-all hover:shadow-md flex flex-col overflow-hidden">
        <div class="math-content w-full overflow-x-auto p-6 text-center transition-all">${renderedKatexHtml}</div>
    </div>`;
}

// 呼叫 Wasm 解析文本，並將結果交由 KaTeX 渲染
function preprocessLatexWithWasm(markdown) {
    if (!isWasmReady || typeof window.goPreprocessLatex !== 'function') {
        console.warn("Wasm 尚未準備好，請稍候");
        return { processedText: markdown, mathStoreHtml: [], inlineCodeStore: [] };
    }

    const resultStr = window.goPreprocessLatex(markdown);
    const parsed = JSON.parse(resultStr);

    // Wasm 提取出公式後，交由 JS 的 KaTeX 進行高精度排版渲染
    const mathStoreHtml = parsed.mathStore.map(item => {
        try {
            if (item.type === 'block') {
                const rendered = katex.renderToString(item.expr, { displayMode: true, throwOnError: false, strict: false });
                return buildMathCardHtml(rendered);
            } else {
                return katex.renderToString(item.expr, { displayMode: false, throwOnError: false, strict: false });
            }
        } catch (e) {
            return item.raw;
        }
    });

    return {
        processedText: parsed.processedText,
        mathStoreHtml: mathStoreHtml,
        mathExtraLines: parsed.mathStore.map((item) => (item.raw.match(/\n/g) || []).length),
        inlineCodeStore: parsed.inlineCodeStore
    };
}

function parseMarkdownWithSourceLines(processedText, mathExtraLines = []) {
    const tokens = marked.lexer(processedText);
    let currentLine = 1;
    const htmlParts = [];

    for (const token of tokens) {
        const raw = token.raw || '';
        const startLine = currentLine;

        if (token.type !== 'space' && token.type !== 'def') {
            const subTokens = [token];
            subTokens.links = tokens.links;
            let blockHtml = marked.parser(subTokens);
            blockHtml = blockHtml.replace(
                /^(\s*<[a-zA-Z][\w-]*)([\s>])/,
                `$1 data-source-line="${startLine}"$2`
            );
            htmlParts.push(blockHtml);
        }

        let lineDelta = (raw.match(/\n/g) || []).length;
        if (mathExtraLines.length > 0) {
            const matches = raw.matchAll(/MATHTOKEN(\d+)END/g);
            for (const m of matches) {
                lineDelta += mathExtraLines[Number(m[1])] || 0;
            }
        }
        currentLine += lineDelta;
    }

    return htmlParts.join('\n');
}

export async function renderContent() {
    const rawText = DOM.editor.value || '';
    
    if (window.marked && isWasmReady) {
        const { processedText, mathStoreHtml, mathExtraLines, inlineCodeStore } = preprocessLatexWithWasm(rawText);
        
        let html = DOMPurify.sanitize(parseMarkdownWithSourceLines(processedText, mathExtraLines));
        
        // 將 Wasm 標記的 Token 還原為渲染後的 HTML
        html = html.replace(/INLINECODE(\d+)END/g, (_, idx) => inlineCodeStore[Number(idx)]);
        html = html.replace(/MATHTOKEN(\d+)END/g, (_, idx) => mathStoreHtml[Number(idx)]);
        DOM.preview.innerHTML = html;
        enhancePreviewLinksAndAnchors();
        invalidateScrollSyncCache();

        const mathWrappers = DOM.preview.querySelectorAll('.math-block-wrapper');
        mathWrappers.forEach((wrapper, idx) => {
            const mathContent = wrapper.querySelector('.math-content');
            if (mathContent) attachMathToolbar(wrapper, mathContent, idx);
        });
    } else {
        DOM.preview.innerHTML = "<p class='text-slate-500'>載入中，請稍候...</p>";
        return;
    }

    const codeBlocks = DOM.preview.querySelectorAll('code.language-mermaid');
    const renderPromises = Array.from(codeBlocks).map(async (block, index) => {
        const pre = block.parentElement;
        const container = document.createElement('div');
        container.className = 'mermaid-wrapper group relative my-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 transition-all hover:shadow-md flex flex-col overflow-hidden';
        if (pre?.dataset?.sourceLine) {
            container.dataset.sourceLine = pre.dataset.sourceLine;
        }
        
        const mDiv = document.createElement('div');
        mDiv.className = 'mermaid w-full overflow-auto p-6 text-center';
        const id = `mermaid-chart-${Date.now()}-${index}`;
        mDiv.id = id;
        
        let sourceText = block.textContent.replace(/[\u00A0\u3000\u200B]/g, ' ');
        
        try {
            // 取得 Mermaid 原始 SVG
            const { svg } = await mermaid.render(id, sourceText);
            
            // 透過 Wasm 進行高效能 SVG 字串改造 (取代原先的 DOM 操作)
            let optimizedSvg = svg;
            if (isWasmReady && typeof window.goFixMermaidSubgraphs === 'function') {
                optimizedSvg = window.goFixMermaidSubgraphs(svg);
            }
            mDiv.innerHTML = optimizedSvg;

            renderMathInElement(mDiv, {
                delimiters: [
                    { left: '$$', right: '$$', display: true },
                    { left: '$', right: '$', display: false },
                    { left: '\\(', right: '\\)', display: false },
                    { left: '[', right: ']', display: true }
                ],
                throwOnError: false,
                strict: false
            });
        } catch (err) {
            const errBox = document.createElement('div');
            errBox.className = 'p-4 bg-red-50 dark:bg-red-900/30 text-red-600 rounded-lg text-xs font-mono text-left';
            errBox.textContent = err?.message || '圖表渲染失敗';
            mDiv.replaceChildren(errBox);
        }
        
        container.appendChild(mDiv);
        pre.replaceWith(container);

        if (mDiv.querySelector('svg')) {
            attachToolbar(container, mDiv.querySelector('svg'), index);
        }
    });

    await Promise.all(renderPromises);
    invalidateScrollSyncCache();
}

function attachToolbar(container, svg, index) {
    const vbWidth = svg.viewBox?.baseVal?.width;
    const attrWidth = parseFloat(svg.getAttribute('width') || '0');
    const naturalWidth = (vbWidth && vbWidth > 0) ? vbWidth : (attrWidth > 0 ? attrWidth : svg.getBoundingClientRect().width || 600);

    let currentZoom = 100;
    let isFitMode = false;

    const applySize = () => {
        if (isFitMode) {
            svg.style.width = '100%';
            svg.style.minWidth = '0';
        } else {
            const targetWidth = Math.round(naturalWidth * (currentZoom / 100));
            svg.style.width = `${targetWidth}px`;
            svg.style.minWidth = `${targetWidth}px`;
        }
        svg.style.height = 'auto';
        svg.style.transition = 'width 0.2s cubic-bezier(0.4, 0, 0.2, 1), min-width 0.2s';
    };

    applySize();

    const toolbar = createToolbarButtons(
        () => {
            isFitMode = false;
            currentZoom = Math.min(300, currentZoom + 20);
            applySize();
        },
        () => {
            isFitMode = false;
            currentZoom = Math.max(20, currentZoom - 20);
            applySize();
        },
        () => handleSvgDownload(svg, index, 'vghtpe-chart'),
        () => handlePngDownload(svg, index, 'vghtpe-chart'),
        {
            label: 'Mermaid 圖表',
            onFitToggle: () => {
                isFitMode = !isFitMode;
                if (!isFitMode) currentZoom = 100;
                applySize();
                return isFitMode;
            }
        }
    );
    container.insertBefore(toolbar, container.firstChild);
}

function attachMathToolbar(container, mathContent, index) {
    let currentZoom = 100;
    mathContent.style.fontSize = '100%';
    mathContent.style.transition = 'font-size 0.2s cubic-bezier(0.4, 0, 0.2, 1)';

    const toolbar = createToolbarButtons(
        () => { currentZoom = Math.min(300, currentZoom + 20); mathContent.style.fontSize = `${currentZoom}%`; },
        () => { currentZoom = Math.max(40, currentZoom - 20); mathContent.style.fontSize = `${currentZoom}%`; },
        () => { const mathSvg = buildSvgFromMathElement(mathContent); handleSvgDownload(mathSvg, index, 'vghtpe-formula'); },
        () => { const mathSvg = buildSvgFromMathElement(mathContent); handlePngDownload(mathSvg, index, 'vghtpe-formula'); },
        { label: 'LaTeX 公式' }
    );
    container.insertBefore(toolbar, container.firstChild);
}

function createToolbarButtons(onZoomIn, onZoomOut, onDownloadSvg, onDownloadPng, options = {}) {
    const header = document.createElement('div');
    header.className = 'toolbar flex items-center justify-between gap-2 px-4 py-2 bg-slate-50/90 dark:bg-slate-800/90 border-b border-slate-200 dark:border-slate-700';

    const title = document.createElement('span');
    title.className = 'text-[11px] font-semibold tracking-wider text-slate-400 dark:text-slate-500 uppercase select-none';
    title.textContent = options.label || '預覽';

    const actions = document.createElement('div');
    actions.className = 'flex items-center gap-1';

    const btnBase = 'p-1.5 hover:bg-slate-200/70 dark:hover:bg-slate-700 rounded transition-colors text-slate-500 dark:text-slate-400 flex items-center gap-1';

    if (typeof options.onFitToggle === 'function') {
        const bFit = document.createElement('button');
        bFit.className = btnBase;
        bFit.title = '切換適應寬度 / 100% 原始尺寸';
        bFit.innerHTML = '<span class="text-[10px] font-bold">適應</span>';
        bFit.onclick = () => {
            const fitActive = options.onFitToggle();
            bFit.classList.toggle('bg-indigo-100', fitActive);
            bFit.classList.toggle('text-indigo-700', fitActive);
            bFit.classList.toggle('dark:bg-indigo-900/50', fitActive);
            bFit.classList.toggle('dark:text-indigo-300', fitActive);
        };
        actions.appendChild(bFit);
    }

    const bIn = document.createElement('button'); bIn.className = btnBase; bIn.title = '放大'; bIn.onclick = onZoomIn;
    bIn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>';

    const bOut = document.createElement('button'); bOut.className = btnBase; bOut.title = '縮小'; bOut.onclick = onZoomOut;
    bOut.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/></svg>';

    const bDlSvg = document.createElement('button'); bDlSvg.className = btnBase; bDlSvg.title = '下載 SVG'; bDlSvg.onclick = onDownloadSvg;
    bDlSvg.innerHTML = '<span class="text-[10px] font-bold">SVG</span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';

    const bDlPng = document.createElement('button'); bDlPng.className = btnBase; bDlPng.title = '下載 PNG'; bDlPng.onclick = onDownloadPng;
    bDlPng.innerHTML = '<span class="text-[10px] font-bold">PNG</span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';

    actions.append(bIn, bOut, bDlSvg, bDlPng);
    header.append(title, actions);
    return header;
}