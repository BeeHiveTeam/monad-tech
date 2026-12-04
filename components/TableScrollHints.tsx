'use client';
import { useEffect } from 'react';

/** Draw a right-edge hint only while a table has more columns to the right. */
export default function TableScrollHints() {
  useEffect(() => {
    const tables = new Map<HTMLTableElement, HTMLElement>();
    const update = (box: HTMLElement) => {
      const more = box.scrollWidth - box.clientWidth - box.scrollLeft > 2;
      if (more) box.dataset.scrollRight = 'true';
      else delete box.dataset.scrollRight;
    };
    const resize = new ResizeObserver(entries => {
      for (const {target} of entries) {
        const box = target instanceof HTMLTableElement ? tables.get(target) : target as HTMLElement;
        if (box) update(box);
      }
    });
    function sync() {
      for (const [table, box] of tables) {
        if (table.isConnected && table.parentElement === box) continue;
        resize.unobserve(table);
        resize.unobserve(box);
        delete box.dataset.scrollRight;
        tables.delete(table);
      }
      for (const table of document.querySelectorAll<HTMLTableElement>('main div > table')) {
        const box = table.parentElement;
        if (!box || tables.has(table)) continue;
        tables.set(table, box);
        resize.observe(table);
        resize.observe(box);
        update(box);
      }
    }
    const observer = new MutationObserver(records => {
      if (records.some(r => [...r.addedNodes, ...r.removedNodes].some(n =>
        n instanceof Element && (n.matches('table') || n.querySelector('table'))))) sync();
    });
    const onScroll = (event: Event) => {
      const box = event.target;
      if (box instanceof HTMLElement && box.querySelector(':scope > table')) update(box);
    };
    sync();
    observer.observe(document.body,{childList:true,subtree:true});
    document.addEventListener('scroll',onScroll,true);
    return () => { observer.disconnect(); resize.disconnect(); document.removeEventListener('scroll',onScroll,true); };
  },[]);
  return null;
}
