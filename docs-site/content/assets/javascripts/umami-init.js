// Visit statistics: FLOWTIVO's own Umami at analytics.flowtivo.com (FLOWTIVO/gitops
// apps/umami). zensical.toml's extra_javascript runs this file on every page. It starts
// Umami's tracker, umami.js next to it, with this site's settings, which a script of
// extra_javascript cannot carry. The tracker is served from this site, so the analytics host
// only receives page views and runs no code here (the Content-Security-Policy, gitops
// apps/tinfirm-docs, allows it for connect-src alone).
//
// It counts docs.tinfirm.com only, so `make docs-serve` sends nothing, and nothing when the
// browser sends Do Not Track. No cookie, nothing kept on the device. The website id is no
// secret, every page shows it; gitops apps/umami/PREDEPLOY.md creates the website with it.
// tinfirm.com/privacy, linked from the footer, tells visitors what it sends.
(function () {
  if (document.getElementById('umami-tracker')) return;
  var script = document.createElement('script');
  script.id = 'umami-tracker';
  script.src = document.currentScript.src.replace(/umami-init\.js(\?.*)?$/, 'umami.js');
  script.setAttribute('data-host-url', 'https://analytics.flowtivo.com');
  script.setAttribute('data-website-id', '2c476c59-5714-4d31-8140-997cc8c6563b');
  script.setAttribute('data-domains', 'docs.tinfirm.com');
  script.setAttribute('data-do-not-track', 'true');
  document.head.appendChild(script);
})();
