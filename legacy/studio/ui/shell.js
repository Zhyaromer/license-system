'use strict';
(() => {
  const manager = document.getElementById('manager-page');
  const issuer = document.getElementById('issuer-page');
  const tabs = [document.getElementById('manager-tab'), document.getElementById('generator-tab')];
  const show = (generate = false) => {
    manager.hidden = generate; issuer.hidden = !generate;
    tabs[0].classList.toggle('active', !generate); tabs[1].classList.toggle('active', generate);
    tabs[0].setAttribute('aria-current', !generate ? 'page' : 'false'); tabs[1].setAttribute('aria-current', generate ? 'page' : 'false');
    window.scrollTo(0, 0);
    if (generate) window.dispatchEvent(new Event('studio-generator-open'));
  };
  tabs[0].onclick = () => show(); tabs[1].onclick = () => show(true);
  window.addEventListener('studio-show-manager', () => show());
  window.addEventListener('studio-session-ended', () => show());
})();
