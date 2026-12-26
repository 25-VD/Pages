// Worker entry: install polyfills first, then start the real pdf.js worker.
import "./polyfills.mjs?v=12";
import "./pdf.worker.min.mjs";
