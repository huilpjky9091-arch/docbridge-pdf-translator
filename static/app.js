(() => {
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

  function handleFileSelection(file) {
    hideError();
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.pdf')) {
      showError('กรุณาเลือกไฟล์นามสกุล .pdf เท่านั้น');
      return;
    }

    if (file.size > 25 * 1024 * 1024) {
      showError('ไฟล์มีขนาดใหญ่เกิน 25 MB กรุณาเลือกไฟล์ที่เล็กลงหรือแบ่งหน้า');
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
    hideError();

    const formData = new FormData();
    formData.append('file', selectedFile);
    const pageRange = pageRangeInput.value.trim();
    if (pageRange) {
      formData.append('page_range', pageRange);
    }

    translateBtn.disabled = true;
    progressLabel.textContent = 'กำลังดึงข้อความจาก PDF และแปลเป็นภาษาไทย...';
    progressBox.classList.remove('hidden');

    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || 'ไม่สามารถแปลไฟล์ได้');
      }

      lastResult = data;
      renderReader(data);
    } catch (err) {
      showError(err.message || 'เกิดข้อผิดพลาดระหว่างการแปล');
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
