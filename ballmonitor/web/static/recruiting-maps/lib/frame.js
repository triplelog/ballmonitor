/* In an embed page on triplelog.com: tell the post that frames it how tall the content is,
   so lib/post.js can size the <iframe> to fit (the iframe's own height is the fallback). */
(function () {
  if (window.parent === window) return;
  var last = -1;
  function send() {
    var h = Math.ceil(document.body.getBoundingClientRect().height);
    if (h !== last) { last = h; window.parent.postMessage({ triplelogEmbed: location.pathname, h: h }, "*"); }
  }
  if (window.ResizeObserver) new ResizeObserver(send).observe(document.body);
  // post.js may start after this page has loaded: it asks every frame to report again.
  window.addEventListener("message", function (e) {
    if (e.source === window.parent && e.data && e.data.triplelogEmbedHello) { last = -1; send(); }
  });
  window.addEventListener("load", send);
  send();
})();
