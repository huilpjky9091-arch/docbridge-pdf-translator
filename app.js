(() => {
  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }

  const dropZone = document.getElementById('drop-zone');
  const fileInput = document.getElementById('file-input');
  const filePreview = document.getElementById('file-preview');
  const fileNameEl = document.getElementById('file-name');
  const fileSizeEl = document.getElementById('file-size');
  const clearFileBtn = document.getElementById('clear-file-btn');
  const pageRangeInput = document.getElementById('page-range');
  const translateBtn = document.getElementById('translate-btn');

  const progressBox = document.getElementById('progress-box');
  const progressLabel = document.getElementById('progress-label');
  const progressPercent = document.getElementById('progress-percent');
  const progressBar = document.getElementById('progress-bar');
  const errorBox = document.getElementById('error-box');
  const errorMessage = document.getElementById('error-message');

  const uploadSection = document.getElementById('upload-section');
  const readerSection = document.getElementById('reader-section');
  const newFileBtn = document.getElementById('new-file-btn');
  const readerFilename = document.getElementById('reader-filename');
  const readerStats = document.getElementById('reader-stats');
  const pagesContainer = document.getElementById('pages-container');

  const viewSplitBtn = document.getElementById('view-split-btn');
  const viewThaiBtn = document.getElementById('view-thai-btn');
  const copyAllBtn = document.getElementById('copy-all-btn');
  const downloadTxtBtn = document.getElementById('download-txt-btn');
  const printPdfBtn = document.getElementById('print-pdf-btn');
  const toast = document.getElementById('toast');

  let selectedFile = null;
  let lastResult = null;
  let toastTimer = null;

  const CACHE_PREFIX = 'docbridge_en_th_';

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('hidden'), 2400);
  }

  function showError(msg) {
    errorMessage.textContent = msg;
    errorBox.classList.remove('hidden');
  }

  function hideError() {
    errorBox.classList.add('hidden');
  }

  function setProgress(percent, label) {
    progressBar.style.width = `${Math.max(4, Math.min(100, percent))}%`;
    progressPercent.textContent = `${Math.round(percent)}%`;
    if (label) progressLabel.textContent = label;
  }

  function simpleHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function getCached(text) {
    try {
      return localStorage.getItem(CACHE_PREFIX + simpleHash(text));
    } catch {
      return null;
    }
  }

  function setCached(text, translated) {
    try {
      if (localStorage.length > 400) {
        Object.keys(localStorage)
          .filter((k) => k.startsWith(CACHE_PREFIX))
          .slice(0, 100)
          .forEach((k) => localStorage.removeItem(k));
      }
      localStorage.setItem(CACHE_PREFIX + simpleHash(text), translated);
    } catch {
      // Ignore storage quota errors
    }
  }

  function parsePageRange(rangeStr, totalPages) {
    if (!rangeStr || !rangeStr.trim()) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }

    const selected = new Set();
    const parts = rangeStr.split(',').map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      if (part.includes('-')) {
        const [startStr, endStr] = part.split('-', 2);
        if (!/^\d+$/.test(startStr) || !/^\d+$/.test(endStr)) {
          throw new Error(`รูปแบบช่วงหน้าไม่ถูกต้อง: "${part}" (ตัวอย่าง: 1-5 หรือ 1,3,5)`);
        }
        const start = parseInt(startStr, 10);
        const end = parseInt(endStr, 10);
        if (start < 1 || end > totalPages || start > end) {
          throw new Error(`ช่วงหน้า "${part}" อยู่นอกขอบเขตของเอกสาร (มีทั้งหมด ${totalPages} หน้า)`);
        }
        for (let p = start; p <= end; p++) selected.add(p);
      } else {
        if (!/^\d+$/.test(part)) {
          throw new Error(`หมายเลขหน้าไม่ถูกต้อง: "${part}"`);
        }
        const p = parseInt(part, 10);
        if (p < 1 || p > totalPages) {
          throw new Error(`หน้า ${p} อยู่นอกขอบเขตของเอกสาร (มีทั้งหมด ${totalPages} หน้า)`);
        }
        selected.add(p);
      }
    }
    return Array.from(selected).sort((a, b) => a - b);
  }

  function splitIntoChunks(text, maxChars = 1500) {
    if (text.length <= maxChars) return [text];
    const chunks = [];
    const sentences = text.split(/(?<=[.!?])\s+/);
    let current = '';

    for (const sentence of sentences) {
      if (sentence.length > maxChars) {
        if (current) {
          chunks.push(current.trim());
          current = '';
        }
        for (let i = 0; i < sentence.length; i += maxChars) {
          chunks.push(sentence.slice(i, i + maxChars));
        }
      } else if ((current + ' ' + sentence).trim().length <= maxChars) {
        current = (current + ' ' + sentence).trim();
      } else {
        if (current) chunks.push(current.trim());
        current = sentence;
      }
    }
    if (current) chunks.push(current.trim());
    return chunks;
  }

  async function translateChunkGoogle(chunk) {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=th&dt=t&q=${encodeURIComponent(chunk)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      throw new Error('Unexpected response format');
    }
    return data[0].map((seg) => seg[0] || '').join('');
  }

  async function translateChunkMyMemory(chunk) {
    // MyMemory has a 500-char soft limit per query
    const subChunks = splitIntoChunks(chunk, 450);
    const results = [];
    for (const sub of subChunks) {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(sub)}&langpair=en|th`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data && data.responseData && data.responseData.translatedText) {
        results.push(data.responseData.translatedText);
      } else {
        throw new Error('MyMemory empty response');
      }
    }
    return results.join(' ');
  }

  async function translateParagraph(text) {
    const cleaned = text.trim();
    if (!cleaned) return '';

    const cached = getCached(cleaned);
    if (cached) return cached;

    const chunks = splitIntoChunks(cleaned, 1500);
    const translatedParts = [];

    for (const chunk of chunks) {
      let translated = '';
      try {
        translated = await translateChunkGoogle(chunk);
      } catch {
        // Fallback to MyMemory free endpoint
        translated = await translateChunkMyMemory(chunk);
      }
      translatedParts.push(translated || chunk);
    }

    const result = translatedParts.join(' ').trim();
    setCached(cleaned, result);
    return result;
  }

  async function extractParagraphsFromPage(page) {
    const textContent = await page.getTextContent();
    const items = textContent.items.filter((item) => item.str && item.str.trim() !== '');
    if (items.length === 0) return [];

    // Group items into lines by Y position
    const lines = [];
    let currentLine = [];
    let lastY = null;

    for (const item of items) {
      const y = item.transform[5];
      const height = item.height || 10;
      if (lastY === null || Math.abs(y - lastY) <= height * 0.6) {
        currentLine.push(item);
      } else {
        lines.push({ y: lastY, items: currentLine });
        currentLine = [item];
      }
      if (lastY === null) lastY = y;
      else if (Math.abs(y - lastY) > height * 0.6) lastY = y;
    }
    if (currentLine.length > 0) {
      lines.push({ y: lastY, items: currentLine });
    }

    // Merge lines into paragraphs based on vertical gap
    const paragraphs = [];
    let currentPara = [];
    let prevLineY = null;

    for (const line of lines) {
      line.items.sort((a, b) => a.transform[4] - b.transform[4]);
      const lineText = line.items.map((it) => it.str).join(' ').replace(/\s+/g, ' ').trim();
      if (!lineText) continue;

      const avgHeight =
        line.items.reduce((acc, it) => acc + (it.height || 10), 0) / line.items.length;

      if (prevLineY !== null && Math.abs(prevLineY - line.y) > avgHeight * 1.85) {
        if (currentPara.length > 0) {
          paragraphs.push(currentPara.join(' ').replace(/-\s+/g, ''));
          currentPara = [];
        }
      }
      currentPara.push(lineText);
      prevLineY = line.y;
    }

    if (currentPara.length > 0) {
      paragraphs.push(currentPara.join(' ').replace(/-\s+/g, ''));
    }

    return paragraphs.filter((p) => p.trim().length > 0);
  }

  function handleFileSelection(file) {
    hideError();
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.pdf')) {
      showError('กรุณาเลือกไฟล์นามสกุล .pdf เท่านั้น');
      return;
    }

    if (file.size > 30 * 1024 * 1024) {
      showError('ไฟล์มีขนาดใหญ่เกิน 30 MB กรุณาเลือกไฟล์ที่เล็กลง');
      return;
    }

    selectedFile = file;
    fileNameEl.textContent = file.name;
    fileSizeEl.textContent = formatBytes(file.size);
    filePreview.classList.remove('hidden');
  }

  // Drop zone interactions
  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });

  dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('drag-over');
  });

  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileSelection(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFileSelection(e.target.files[0]);
    }
  });

  clearFileBtn.addEventListener('click', () => {
    selectedFile = null;
    fileInput.value = '';
    filePreview.classList.add('hidden');
    hideError();
  });

  // Translate action
  translateBtn.addEventListener('click', async () => {
    if (!selectedFile) return;
    if (!window.pdfjsLib) {
      showError('ไม่สามารถโหลด PDF.js ได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต');
      return;
    }

    hideError();
    translateBtn.disabled = true;
    progressBox.classList.remove('hidden');
    setProgress(5, 'กำลังอ่านไฟล์ PDF...');

    try {
      const arrayBuffer = await selectedFile.arrayBuffer();
      const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      const totalPages = pdf.numPages;

      if (totalPages === 0) {
        throw new Error('ไม่พบหน้าในไฟล์ PDF');
      }

      const targetPages = parsePageRange(pageRangeInput.value, totalPages);
      const translatedPages = [];

      for (let idx = 0; idx < targetPages.length; idx++) {
        const pageNum = targetPages[idx];
        const pct = 10 + (idx / targetPages.length) * 85;
        setProgress(pct, `กำลังแปลหน้า ${pageNum} (ลำดับที่ ${idx + 1}/${targetPages.length})...`);

        const page = await pdf.getPage(pageNum);
        const paragraphs = await extractParagraphsFromPage(page);
        const blocks = [];

        for (const para of paragraphs) {
          const thText = await translateParagraph(para);
          blocks.push({ original: para, translated: thText });
        }

        translatedPages.push({
          page_number: pageNum,
          blocks,
        });
      }

      setProgress(100, 'แปลเสร็จสมบูรณ์!');
      lastResult = {
        filename: selectedFile.name,
        total_pages: totalPages,
        translated_pages_count: translatedPages.length,
        pages: translatedPages,
      };
      renderReader(lastResult);
    } catch (err) {
      showError(err.message || 'เกิดข้อผิดพลาดระหว่างการอ่านหรือแปลไฟล์ PDF');
    } finally {
      translateBtn.disabled = false;
      progressBox.classList.add('hidden');
    }
  });

  function renderReader(data) {
    uploadSection.classList.add('hidden');
    readerSection.classList.remove('hidden');

    readerFilename.textContent = data.filename;
    readerStats.textContent = `แปลแล้ว ${data.translated_pages_count} / ${data.total_pages} หน้า`;

    pagesContainer.innerHTML = '';

    data.pages.forEach((page) => {
      const card = document.createElement('article');
      card.className = 'page-card';

      const header = document.createElement('div');
      header.className = 'page-card-header';

      const label = document.createElement('span');
      label.className = 'page-label';
      label.textContent = `หน้า ${page.page_number}`;

      const copyPageBtn = document.createElement('button');
      copyPageBtn.type = 'button';
      copyPageBtn.className = 'btn-ghost';
      copyPageBtn.textContent = 'คัดลอกหน้านี้';
      copyPageBtn.addEventListener('click', async () => {
        const text = page.blocks.map((b) => b.translated).join('\n\n');
        await navigator.clipboard.writeText(text);
        showToast(`คัดลอกคำแปลหน้า ${page.page_number} แล้ว`);
      });

      header.appendChild(label);
      header.appendChild(copyPageBtn);

      const grid = document.createElement('div');
      grid.className = 'page-grid';

      const colOrig = document.createElement('div');
      colOrig.className = 'page-col col-original';
      const headOrig = document.createElement('div');
      headOrig.className = 'col-heading';
      headOrig.textContent = 'English (Original)';
      colOrig.appendChild(headOrig);

      const colTrans = document.createElement('div');
      colTrans.className = 'page-col col-translated';
      const headTrans = document.createElement('div');
      headTrans.className = 'col-heading';
      headTrans.textContent = 'ภาษาไทย (คำแปล)';
      colTrans.appendChild(headTrans);

      if (page.blocks.length === 0) {
        const emptyOrig = document.createElement('p');
        emptyOrig.className = 'empty-page';
        emptyOrig.textContent = 'ไม่พบข้อความในหน้านี้ (อาจเป็นหน้าว่างหรือรูปภาพสแกน)';
        colOrig.appendChild(emptyOrig);

        const emptyTrans = document.createElement('p');
        emptyTrans.className = 'empty-page';
        emptyTrans.textContent = '—';
        colTrans.appendChild(emptyTrans);
      } else {
        page.blocks.forEach((block) => {
          const pOrig = document.createElement('p');
          pOrig.className = 'paragraph-item';
          pOrig.textContent = block.original;
          colOrig.appendChild(pOrig);

          const pTrans = document.createElement('p');
          pTrans.className = 'paragraph-item';
          pTrans.textContent = block.translated;
          colTrans.appendChild(pTrans);
        });
      }

      grid.appendChild(colOrig);
      grid.appendChild(colTrans);
      card.appendChild(header);
      card.appendChild(grid);
      pagesContainer.appendChild(card);
    });
  }

  // View mode toggle
  viewSplitBtn.addEventListener('click', () => {
    viewSplitBtn.classList.add('active');
    viewThaiBtn.classList.remove('active');
    pagesContainer.classList.remove('thai-only');
  });

  viewThaiBtn.addEventListener('click', () => {
    viewThaiBtn.classList.add('active');
    viewSplitBtn.classList.remove('active');
    pagesContainer.classList.add('thai-only');
  });

  // Back to upload
  newFileBtn.addEventListener('click', () => {
    readerSection.classList.add('hidden');
    uploadSection.classList.remove('hidden');
  });

  // Copy all translated text
  copyAllBtn.addEventListener('click', async () => {
    if (!lastResult) return;
    const allThai = lastResult.pages
      .map((p) => `--- หน้า ${p.page_number} ---\n` + p.blocks.map((b) => b.translated).join('\n\n'))
      .join('\n\n');
    await navigator.clipboard.writeText(allThai);
    showToast('คัดลอกคำแปลทั้งหมดแล้ว');
  });

  // Download .txt
  downloadTxtBtn.addEventListener('click', () => {
    if (!lastResult) return;
    const content = lastResult.pages
      .map((p) => `=== หน้า ${p.page_number} ===\n\n` + p.blocks.map((b) => b.translated).join('\n\n'))
      .join('\n\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const baseName = lastResult.filename.replace(/\.pdf$/i, '');
    a.href = url;
    a.download = `${baseName}_th.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  // Print / Save as PDF
  printPdfBtn.addEventListener('click', () => {
    window.print();
  });
})();
