import { isDarkMode } from './theme.js';
import { showToast, triggerDownload, requestModalInput } from './utils.js';

const SVG_NS = 'http' + '://www.w3.org/2000/svg';
const XHTML_NS = 'http' + '://www.w3.org/1999/xhtml';
const KATEX_CSS_URL = 'https' + '://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css';
const KATEX_FONT_BASE = 'https' + '://cdn.jsdelivr.net/npm/katex@0.16.11/dist/';

let cachedKatexCssPromise = null;

/**
 * 將 ArrayBuffer 轉為 Base64 字串
 */
function arrayBufferToBase64(buffer) {
    let binary = '';
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

async function loadRawKatexCss() {
    try {
        const res = await fetch(KATEX_CSS_URL, { mode: 'cors', cache: 'no-store' });
        if (res.ok) return await res.text();
    } catch (e) {}

    // 備援：從頁面上已載入且啟用 CORS 的 document.styleSheets 直接讀取 KaTeX CSS 規則
    for (const sheet of Array.from(document.styleSheets)) {
        if (sheet.href && sheet.href.includes('katex') && sheet.href.endsWith('.css')) {
            try {
                return Array.from(sheet.cssRules).map((r) => r.cssText).join('\n');
            } catch (e) {}
        }
    }
    throw new Error('無法載入 KaTeX CSS');
}

/**
 * 下載 katex.min.css 並將裡面的所有 woff2 字型轉成 Base64 內嵌
 */
async function getKatexCssWithEmbeddedFonts() {
    if (cachedKatexCssPromise) return cachedKatexCssPromise;

    cachedKatexCssPromise = (async () => {
        try {
            let cssText = await loadRawKatexCss();

            // 收集所有 fonts/*.woff2 路徑
            const fontPaths = new Set();
            const woff2Regex = /fonts\/[A-Za-z0-9_-]+\.woff2/g;
            let match;
            while ((match = woff2Regex.exec(cssText)) !== null) {
                fontPaths.add(match[0]);
            }

            // 平行下載所有 woff2 並轉成 Base64 Data URI
            const fontDataMap = {};
            await Promise.all(
                Array.from(fontPaths).map(async (relPath) => {
                    try {
                        const fontRes = await fetch(KATEX_FONT_BASE + relPath, { mode: 'cors' });
                        if (fontRes.ok) {
                            const buf = await fontRes.arrayBuffer();
                            fontDataMap[relPath] = `data:font/woff2;base64,${arrayBufferToBase64(buf)}`;
                        }
                    } catch (e) {}
                })
            );

            // 移除備用的 woff 與 ttf 相對路徑宣告
            cssText = cssText.replace(/,\s*url\([^)]+\.woff\)[^,;}]*/g, '');
            cssText = cssText.replace(/,\s*url\([^)]+\.ttf\)[^,;}]*/g, '');

            // 將每個 fonts/xxx.woff2 替換為對應的 Base64 Data URI
            for (const [relPath, dataUri] of Object.entries(fontDataMap)) {
                cssText = cssText.split(relPath).join(dataUri);
            }

            return cssText;
        } catch (err) {
            console.warn('載入 KaTeX CSS 失敗:', err);
            cachedKatexCssPromise = null;
            return '';
        }
    })();

    return cachedKatexCssPromise;
}

/**
 * 將獨立 LaTeX / KaTeX 區塊公式封裝為標準 SVG 元素
 */
/**
 * 計算 KaTeX 公式實際內容範圍 (聯集 .base / .tag)，避免 block 層級的 .katex-html 吃掉整個容器寬度
 */
function measureMathContent(katexNode) {
    const parts = katexNode.querySelectorAll(':scope > .base, :scope > .tag');
    if (!parts.length) return katexNode.getBoundingClientRect();
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    parts.forEach((el) => {
        const r = el.getBoundingClientRect();
        left = Math.min(left, r.left);
        top = Math.min(top, r.top);
        right = Math.max(right, r.right);
        bottom = Math.max(bottom, r.bottom);
    });
    return { width: right - left, height: bottom - top };
}

