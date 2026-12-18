// Runs first. The page stays hidden until this confirms it is not inside
// another site's frame, which blocks clickjacking and look-alike wrappers.
(function () {
  "use strict";
  var framed = true;
  try {
    framed = window.top !== window.self;
  } catch (error) {}
  document.documentElement.className = framed ? "framed" : "ready";
})();
