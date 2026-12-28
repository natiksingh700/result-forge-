/* Keep fixed bottom navigation out of the on-screen keyboard's way.
   Android WebView adjustResize shrinks the layout viewport; mobile browsers
   may shrink only visualViewport. Focus alone is not a keyboard signal. */
(() => {
    'use strict';
    const root = document.documentElement;
    const vv = window.visualViewport;
    const height = () => Math.min(window.innerHeight, vv?.height || window.innerHeight);
    const textField = () => {
        const el = document.activeElement;
        if (!el || el.readOnly || el.disabled || el.inputMode === 'none') return false;
        return el.isContentEditable || el.tagName === 'TEXTAREA' ||
            (el.tagName === 'INPUT' && /^(text|search|email|url|tel|password|number)$/.test(el.type));
    };
    let width = window.innerWidth, fullHeight = height(), open = false;
    function update() {
        const current = height(), layoutWidth = window.innerWidth;
        // Rotation or desktop resizing changes the reference viewport.
        if (Math.abs(layoutWidth - width) > 2) {
            width = layoutWidth;
            fullHeight = current;
            open = false;
        }
        const focused = textField();
        if (!open && !focused) fullHeight = current;
        else fullHeight = Math.max(fullHeight, current);
        const threshold = Math.max(90, Math.min(140, fullHeight * .18));
        // Ignore pinch-zoom and browser toolbar movement. Retain state while
        // moving between fields or while the keyboard is animating closed.
        const reduced = (vv?.scale || 1) < 1.05 &&
            Math.max(fullHeight - current, window.innerHeight - current) >= threshold;
        open = reduced && (focused || open);
        root.classList.toggle('rf-keyboard-open', open);
    }
    window.addEventListener('resize', update, {passive:true});
    vv?.addEventListener('resize', update, {passive:true});
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', () => requestAnimationFrame(update));
    window.addEventListener('pageshow', update);
    update();
})();