export function buildSvgFromMathElement(mathEl) {
    const katexNode = mathEl.querySelector('.katex-html') || mathEl.querySelector('.katex') || mathEl;
    const displayNode = mathEl.querySelector('.katex-display') || mathEl.querySelector('.katex') || mathEl;

    const rect = measureMathContent(katexNode);
    const paddingX = 40;
    const paddingY = 28;
    const width = Math.ceil((rect.width || 360) + paddingX * 2);
    const height = Math.ceil((rect.height || 100) + paddingY * 2);

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('xmlns', SVG_NS);
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

    // 背景矩形
    const bgRect = document.createElementNS(SVG_NS, 'rect');
    bgRect.setAttribute('width', '100%');
    bgRect.setAttribute('height', '100%');
    bgRect.setAttribute('rx', '12');
    bgRect.setAttribute('fill', isDarkMode ? '#0f172a' : '#ffffff');
    svg.appendChild(bgRect);

    const fo = document.createElementNS(SVG_NS, 'foreignObject');
    fo.setAttribute('x', '0');
    fo.setAttribute('y', '0');
    fo.setAttribute('width', String(width));
    fo.setAttribute('height', String(height));

    const wrapper = document.createElementNS(XHTML_NS, 'div');
    wrapper.setAttribute('xmlns', XHTML_NS);
    wrapper.setAttribute('class', 'katex-export-container');
    const textColor = isDarkMode ? '#f8fafc' : '#0f172a';
    const computedFontSize = window.getComputedStyle(displayNode).fontSize || '18px';
    wrapper.setAttribute(
        'style',
        `width:${width}px;height:${height}px;display:flex;align-items:center;justify-content:center;color:${textColor};font-size:${computedFontSize};box-sizing:border-box;padding:${paddingY}px ${paddingX}px;margin:0;border:0;`
    );

    const clonedMath = displayNode.cloneNode(true);
    clonedMath.style.margin = '0';
    clonedMath.querySelectorAll('.katex-mathml').forEach((el) => el.remove());

    wrapper.appendChild(clonedMath);
    fo.appendChild(wrapper);
    svg.appendChild(fo);

    return svg;
}

/**
 * 為匯出的 SVG 注入 Tailwind 邊框重置、字型與完整 KaTeX 樣式
 */
/**
 * 取得 SVG 的自然尺寸 (優先使用 viewBox，不受預覽區縮放 / 適應模式影響)
 */
function getSvgNaturalBox(svg) {
    const vb = svg.viewBox && svg.viewBox.baseVal;
    if (vb && vb.width > 0 && vb.height > 0) {
        return { x: vb.x, y: vb.y, width: vb.width, height: vb.height, hasViewBox: true };
    }
    const w = parseFloat(svg.getAttribute('width') || '0');
    const h = parseFloat(svg.getAttribute('height') || '0');
    const rect = svg.getBoundingClientRect();
    return { x: 0, y: 0, width: w || rect.width || 400, height: h || rect.height || 120, hasViewBox: false };
}

export async function prepareSvgForExport(sourceSvg) {
    const clonedSvg = sourceSvg.cloneNode(true);
    clonedSvg.setAttribute('xmlns', SVG_NS);

    // 移除預覽區為了縮放而寫入的 inline 尺寸，否則會覆蓋 width/height 屬性導致匯出後比例跑掉
    ['width', 'min-width', 'max-width', 'height', 'transition'].forEach((prop) => clonedSvg.style.removeProperty(prop));
    if (!clonedSvg.getAttribute('style')?.trim()) clonedSvg.removeAttribute('style');

    const box = getSvgNaturalBox(sourceSvg);
    if (!clonedSvg.getAttribute('width') || clonedSvg.getAttribute('width').includes('%')) {
        clonedSvg.setAttribute('width', String(Math.ceil(box.width)));
    }
    if (!clonedSvg.getAttribute('height') || clonedSvg.getAttribute('height').includes('%')) {
        clonedSvg.setAttribute('height', String(Math.ceil(box.height)));
    }

    clonedSvg.querySelectorAll('.katex-mathml').forEach((el) => el.remove());

    clonedSvg.querySelectorAll('foreignObject > div').forEach((div) => {
        if (!div.getAttribute('xmlns')) {
            div.setAttribute('xmlns', XHTML_NS);
        }
    });

    const hasMath = Boolean(clonedSvg.querySelector('.katex, .katex-display, .katex-html, math'));

    // 關鍵修復：加上與 Tailwind Preflight 相同的 border-width: 0 重置！
    // 防止 KaTeX 內部的 .pstrut / .vlist / .mtable 定位元素因為瀏覽器預設 border-width: medium (3px) 而長出粗黑框！
    // 重現預覽頁 (Tailwind Preflight + mermaid-fixes.css) 對 foreignObject 內容的影響，
    // 讓匯出後的獨立 SVG / PNG 排版與 Mermaid 當初量測的尺寸一致
    const resetCss = `
        foreignObject *, foreignObject *::before, foreignObject *::after {
            box-sizing: border-box;
            border-width: 0;
            border-style: solid;
            border-color: currentColor;
        }
        foreignObject p { margin: 0; }
        foreignObject { overflow: visible; }
        rect:not([class]):not([id]):not([fill]):not([style]):not(.cluster rect):not(.clusters rect) { display: none; }
        .edgeLabel span:empty, .edgeLabel p:empty { display: none; }
        g.cluster .cluster-label foreignObject > div { white-space: nowrap; overflow: visible; max-width: none; }
        .katex-display { margin: 0 !important; }
        .katex-mathml { display: none !important; }
    `;

    let cssContent = resetCss;
    if (hasMath) {
        const katexCss = await getKatexCssWithEmbeddedFonts();
        // resetCss 必須放在 katexCss 之前，讓 katexCss 後面的 .frac-line (border-bottom-width: 0.04em) 能正常顯示分數線
        cssContent = resetCss + '\n' + katexCss;
    }

    const svgStyle = document.createElementNS(SVG_NS, 'style');
    svgStyle.textContent = cssContent;
    clonedSvg.insertBefore(svgStyle, clonedSvg.firstChild);

    const exportContainer = clonedSvg.querySelector('.katex-export-container');
    if (exportContainer && hasMath) {
        const xhtmlStyle = document.createElementNS(XHTML_NS, 'style');
        xhtmlStyle.textContent = cssContent;
        exportContainer.insertBefore(xhtmlStyle, exportContainer.firstChild);
    }

    let svgData = new XMLSerializer().serializeToString(clonedSvg);

    svgData = svgData.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (match) => {
        return match.replace(/&gt;/g, '>').replace(/&quot;/g, '"');
    });

    svgData = svgData
        .replace(/\[(https?:\/\/[^\]]+)\]\((https?:\/\/[^\)]+)\)/g, '$1')
        .replace(/<br\s*>/gi, '<br/>')
        .replace(/<hr\s*>/gi, '<hr/>')
        .replace(/&nbsp;/g, '&#160;');

    return svgData;
}

