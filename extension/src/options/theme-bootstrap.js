// Runs synchronously in <head> before the stylesheet is evaluated. Applies
// the user's saved theme choice to <html data-theme> so the page never
// flashes the wrong palette (avoids FOUC). MV3 forbids inline scripts on
// extension pages — this lives in its own file for that reason.
(function () {
  try {
    var t = localStorage.getItem("yqs:options:theme") || "auto";
    if (t !== "light" && t !== "dark" && t !== "auto") t = "auto";
    document.documentElement.setAttribute("data-theme", t);
  } catch (e) {
    document.documentElement.setAttribute("data-theme", "auto");
  }
})();
