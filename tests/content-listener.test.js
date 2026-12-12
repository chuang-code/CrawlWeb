const assert = require("node:assert/strict");
const {test} = require("node:test");
const {createContentDOM} = require("./helpers/content-dom");

test("registers the clipping message listener immediately, without waiting for DOMContentLoaded", t => {
    const {messageListeners} = createContentDOM(t, "<!DOCTYPE html><html><body><p>page</p></body></html>");
    assert.equal(messageListeners.length, 1);
});