export async function handleSvgDownload(svg, index, prefix = 'vghtpe-chart') {
    const svgData = await prepareSvgForExport(svg);
    const content = '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\r\n' + svgData;
    const defaultBaseName = `${prefix}-${index + 1}`;
    const suggestedName = `${defaultBaseName}.svg`;
    const mimeType = 'image/svg+xml;charset=utf-8';

    if ('showSaveFilePicker' in window) {
        try {
            const handle = await window.showSaveFilePicker({
                suggestedName: suggestedName,
                types: [{ description: 'SVG 圖片', accept: { 'image/svg+xml': ['.svg'] } }]
            });
            const writable = await handle.createWritable();
            await writable.write(content);
            await writable.close();
            showToast(`已成功儲存為 ${handle.name}`);
            return;
        } catch (err) {
            if (err.name === 'AbortError') return;
        }
    }

    const filename = await requestModalInput(defaultBaseName, 'svg', '儲存為 SVG', '請輸入檔名進行快速下載：');
    if (filename) {
        triggerDownload(content, `${filename}.svg`, mimeType);
        showToast(`已成功下載：${filename}.svg`);
    }
}

export async function handlePngDownload(svg, index, prefix = 'vghtpe-chart') {
    // 一律以 SVG 自然尺寸 (viewBox) 為基準，不受預覽區「適應」或縮放影響
    const box = getSvgNaturalBox(svg);

    const isOffscreenMathSvg = !svg.isConnected;
    const padding = isOffscreenMathSvg ? 0 : 20;
    const width = Math.ceil(box.width + padding * 2);
    const height = Math.ceil(box.height + padding * 2);

    const workSvg = svg.cloneNode(true);
    workSvg.setAttribute('width', String(width));
    workSvg.setAttribute('height', String(height));
    workSvg.setAttribute('viewBox', `${box.x - padding} ${box.y - padding} ${box.width + padding * 2} ${box.height + padding * 2}`);

    const svgData = await prepareSvgForExport(workSvg);
    const svgUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgData);
    const defaultBaseName = `${prefix}-${index + 1}`;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = width * 2;
        canvas.height = height * 2;
        const ctx = canvas.getContext('2d');

        ctx.fillStyle = isDarkMode ? '#0f172a' : '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(2, 2);
        ctx.drawImage(img, 0, 0);

        canvas.toBlob(async (blob) => {
            if (!blob) {
                showToast('PNG 轉換失敗，請改用 SVG 格式下載', 'error');
                return;
            }
            const suggestedName = `${defaultBaseName}.png`;

            if ('showSaveFilePicker' in window) {
                try {
                    const handle = await window.showSaveFilePicker({
                        suggestedName: suggestedName,
                        types: [{ description: 'PNG 圖片', accept: { 'image/png': ['.png'] } }]
                    });
                    const writable = await handle.createWritable();
                    await writable.write(blob);
                    await writable.close();
                    showToast(`已成功儲存為 ${handle.name}`);
                    return;
                } catch (err) {
                    if (err.name === 'AbortError') return;
                }
            }

            const filename = await requestModalInput(defaultBaseName, 'png', '儲存為 PNG', '請輸入檔名進行快速下載：');
            if (filename) {
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${filename}.png`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
                showToast(`已成功下載：${filename}.png`);
            }
        }, 'image/png');
    };
    img.onerror = () => {
        showToast('無法將公式繪製為 PNG，請檢查 SVG 語法', 'error');
    };
    img.src = svgUrl;
}
