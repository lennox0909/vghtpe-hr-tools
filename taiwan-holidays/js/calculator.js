import { holidayData, checkDateStatus, formatDateStr } from './api.js';

const CALC_CACHE_KEY = 'tw_holiday_calc_results';
const MAX_CALC_CACHE_ENTRIES = 30;

const loadCalcCache = () => {
    try {
        const parsed = JSON.parse(localStorage.getItem(CALC_CACHE_KEY) || '{}');
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
};

const saveCalcCache = (cache) => {
    const keys = Object.keys(cache);
    while (keys.length > MAX_CALC_CACHE_ENTRIES) {
        const oldestKey = keys.shift();
        delete cache[oldestKey];
    }
    try {
        localStorage.setItem(CALC_CACHE_KEY, JSON.stringify(cache));
    } catch (e) {
        console.warn('無法寫入計算快取:', e);
    }
};

let calcCache = loadCalcCache();

export function renderYearlySummary() {
    const grid = document.getElementById('yearly-summary-grid');
    grid.innerHTML = '';

    // 自動從 holidayData 偵測最大年份 (例如 2027)
    const years = Object.keys(holidayData).map(d => parseInt(d.substring(0, 4))).filter(y => !isNaN(y));
    const maxYear = years.length ? Math.max(...years) : 2027;

    const titleEl = document.getElementById('yearly-summary-title');
    if (titleEl) titleEl.textContent = `歷年工作日總覽 (2017-${maxYear})`;

    for (let year = 2017; year <= maxYear; year++) {
        let workDays = calcCache[`${year}-01-01_${year}-12-31`]?.workDays || 0;
        if (!workDays) {
            let d = new Date(year, 0, 1), end = new Date(year, 11, 31);
            while (d <= end) { if (!checkDateStatus(d).isHoliday) workDays++; d.setDate(d.getDate() + 1); }
        }
        grid.innerHTML += `<div class="bg-blue-50/50 p-3 rounded-2xl border border-blue-100 text-center"><div class="text-xs text-slate-500 mb-1">${year} 年</div><div class="text-2xl font-black text-blue-600">${workDays}</div><div class="text-[10px] text-blue-400">工作日</div></div>`;
    }
}

export function performCalculation(startDate, endDate, label) {
    if (startDate > endDate) return { error: '開始日期不能大於結束日期。' };
    const key = `${formatDateStr(startDate)}_${formatDateStr(endDate)}`;
    if (!calcCache[key]) {
        let res = { totalDays: 0, workDays: 0, holidays: 0, details: [] }, d = new Date(startDate);
        while (d <= endDate) {
            res.totalDays++;
            const s = checkDateStatus(d);
            if (s.isHoliday) { res.holidays++; if (s.desc && s.desc !== '週末') res.details.push({ date: s.dateStr, type: 'holiday', text: s.desc }); }
            else { res.workDays++; if (s.isMakeupWork || s.desc) res.details.push({ date: s.dateStr, type: 'work', text: s.desc || '補班日' }); }
            d.setDate(d.getDate() + 1);
        }
        calcCache[key] = res;
        saveCalcCache(calcCache);
    }
    document.getElementById('res-period-label').textContent = label;
    const data = calcCache[key];
    document.getElementById('res-total').textContent = data.totalDays;
    document.getElementById('res-work').textContent = data.workDays;
    document.getElementById('res-holiday').textContent = data.holidays;
    
    const detailsList = document.getElementById('res-details-list');
    detailsList.replaceChildren();
    if (data.details.length) {
        const frag = document.createDocumentFragment();
        data.details.forEach((i) => {
            const li = document.createElement('li');
            li.className = 'flex justify-between items-center bg-white p-2 border-b';
            const dateSpan = document.createElement('span');
            dateSpan.className = 'font-mono text-xs';
            dateSpan.textContent = i.date;
            const textSpan = document.createElement('span');
            textSpan.className = `px-2 rounded text-[10px] font-semibold ${i.type === 'holiday' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'}`;
            textSpan.textContent = i.text;
            li.append(dateSpan, textSpan);
            frag.appendChild(li);
        });
        detailsList.appendChild(frag);
    } else {
        const emptyLi = document.createElement('li');
        emptyLi.className = 'text-slate-400 text-center py-4 italic text-sm';
        emptyLi.textContent = '無特殊國定假日';
        detailsList.appendChild(emptyLi);
    }
    document.getElementById('calc-results').classList.remove('hidden');
    if (window.innerWidth < 1024) document.getElementById('calc-results').scrollIntoView({ behavior: 'smooth' });
    return { success: true };
}