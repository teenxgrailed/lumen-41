// Jest runs CommonJS and cannot load parse5 8 (ESM only), which
// isomorphic-dompurify 2.35 reaches through jsdom 27. Tests that sanitize HTML
// get the same DOMPurify on the dev jsdom (jest-environment-jsdom, parse5 7)
// instead. Production does not use this mapping.
const { JSDOM } = require("jsdom");
const createDOMPurify = require("dompurify");

const purifier = createDOMPurify(new JSDOM("").window);

module.exports = purifier;
module.exports.default = purifier;
module.exports.sanitize = purifier.sanitize.bind(purifier);
