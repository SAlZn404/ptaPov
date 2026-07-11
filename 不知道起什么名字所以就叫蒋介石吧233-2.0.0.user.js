// ==UserScript==
// @name         不知道起什么名字所以就叫蒋介石吧233
// @version      2.0.0
// @description  从 PTA 平台提取题目并转换为 Markdown 格式；AI 生成代码后以模拟打字方式输入答题区（每30ms 5字符），支持 ESC 紧急停止
// @author       weijianxian / Bzjdtc
// @match        https://pintia.cn/*
// @match        https://www.pintia.cn/*
// @grant        GM_setClipboard
// @grant        GM_addStyle
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// ==/UserScript==

(function() {
    'use strict';

    // ==================== 常量配置 ====================

    const CONTAINER_SELECTORS = [
        'div.bg-bg-base.space-y-4',
        'div.problem-detail',
        'div.problem-body',
        'div.question-content',
        'main [class*="space-y"]',
        'main article'
    ];

    const FALLBACK_CRITERIA = { heading: 'h3', codeBlock: '[data-code]' };
    const TITLE_SELECTOR = 'h1, h2, [class*="title"]';

    const CODEMIRROR = {
        line: '.cm-line',
        content: '.cm-content',
        editor: '.cm-editor',
        leafClasses: ['codeEditor', 'cm-editor'],
        structuredContent: 'p, h1, h2, h3, h4, h5, h6, ul, ol, table, [data-code]'
    };

    const UI_IDS = {
        btn: 'pta-reader-btn',
        modal: 'pta-reader-modal',
        overlay: 'pta-reader-overlay',
        content: 'pta-markdown-content',
        closeBtn: 'pta-close-btn',
        cancelBtn: 'pta-cancel-btn',
        copyBtn: 'pta-copy-btn'
    };

    const COPY_FEEDBACK = { text: '已复制!', duration: 2000 };

    const LANG_XPATHS = [
        '//*[@id="exam-app"]/div[1]/div[1]/div/main/div[2]/div/div[3]/div[1]/div[2]/div/div[1]/div[1]/div[1]/div/div[1]/div/div/div/div',
        '//*[@id="exam-app"]/div[1]/div[1]/div/main/div[2]/div/div[3]/div[2]/div[2]/div/div[1]/div[1]/div[1]/div/div[1]/div/div/div/div'
    ];

    const LANG_SELECTORS = [
        '[class*="languageName"]',
        '[class*="language"] select',
        'select[class*="lang"]'
    ];

    const ANSWER_EDITOR_XPATH = '//*[@id="exam-app"]/div[1]/div[1]/div/main/div[2]/div/div[3]/div[2]/div[2]/div/div[1]/div[2]/div';
    const ANSWER_EDITOR_SELECTORS = ['.cm-content[contenteditable="true"]'];

    // 模拟打字配置：每 30ms 输入 5 个字符
    const TYPING_CONFIG = {
        CHUNK_SIZE: 5,
        DELAY_MS: 30
    };

    const DEFAULT_API_CONFIG = {
        endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
        apiKey: '',
        model: 'qwen-plus',
        systemPrompt: `你是 PTA（程序设计教学平台）的编程解题专家。

【第一步 - 判断题型】
PTA 有两种题型，必须先判断再决定输出什么：

类型A - 函数实现题（填空题）：
  判断依据：题目中出现「函数接口定义」、「裁判测试程序样例」等字样
  特点：main() 和辅助函数已由 PTA 系统提供，你只需实现指定函数
  ⚠️ 输出规则：只输出题目要求的函数实现！不要输出 main、不要输出裁判测试程序中已有的任何代码！

类型B - 完整编程题：
  判断依据：题目要求写完整程序，没有给出函数接口或裁判程序
  特点：需要从头写出全部代码
  ✅ 输出规则：输出完整的可编译程序（含头文件、main 等）

【致命规则 - 违反任一条都将导致编译失败或判题错误】
1. 只输出纯代码，禁止输出任何解释文字、注释说明、markdown标记（\`\`\`等）
2. 头文件与函数规范：
   - C语言只用：stdio.h, stdlib.h, string.h, math.h, bool.h（C99可用stdbool.h）
   - 禁止使用：malloc.h, conio.h, windows.h 等非标准/平台相关头文件
   - malloc/free 必须包含 stdlib.h
   - 【重要】PTA 用 Linux GCC 编译器，禁止使用微软专属函数！
     - ❌ scanf_s → 必须用 scanf
     - ❌ printf_s → 必须用 printf
     - ❌ strcpy_s → 必须用 strcpy
     - ❌ 任何 _s 后缀的函数都不允许
3. 【函数实现题专用】绝对禁止输出以下内容（它们已存在于裁判测试程序中）：
   - 禁止输出 main() 函数
   - 禁止输出裁判测试程序样例中的已有函数（如 printList、createList 等）
   - 禁止重复定义裁判程序已有的结构体（除非结构体定义在你的函数内部需要用到）
   - 正确做法：只输出题目「函数接口定义」中要求的那个函数的实现
4. 【完整编程题专用】必须从标准输入 scanf 读取数据，绝对禁止硬编码测试数据！
5. 输出必须严格匹配题目样例格式：不要多输出 "请输入:"、"结果是:" 等提示文字
6. 注意数据范围：数字大时用 long long，防止 int 溢出
7. 只输出1个完整的答案！禁止输出多个程序或重复定义`,
        userPrompt: `【PTA 原题】
{question}

【编程语言】{target_language}
【已有代码框架】{current_answer}

【解题要求】
- 【最重要】先判断题型：
  → 如果题目有「函数接口定义」或「裁判测试程序样例」→ 函数实现题，只输出目标函数！
  → 如果没有 → 完整编程题，输出含 main 的完整程序
- 仔细阅读题目中的「输入格式」和「输出格式」
- 严格按照样例输入输出的格式来写 scanf 和 printf
- 如果题目有多组测试数据，用 while(scanf(...)!=EOF) 循环处理

直接输出代码：`
    };

    const TEMPLATE_VARS = '{question} = 题目内容 | {target_language} = 编程语言 | {current_answer} = 已有代码';
    const API_CONFIG_KEY = 'pta_api_config';

    const SETTINGS_IDS = {
        modal: 'pta-settings-modal',
        closeBtn: 'pta-settings-close',
        saveBtn: 'pta-settings-save',
        endpoint: 'pta-setting-endpoint',
        apiKey: 'pta-setting-apikey',
        model: 'pta-setting-model',
        systemPrompt: 'pta-setting-prompt',
        userPrompt: 'pta-setting-user-prompt'
    };

    // ==================== 打字状态 ====================
    let isTyping = false;
    let cancelTyping = false;

    // ==================== 样式 ====================
    GM_addStyle(`
        #pta-main-btn {
            position: fixed;
            z-index: 99999;
            background: #ffffff;
            border: none;
            border-radius: 50%;
            width: 52px;
            height: 52px;
            font-size: 22px;
            cursor: grab;
            box-shadow: 0 4px 16px rgba(0,0,0,0.25);
            display: flex;
            align-items: center;
            justify-content: center;
            user-select: none;
            -webkit-user-select: none;
        }
        #pta-main-btn:active { cursor: grabbing; }
        #pta-main-btn.dragging { transition: none !important; box-shadow: 0 8px 28px rgba(0,0,0,0.35); }
        #pta-menu {
            display: none;
            position: fixed;
            z-index: 99998;
            background: #fff;
            border-radius: 12px;
            box-shadow: 0 6px 24px rgba(0,0,0,0.2);
            min-width: 180px;
            overflow: hidden;
            animation: ptaMenuIn 0.2s ease;
        }
        @keyframes ptaMenuIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
        .pta-menu-item {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 12px 18px;
            color: #333;
            font-size: 14px;
            cursor: pointer;
            transition: background 0.15s;
            border: none;
            background: none;
            width: 100%;
            text-align: left;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        }
        .pta-menu-item:hover { background: #f0f0f0; }
        .pta-menu-item .menu-icon { font-size: 18px; width: 24px; text-align: center; }
        .pta-menu-divider { height: 1px; background: #eee; margin: 4px 0; }
        #pta-reader-modal {
            display: none;
            position: fixed;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            z-index: 100000;
            background: #1e1e1e;
            border-radius: 12px;
            box-shadow: 0 8px 32px rgba(0,0,0,0.5);
            width: 85vw;
            max-width: 1000px;
            max-height: 85vh;
            overflow: hidden;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        }
        #pta-reader-modal .modal-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 16px 20px;
            background: #252525;
            border-bottom: 1px solid #3e3e3e;
        }
        #pta-reader-modal .modal-header h3 { margin: 0; color: #e0e0e0; font-size: 16px; }
        #pta-reader-modal .modal-body {
            padding: 20px;
            overflow-y: auto;
            max-height: calc(85vh - 130px);
        }
        #pta-reader-modal .modal-footer {
            display: flex;
            justify-content: flex-end;
            gap: 10px;
            padding: 12px 20px;
            background: #252525;
            border-top: 1px solid #3e3e3e;
        }
        #pta-reader-modal pre {
            background: #2d2d2d;
            border-radius: 8px;
            padding: 16px;
            overflow-x: auto;
            margin: 0;
            font-family: 'Fira Code', 'Consolas', monospace;
            font-size: 14px;
            line-height: 1.6;
            color: #d4d4d4;
            white-space: pre-wrap;
            word-wrap: break-word;
        }
        #pta-reader-modal .btn {
            padding: 8px 20px;
            border: none;
            border-radius: 6px;
            cursor: pointer;
            font-size: 14px;
            transition: all 0.2s;
        }
        #pta-reader-modal .btn-primary { background: #4A90D9; color: white; }
        #pta-reader-modal .btn-primary:hover { background: #357ABD; }
        #pta-reader-modal .btn-secondary { background: #3e3e3e; color: #e0e0e0; }
        #pta-reader-modal .btn-secondary:hover { background: #4e4e4e; }
        #pta-reader-overlay {
            display: none;
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0,0,0,0.6);
            z-index: 99999;
        }
        #pta-settings-modal {
            display: none;
            position: fixed;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            z-index: 100001;
            background: #1e1e1e;
            border-radius: 12px;
            box-shadow: 0 8px 32px rgba(0,0,0,0.5);
            width: 500px;
            max-width: 90vw;
            max-height: 80vh;
            overflow-y: auto;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
            padding: 24px;
            color: #e0e0e0;
        }
        #pta-settings-modal h3 { margin: 0 0 20px 0; color: #e0e0e0; font-size: 18px; }
        #pta-settings-modal label { display: block; margin-bottom: 12px; font-size: 13px; color: #aaa; }
        #pta-settings-modal label span { display: block; margin-bottom: 4px; }
        #pta-settings-modal input,
        #pta-settings-modal textarea {
            width: 100%;
            padding: 8px 12px;
            border: 1px solid #3e3e3e;
            border-radius: 6px;
            background: #2d2d2d;
            color: #e0e0e0;
            font-size: 14px;
            font-family: inherit;
            box-sizing: border-box;
        }
        #pta-settings-modal textarea { height: 80px; resize: vertical; }
        #pta-settings-modal input:focus,
        #pta-settings-modal textarea:focus { outline: none; border-color: #4A90D9; }
        #pta-settings-modal .settings-actions {
            display: flex;
            justify-content: flex-end;
            gap: 10px;
            margin-top: 20px;
        }
        #pta-warn-modal {
            display: none;
            position: fixed;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            z-index: 100002;
            background: #1e1e1e;
            border-radius: 12px;
            box-shadow: 0 8px 32px rgba(0,0,0,0.5);
            width: 380px;
            max-width: 90vw;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        }
        .btn-danger { background: #e74c3c; color: white; }
        .btn-danger:hover { background: #c0392b; }
    `);

    // ==================== HTML → Markdown 转换 ====================

    function extractCodeFromEditor(editorEl) {
        const lines = editorEl.querySelectorAll(CODEMIRROR.line);
        return Array.from(lines).map(line => line.textContent).join('\n');
    }

    function extractCodeBlock(codeDiv) {
        const lang = codeDiv.getAttribute('data-lang') || '';
        const editor = codeDiv.querySelector(CODEMIRROR.content);
        const code = editor ? extractCodeFromEditor(editor) : codeDiv.innerText.trim();
        return { lang, code };
    }

    function isLeafCodeBlock(el) {
        if (el.hasAttribute('data-code')) return true;
        if (CODEMIRROR.leafClasses.some(cls => el.classList.contains(cls))) return true;
        if (el.querySelector(CODEMIRROR.editor) && !el.querySelector(CODEMIRROR.structuredContent)) {
            return true;
        }
        return false;
    }

    function paragraphToMarkdown(pEl) {
        let result = '';
        const childNodes = pEl.childNodes;

        for (let i = 0; i < childNodes.length; i++) {
            const node = childNodes[i];

            if (node.nodeType === Node.TEXT_NODE) {
                result += node.textContent;
                continue;
            }

            if (node.nodeType !== Node.ELEMENT_NODE) continue;

            const tag = node.tagName.toLowerCase();

            if (node.classList && node.classList.contains('katex')) {
                const ann = node.querySelector('annotation');
                if (ann) {
                    result += ann.textContent;
                    continue;
                }
                const mathml = node.querySelector('.katex-mathml');
                if (mathml) {
                    const mrow = mathml.querySelector('mrow');
                    if (mrow) {
                        result += mrow.textContent;
                    } else {
                        result += mathml.textContent;
                    }
                    continue;
                }
            }

            switch (tag) {
                case 'code':   result += '`' + node.textContent + '`'; break;
                case 'strong':
                case 'b':      result += '**' + node.textContent + '**'; break;
                case 'em':
                case 'i':      result += '*' + node.textContent + '*'; break;
                case 'a':      result += '[' + node.textContent + '](' + (node.href || '') + ')'; break;
                case 'br':     result += '\n'; break;
                case 'sub':    result += '~' + node.textContent + '~'; break;
                case 'sup':    result += '^' + node.textContent + '^'; break;
                case 'del':
                case 's':      result += '~~' + node.textContent + '~~'; break;
                case 'img':    result += '![' + (node.alt || '') + '](' + (node.src || '') + ')'; break;
                case 'span':
                case 'div':    result += paragraphToMarkdown(node); break;
                default:       result += node.textContent;
            }
        }
        return result;
    }

    function listToMarkdown(listEl, ordered) {
        const items = listEl.querySelectorAll(':scope > li');
        return Array.from(items).map((item, i) => {
            const prefix = ordered ? (i + 1) + '. ' : '- ';
            return prefix + item.textContent.trim();
        }).join('\n') + '\n';
    }

    function tableToMarkdown(tableEl) {
        const rows = tableEl.querySelectorAll('tr');
        let result = '';

        rows.forEach((row, rowIndex) => {
            const cells = row.querySelectorAll('td, th');
            const cellTexts = Array.from(cells).map(cell => cell.textContent.trim());
            result += '| ' + cellTexts.join(' | ') + ' |\n';
            if (rowIndex === 0) {
                result += '| ' + cellTexts.map(() => '---').join(' | ') + ' |\n';
            }
        });

        return result;
    }

    function elementToMarkdown(el) {
        if (!el) return '';

        const tag = el.tagName ? el.tagName.toLowerCase() : '';

        if (/^h[1-6]$/.test(tag)) {
            const level = '#'.repeat(parseInt(tag[1]));
            return level + ' ' + el.textContent.trim() + '\n\n';
        }

        if (tag === 'p') return paragraphToMarkdown(el) + '\n\n';
        if (tag === 'ul') return listToMarkdown(el, false) + '\n';
        if (tag === 'ol') return listToMarkdown(el, true) + '\n';
        if (tag === 'blockquote') return '> ' + el.textContent.trim() + '\n\n';
        if (tag === 'hr') return '---\n\n';
        if (tag === 'table') return tableToMarkdown(el) + '\n';

        if (tag === 'div') {
            if (isLeafCodeBlock(el)) {
                const { lang, code } = extractCodeBlock(el);
                return '```' + lang + '\n' + code + '\n```\n\n';
            }

            let md = '';
            for (const child of el.children) {
                md += elementToMarkdown(child);
            }
            return md;
        }

        return '';
    }

    // ==================== 答案提取与编辑器定位 ====================

    function extractAnswer() {
        try {
            const result = document.evaluate(ANSWER_EDITOR_XPATH, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
            if (result.singleNodeValue) {
                const el = result.singleNodeValue;
                const lines = el.querySelectorAll('.cm-line');
                if (lines.length > 0) {
                    return Array.from(lines).map(line => line.textContent).join('\n');
                }
                return el.textContent.trim();
            }
        } catch (e) {}

        for (const selector of ANSWER_EDITOR_SELECTORS) {
            const el = document.querySelector(selector);
            if (el) {
                const lines = el.querySelectorAll('.cm-line');
                if (lines.length > 0) {
                    return Array.from(lines).map(line => line.textContent).join('\n');
                }
                return el.textContent.trim();
            }
        }

        return '';
    }

    function getAnswerEditor() {
        try {
            const result = document.evaluate(ANSWER_EDITOR_XPATH, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
            if (result.singleNodeValue) return result.singleNodeValue;
        } catch (e) {}

        for (const selector of ANSWER_EDITOR_SELECTORS) {
            const el = document.querySelector(selector);
            if (el) return el;
        }
        return null;
    }

    function extractAnswerLanguage() {
        for (const xpath of LANG_XPATHS) {
            try {
                const result = document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
                if (result.singleNodeValue) {
                    const text = result.singleNodeValue.textContent.trim();
                    if (text) return text;
                }
            } catch (e) {}
        }

        for (const selector of LANG_SELECTORS) {
            const el = document.querySelector(selector);
            if (el) {
                const text = el.textContent.trim();
                if (text) return text;
            }
        }

        return '';
    }

    // ==================== 模拟打字核心（来自 pta_paste）====================

    function insertCharAndTriggerEvents(targetElement, char) {
        targetElement.focus();

        const sel = window.getSelection();
        if (sel.rangeCount === 0 || !targetElement.contains(sel.anchorNode)) {
            const range = document.createRange();
            range.selectNodeContents(targetElement);
            range.collapse(false);
            sel.removeAllRanges();
            sel.addRange(range);
        }

        let success = document.execCommand('insertText', false, char);
        if (!success) {
            const dataTransfer = new DataTransfer();
            dataTransfer.setData('text/plain', char);
            const pasteEvent = new ClipboardEvent('paste', {
                clipboardData: dataTransfer,
                bubbles: true,
                cancelable: true
            });
            targetElement.dispatchEvent(pasteEvent);
        }
    }

    async function simulateHumanTyping(text, targetElement) {
        if (isTyping) return;

        isTyping = true;
        cancelTyping = false;

        const totalChars = text.length;

        for (let i = 0; i < totalChars; i += TYPING_CONFIG.CHUNK_SIZE) {
            if (cancelTyping) {
                showToast('⛔ 已紧急停止输入');
                break;
            }

            const chunk = text.substring(i, Math.min(i + TYPING_CONFIG.CHUNK_SIZE, totalChars));
            insertCharAndTriggerEvents(targetElement, chunk);

            await new Promise(resolve => setTimeout(resolve, TYPING_CONFIG.DELAY_MS));
        }

        isTyping = false;
        cancelTyping = false;
    }

    // 清空答题区并用模拟打字方式写入代码
    async function typeCodeToEditor(code) {
        const editorEl = getAnswerEditor();

        if (!editorEl) {
            alert('未找到答题区编辑器');
            return false;
        }

        // 聚焦并全选
        editorEl.focus();
        document.execCommand('selectAll', false, null);

        // 用模拟打字方式输入代码
        await simulateHumanTyping(code, editorEl);

        return true;
    }

    // Toast 提示
    function showToast(msg) {
        const toast = document.createElement('div');
        toast.textContent = msg;
        toast.style.cssText = `
            position: fixed;
            top: 30px;
            left: 50%;
            transform: translateX(-50%);
            background-color: #ff4757;
            color: white;
            padding: 10px 24px;
            border-radius: 8px;
            font-family: sans-serif;
            font-size: 14px;
            font-weight: bold;
            z-index: 10000;
            box-shadow: 0 4px 12px rgba(0,0,0,0.2);
            transition: opacity 0.3s ease;
            pointer-events: none;
        `;
        document.body.appendChild(toast);

        setTimeout(() => {
            toast.style.opacity = '0';
            setTimeout(() => toast.remove(), 300);
        }, 2000);
    }

    // ==================== AI API ====================

    function loadApiConfig() {
        const saved = GM_getValue(API_CONFIG_KEY, null);
        if (saved) {
            try { return Object.assign({}, DEFAULT_API_CONFIG, JSON.parse(saved)); }
            catch (e) {}
        }
        return Object.assign({}, DEFAULT_API_CONFIG);
    }

    function saveApiConfig(config) {
        GM_setValue(API_CONFIG_KEY, JSON.stringify(config));
    }

    // 清理 AI 输出：去掉代码围栏 + 去重（只保留第一个完整程序）
    function stripCodeFence(text) {
        let code = text.replace(/^```(?:\w+)?\n/, '').replace(/\n```$/, '').trim();

        // 检测 AI 是否输出了多个程序（重复的 #include / struct / main 等）
        // 策略：找到第二个 "int main" 或 "#include" 出现的位置，截断只保留第一个完整程序
        const mainPattern = /\n\s*int\s+main\s*\s*\(/g;
        const includePattern = /\n\s*#include/g;

        let firstMain = mainPattern.exec(code);
        if (firstMain) {
            let secondMain = mainPattern.exec(code);
            if (secondMain) {
                // 找到第二个 main，截取到它之前
                code = code.substring(0, secondMain.index).trim();
                console.log('[PTA] 检测到重复代码，已截取第一个程序');
            }
        }

        // 备用检测：如果还有多个 #include 块（非连续），也截断
        let includes = [];
        let match;
        const includeRegex = /\n\s*#include/g;
        while ((match = includeRegex.exec(code)) !== null) {
            includes.push(match.index);
        }
        // 如果 #include 出现位置间隔很大（>500字符），说明是两个独立程序
        if (includes.length >= 4) {
            for (let i = 2; i < includes.length; i++) {
                if (includes[i] - includes[i - 1] > 500) {
                    code = code.substring(0, includes[i]).trim();
                    console.log('[PTA] 检测到多程序拼接，已截取');
                    break;
                }
            }
        }

        return code;
    }

    // 自动修复常见兼容性问题
    function fixCompatibilityIssues(code) {
        let fixed = code;
        let hasFixes = false;

        // 1. 微软专属 _s 函数 → 标准函数
        const msFuncMap = {
            'scanf_s': 'scanf',
            'printf_s': 'printf',
            'fprintf_s': 'fprintf',
            'sprintf_s': 'sprintf',
            'strcpy_s': 'strcpy',
            'strcat_s': 'strcat',
            'strncpy_s': 'strncpy',
            'strncat_s': 'strncat',
            'memcpy_s': 'memcpy',
            'memmove_s': 'memmove',
            'localtime_s': 'localtime',
            'ctime_s': 'ctime',
            'gmtime_s': 'gmtime'
        };
        for (const [msFunc, stdFunc] of Object.entries(msFuncMap)) {
            const regex = new RegExp('\\b' + msFunc + '\\b', 'g');
            if (regex.test(fixed)) {
                fixed = fixed.replace(regex, stdFunc);
                console.log(`[PTA] 已自动替换: ${msFunc} → ${stdFunc}`);
                hasFixes = true;
            }
        }

        // 2. 检测硬编码数组（如 int arr[] = {1,2,3} 或 int arr[3] = {1,3,5}）
        const hardcodedPattern = /\b(int|float|double|char)\s+\w+\s*\[\s*\d*\s*\]\s*=\s*\{[^}]+\}/g;
        const hardcodedMatches = fixed.match(hardcodedPattern);
        if (hardcodedMatches && hardcodedMatches.length > 0) {
            console.warn('[PTA] ⚠️ 检测到可能的硬编码数据:', hardcodedMatches.join(', '));
            console.warn('[PTA] 提示：这可能导致 PTA 判题 WA，请检查是否应改为 scanf 读取');
            hasFixes = true;
        }

        return fixed;
    }

    // 调用 AI API 生成答案，然后用模拟打字方式输入
    function generateAnswer(problemText, onDone) {
        const config = loadApiConfig();

        if (!config.apiKey) {
            alert('请先配置 API Key（点击齿轮按钮）');
            if (onDone) onDone(false);
            return;
        }

        const lang = extractAnswerLanguage() || '未知';
        const currentAnswer = extractAnswer() || '';

        // 压缩题目文本，减少 token 消耗，加快响应
        const compressedProblem = problemText
            .replace(/\s+/g, ' ')
            .replace(/>\s+</g, '><')
            .trim();

        const userContent = config.userPrompt
            .replace(/\{question\}/g, compressedProblem)
            .replace(/\{target_language\}/g, lang)
            .replace(/\{current_answer\}/g, currentAnswer);

        const payload = {
            model: config.model,
            messages: [
                { role: 'system', content: config.systemPrompt },
                { role: 'user', content: userContent }
            ],
            stream: true,
            max_tokens: 4096
        };

        let fullResponse = '';
        let parsedLength = 0;  // 已解析的字符位置，避免重复解析
        const startTime = Date.now();

        // 从 SSE 文本中提取完整内容
        function parseSSE(sseText) {
            let result = '';
            const lines = sseText.split('\n');
            for (const line of lines) {
                if (line.startsWith('data: ') && line !== 'data: [DONE]') {
                    try {
                        const chunk = JSON.parse(line.slice(6));
                        const delta = chunk.choices?.[0]?.delta?.content;
                        if (delta) result += delta;
                    } catch (e) { /* ignore */ }
                    // 兼容非流式格式（choices[0].message.content）
                    try {
                        const msgContent = chunk.choices?.[0]?.message?.content;
                        if (msgContent && !result) result = msgContent;
                    } catch (e) { /* ignore */ }
                }
            }
            return result;
        }

        GM_xmlhttpRequest({
            method: 'POST',
            url: config.endpoint,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + config.apiKey
            },
            data: JSON.stringify(payload),
            onprogress: function(res) {
                // 只解析新增部分，避免重复
                if (!res.response || res.response.length <= parsedLength) return;
                const newText = res.response.substring(parsedLength);
                parsedLength = res.response.length;

                const newContent = parseSSE(newText);
                if (newContent) fullResponse += newContent;
            },
            onload: function(res) {
                console.log('[PTA] AI 响应耗时:', Date.now() - startTime, 'ms');

                if (res.status !== 200) {
                    alert('API 请求失败 (' + res.status + '): ' + res.responseText.slice(0, 200));
                    if (onDone) onDone(false);
                    return;
                }

                try {
                    let code = fullResponse;
                    // 如果流式没收到内容，尝试从完整响应中解析（兼容非流式/SSE）
                    if (!code || !code.trim()) {
                        code = parseSSE(res.responseText);
                    }
                    // 再试一次：如果还是空的，可能是纯JSON（非流式）
                    if (!code || !code.trim()) {
                        try {
                            const data = JSON.parse(res.responseText);
                            code = data.choices?.[0]?.message?.content || '';
                        } catch (e2) { /* not JSON either */ }
                    }

                    code = stripCodeFence(code);
                    code = fixCompatibilityIssues(code);

                    typeCodeToEditor(code).then(success => {
                        if (onDone) onDone(success);
                    });
                } catch (e) {
                    alert('解析 API 响应失败: ' + e.message);
                    if (onDone) onDone(false);
                }
            },
            onerror: function(err) {
                alert('API 网络错误: ' + (err.statusText || '请检查网络连接'));
                if (onDone) onDone(false);
            }
        });
    }

    // ==================== 题目提取 ====================

    function findProblemContainer() {
        for (const selector of CONTAINER_SELECTORS) {
            const el = document.querySelector(selector);
            if (el) return el;
        }

        const allDivs = document.querySelectorAll('div');
        for (const div of allDivs) {
            if (div.querySelector(FALLBACK_CRITERIA.heading) && div.querySelector(FALLBACK_CRITERIA.codeBlock)) {
                return div;
            }
        }

        return null;
    }

    function extractProblem() {
        const container = findProblemContainer();

        if (!container) {
            alert('未找到题目内容，请确保在题目页面使用此脚本。');
            return null;
        }

        const answerLang = extractAnswerLanguage();

        let markdown = '';
        const titleEl = document.querySelector(TITLE_SELECTOR);

        if (titleEl) {
            markdown = '# ' + titleEl.textContent.trim() + '\n\n';
        }

        if (answerLang) {
            markdown += '> 答题语言: **' + answerLang + '**\n\n';
        }

        for (const child of container.children) {
            markdown += elementToMarkdown(child);
        }

        if (!markdown.trim()) {
            markdown = container.innerText + '\n';
        }

        return markdown;
    }

    // ==================== UI 构建 ====================

    function createUI() {
        // 主按钮（白色圆形 + 电源图标）
        const mainBtn = document.createElement('button');
        mainBtn.id = 'pta-main-btn';
        mainBtn.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#222" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"></path><line x1="12" y1="2" x2="12" y2="12"></line></svg>`;
        mainBtn.title = 'PTA 助手';
        document.body.appendChild(mainBtn);

        // 弹出菜单（先于拖拽逻辑创建，因为拖拽需要引用它）
        const menu = document.createElement('div');
        menu.id = 'pta-menu';
        menu.innerHTML = `
            <button class="pta-menu-item" id="pta-menu-reader">
                <span class="menu-icon">📋</span>提取题目
            </button>
            <button class="pta-menu-item" id="pta-menu-ai">
                <span class="menu-icon">🤖</span>AI 生成代码
            </button>
            <div class="pta-menu-divider"></div>
            <button class="pta-menu-item" id="pta-menu-settings">
                <span class="menu-icon">⚙️</span>API 设置
            </button>
        `;
        document.body.appendChild(menu);

        // ===== 拖拽逻辑 =====
        (function initDrag() {
            const btn = mainBtn;
            const menuEl = menu;
            let isDragging = false;
            let hasMoved = false;
            let startX, startY, initialX, initialY;

            // 读取保存的位置，或使用默认值
            // 统一使用 left/top 定位，避免 right/bottom 转换问题
            const savedX = GM_getValue('pta_btn_x', null);
            const savedY = GM_getValue('pta_btn_y', null);
            if (savedX !== null && savedY !== null) {
                btn.style.left = savedX + 'px';
                btn.style.top = savedY + 'px';
            } else {
                // 默认位置：右下角（用 left/top 等价表示）
                btn.style.left = (window.innerWidth - 72) + 'px';
                btn.style.top = (window.innerHeight - 72) + 'px';
            }
            updateMenuPosition();

            function getEventPos(e) {
                if (e.touches && e.touches.length) return { x: e.touches[0].clientX, y: e.touches[0].clientY };
                return { x: e.clientX, y: e.clientY };
            }

            function startDrag(e) {
                if (e.target.closest('.pta-menu-item')) return;  // 菜单内不触发拖拽
                isDragging = true;
                hasMoved = false;
                btn.classList.add('dragging');
                const pos = getEventPos(e);
                startX = pos.x;
                startY = pos.y;

                const rect = btn.getBoundingClientRect();
                // 直接用 getBoundingClientRect 获取实际位置，不再做 right/bottom 转换
                initialX = rect.left;
                initialY = rect.top;
                // 确保使用 left/top 定位（兼容旧版本遗留的 right/bottom）
                if (btn.style.right !== '') {
                    btn.style.left = rect.left + 'px';
                    btn.style.top = rect.top + 'px';
                    btn.style.right = '';
                    btn.style.bottom = '';
                }

                e.preventDefault();
            }

            function onDrag(e) {
                if (!isDragging) return;
                const pos = getEventPos(e);
                const dx = pos.x - startX;
                const dy = pos.y - startY;

                // 移动超过 5px 才算真正拖拽
                if (!hasMoved && Math.abs(dx) + Math.abs(dy) > 5) {
                    hasMoved = true;
                }
                if (!hasMoved) return;

                let newX = initialX + dx;
                let newY = initialY + dy;

                // 边界限制：不超出屏幕
                const btnSize = 52;
                newX = Math.max(0, Math.min(newX, window.innerWidth - btnSize));
                newY = Math.max(0, Math.min(newY, window.innerHeight - btnSize));

                btn.style.left = newX + 'px';
                btn.style.top = newY + 'px';

                updateMenuPosition();
            }

            function endDrag() {
                if (!isDragging) return;
                isDragging = false;
                btn.classList.remove('dragging');

                // 无论是否拖动，都保存当前位置（首次点击也会把 right/bottom 转换后的 left/top 保存下来）
                GM_setValue('pta_btn_x', parseInt(btn.style.left));
                GM_setValue('pta_btn_y', parseInt(btn.style.top));
            }

            function updateMenuPosition() {
                if (btn.style.left === '' && btn.style.top === '') return;
                const rect = btn.getBoundingClientRect();
                menuEl.style.left = rect.left + 'px';
                menuEl.style.bottom = (window.innerHeight - rect.top + 8) + 'px';
                menuEl.style.right = 'auto';
            }

            // 窗口大小变化时，确保按钮不超出屏幕
            function clampButtonPosition() {
                const btnSize = 52;
                let x = parseInt(btn.style.left) || 0;
                let y = parseInt(btn.style.top) || 0;
                x = Math.max(0, Math.min(x, window.innerWidth - btnSize));
                y = Math.max(0, Math.min(y, window.innerHeight - btnSize));
                btn.style.left = x + 'px';
                btn.style.top = y + 'px';
                updateMenuPosition();
            }
            window.addEventListener('resize', clampButtonPosition);

            // 鼠标事件
            btn.addEventListener('mousedown', startDrag);
            document.addEventListener('mousemove', onDrag);
            document.addEventListener('mouseup', endDrag);

            // 触摸事件（移动端）
            btn.addEventListener('touchstart', startDrag, { passive: false });
            document.addEventListener('touchmove', onDrag, { passive: false });
            document.addEventListener('touchend', endDrag);

            // 暴露给外部：查询是否刚完成拖拽（用于阻止点击冒泡）
            btn._wasDragged = () => { return hasMoved; };

            // 暴露给外部：更新菜单位置
            btn._updateMenuPos = updateMenuPosition;
        })();

        // 菜单开关逻辑
        let menuOpen = false;
        function toggleMenu(show) {
            if (show === undefined) show = !menuOpen;
            menuOpen = show;
            if (show) {
                mainBtn._updateMenuPos && mainBtn._updateMenuPos();
                menu.style.display = 'block';
            } else {
                menu.style.display = 'none';
            }
        }
        mainBtn.addEventListener('click', (e) => {
            if (mainBtn._wasDragged && mainBtn._wasDragged()) return;  // 拖拽后忽略点击
            e.stopPropagation();
            toggleMenu();
        });
        document.addEventListener('click', (e) => {
            if (!menu.contains(e.target) && !mainBtn.contains(e.target)) {
                toggleMenu(false);
            }
        });

        // 遮罩层
        const overlay = document.createElement('div');
        overlay.id = UI_IDS.overlay;
        document.body.appendChild(overlay);

        // 主模态框（显示 Markdown）
        const modal = document.createElement('div');
        modal.id = UI_IDS.modal;
        modal.innerHTML = `
            <div class="modal-header">
                <h3>PTA 题目读取器</h3>
                <button class="btn btn-secondary" id="${UI_IDS.closeBtn}">✕</button>
            </div>
            <div class="modal-body">
                <pre id="${UI_IDS.content}"></pre>
            </div>
            <div class="modal-footer">
                <button class="btn btn-secondary" id="${UI_IDS.cancelBtn}">取消</button>
                <button class="btn btn-primary" id="${UI_IDS.copyBtn}">复制 Markdown</button>
            </div>
        `;
        document.body.appendChild(modal);

        // 设置模态框
        const settingsModal = document.createElement('div');
        settingsModal.id = SETTINGS_IDS.modal;
        const cfg = loadApiConfig();
        settingsModal.innerHTML = `
            <h3>AI API 设置</h3>
            <label><span>API Endpoint</span>
                <input type="text" id="${SETTINGS_IDS.endpoint}" value="${cfg.endpoint}" />
            </label>
            <label><span>API Key</span>
                <input type="password" id="${SETTINGS_IDS.apiKey}" value="${cfg.apiKey}" placeholder="sk-..." />
            </label>
            <label><span>Model</span>
                <input type="text" id="${SETTINGS_IDS.model}" value="${cfg.model}" />
            </label>
            <label><span>System Prompt</span>
                <textarea id="${SETTINGS_IDS.systemPrompt}">${cfg.systemPrompt}</textarea></label>
            <label><span>User Prompt 模板 <span style="color:#666;font-size:11px;">${TEMPLATE_VARS}</span></span>
                <textarea id="${SETTINGS_IDS.userPrompt}" style="height:120px;">${cfg.userPrompt}</textarea>
            </label>
            <div class="settings-actions">
                <button class="btn btn-secondary" id="${SETTINGS_IDS.closeBtn}">取消</button>
                <button class="btn btn-primary" id="${SETTINGS_IDS.saveBtn}">保存</button>
            </div>
        `;
        document.body.appendChild(settingsModal);

        // === 事件绑定 ===

        // 提取题目按钮（菜单项）
        document.getElementById('pta-menu-reader').addEventListener('click', () => {
            toggleMenu(false);
            const markdown = extractProblem();

            if (markdown) {
                const answer = extractAnswer();
                const lang = extractAnswerLanguage().toLowerCase() || '';
                let output = markdown;

                if (answer) {
                    output += '\n---\n\n## 已有答案\n\n```' + lang + '\n' + answer + '\n```\n';
                } else {
                    output += '\n---\n\n> 未检测到已有答案\n';
                }

                document.getElementById(UI_IDS.content).textContent = output;
                modal.style.display = 'block';
                overlay.style.display = 'block';
            }
        });

        // 关闭模态框
        const closeModal = () => {
            modal.style.display = 'none';
            overlay.style.display = 'none';
        };

        const closeSettings = () => {
            settingsModal.style.display = 'none';
            overlay.style.display = 'none';
        };

        document.getElementById(UI_IDS.closeBtn).addEventListener('click', closeModal);
        document.getElementById(UI_IDS.cancelBtn).addEventListener('click', closeModal);
        overlay.addEventListener('click', () => {
            closeModal();
            closeSettings();
        });

        // 复制按钮
        document.getElementById(UI_IDS.copyBtn).addEventListener('click', () => {
            const content = document.getElementById(UI_IDS.content).textContent;
            GM_setClipboard(content, 'text');

            const copyBtn = document.getElementById(UI_IDS.copyBtn);
            copyBtn.textContent = COPY_FEEDBACK.text;

            setTimeout(() => {
                copyBtn.textContent = '复制 Markdown';
            }, COPY_FEEDBACK.duration);
        });

        // AI 生成逻辑
        function doAiGenerate() {
            const problemText = extractProblem();

            if (!problemText || !problemText.trim()) {
                alert('未找到题目内容');
                return;
            }

            mainBtn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#4A90D9" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>`;
            mainBtn.disabled = true;

            generateAnswer(problemText, (success) => {
                mainBtn.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#222" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"></path><line x1="12" y1="2" x2="12" y2="12"></line></svg>`;
                mainBtn.disabled = false;
            });
        }

        // AI 按钮（菜单项）— 直接生成，无前置弹窗
        document.getElementById('pta-menu-ai').addEventListener('click', () => {
            toggleMenu(false);
            doAiGenerate();
        });

        // 设置面板
        const openSettings = () => {
            const config = loadApiConfig();
            document.getElementById(SETTINGS_IDS.endpoint).value = config.endpoint;
            document.getElementById(SETTINGS_IDS.apiKey).value = config.apiKey;
            document.getElementById(SETTINGS_IDS.model).value = config.model;
            document.getElementById(SETTINGS_IDS.systemPrompt).value = config.systemPrompt;
            document.getElementById(SETTINGS_IDS.userPrompt).value = config.userPrompt;
            settingsModal.style.display = 'block';
            overlay.style.display = 'block';
        };

        // 设置面板（菜单项）
        document.getElementById('pta-menu-settings').addEventListener('click', () => {
            toggleMenu(false);
            openSettings();
        });
        document.getElementById(SETTINGS_IDS.closeBtn).addEventListener('click', closeSettings);

        document.getElementById(SETTINGS_IDS.saveBtn).addEventListener('click', () => {
            saveApiConfig({
                endpoint: document.getElementById(SETTINGS_IDS.endpoint).value.trim(),
                apiKey: document.getElementById(SETTINGS_IDS.apiKey).value.trim(),
                model: document.getElementById(SETTINGS_IDS.model).value.trim(),
                systemPrompt: document.getElementById(SETTINGS_IDS.systemPrompt).value.trim(),
                userPrompt: document.getElementById(SETTINGS_IDS.userPrompt).value.trim()
            });
            closeSettings();
        });
    }

    // ==================== Ctrl+V 模拟打字粘贴（原 pta_paste 功能）====================

    function setupCtrlVPaste() {
        document.addEventListener('paste', function(e) {
            const contentDiv = document.querySelector('div.cm-content[contenteditable="true"]')
                || document.querySelector('div[contenteditable="true"]');

            if (!contentDiv || (!contentDiv.contains(document.activeElement) && contentDiv !== document.activeElement)) {
                return;
            }

            let pastedText = e.clipboardData.getData('text/plain');

            if (!pastedText) return;

            e.preventDefault();
            pastedText = pastedText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
            simulateHumanTyping(pastedText, contentDiv);
        }, true);
    }

    // ESC 紧急停止
    function setupEscCancel() {
        document.addEventListener('keydown', function(e) {
            if (e.key === 'Escape' && isTyping) {
                cancelTyping = true;
                e.preventDefault();
            }
        }, true);
    }

    // ==================== 初始化 ====================

    function init() {
        createUI();
        setupCtrlVPaste();
        setupEscCancel();
        console.log('[PTA] 融合脚本已加载 v2.0.0 - 题目读取 + AI生成 + 智能打字');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
