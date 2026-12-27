// Navigation and workspace controls. Data and account actions stay in document.js.
document.addEventListener('DOMContentLoaded', () => {
    const byId = id => document.getElementById(id);
    const app = byId('mainAppWrapper');
    const nav = byId('portalNav');
    const open = byId('openNav');
    const close = byId('closeNav');
    const shade = app.querySelector('.nav-shade');
    const menu = byId('recordMenu');
    const smallScreen = window.matchMedia('(max-width: 980px)');
    const clock = new Intl.DateTimeFormat('en-IN', {
        weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
    });

    function updateDate() {
        byId('schoolDate').textContent = clock.format(new Date());
    }
    updateDate();
    window.addEventListener('focus', updateDate);

    function setDrawer(visible, returnFocus = true) {
        app.classList.toggle('drawer-open', visible);
        open.setAttribute('aria-expanded', String(visible));
        nav.inert = smallScreen.matches && !visible;
        shade.hidden = !visible;
        app.querySelector('.workspace-header').inert = visible;
        app.querySelector('.app-container').inert = visible;
        if (visible) close.focus();
        else if (returnFocus && smallScreen.matches) open.focus();
    }

    setDrawer(false, false);
    open.addEventListener('click', () => setDrawer(true));
    close.addEventListener('click', () => setDrawer(false));
    shade.addEventListener('click', () => setDrawer(false));
    smallScreen.addEventListener('change', () => setDrawer(false, false));

    nav.addEventListener('click', event => {
        if (!event.target.closest('.sidebar-item') || event.target.closest('#navAccountSectionBtn,#navFeeSectionBtn,#navStaffSectionBtn')) return;
        if (app.classList.contains('drawer-open')) setDrawer(false);
        window.scrollTo(0, 0);
    });
    byId('activityShortcut').addEventListener('click', () => byId('navShowActivityHistoryBtn').click());
    document.addEventListener('click', event => {
        if (!menu.contains(event.target) || event.target.closest('button')) menu.open = false;
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (app.classList.contains('drawer-open')) setDrawer(false);
        if (menu.open) {
            menu.open = false;
            menu.querySelector('summary').focus();
        }
    });
});
