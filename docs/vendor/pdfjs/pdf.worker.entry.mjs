// Worker entry: install polyfills first, then start the real pdf.js worker.
import "./polyfills.mjs?v=8";
import "./pdf.worker.min.mjs";
