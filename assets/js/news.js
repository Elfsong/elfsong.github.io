(() => {
  if (!window.ResizeObserver || !document.fonts) return;

  // Start at the end of the third-to-last word, in case it wraps at a hyphen.
  // The range can span links and emphasis without changing their markup.
  function tailRange(cell) {
    const range = document.createRange();
    range.selectNodeContents(cell);
    let offset = cell.textContent.search(/\S(?:\s+\S+){2}\s*$/u);
    if (offset <= 0) return range;

    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (offset < node.length) {
        range.setStart(node, offset);
        break;
      }
      offset -= node.length;
    }
    return range;
  }

  function fit(entries) {
    for (const { cell } of entries) {
      cell.classList.remove("news-fit");
      cell.style.removeProperty("--news-fit");
    }

    let pending = entries
      .filter(({ cell, tail }) => tail.getBoundingClientRect().height > parseFloat(getComputedStyle(cell).lineHeight))
      .map(({ cell }) => ({ cell, height: cell.offsetHeight }));
    for (const { cell } of pending) cell.classList.add("news-fit");

    // Batch writes and measurements so each step only needs one layout pass.
    for (const amount of [0.25, 0.5, 0.75, 1]) {
      for (const { cell } of pending) cell.style.setProperty("--news-fit", amount);
      pending = pending.filter(({ cell, height }) => cell.offsetHeight >= height);
    }

    // If no line was saved, leave just the balanced wrapping.
    for (const { cell } of pending) cell.style.removeProperty("--news-fit");
  }

  document.querySelectorAll(".news-table").forEach((table) => {
    const entries = Array.from(table.querySelectorAll("td"), (cell) => ({ cell, tail: tailRange(cell) }));
    // Fitting changes the table height. Only a width change needs another pass.
    let width;
    const observer = new ResizeObserver(([entry]) => {
      if (width === entry.contentRect.width) return;
      width = entry.contentRect.width;
      requestAnimationFrame(() => fit(entries));
    });
    document.fonts.ready.then(() => observer.observe(table));
  });
})();
