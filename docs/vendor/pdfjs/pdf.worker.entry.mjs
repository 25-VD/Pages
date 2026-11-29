// Worker entry: install polyfills first, then start the real pdf.js worker.
import "./polyfills.mjs";
import "./pdf.worker.min.mjs";
