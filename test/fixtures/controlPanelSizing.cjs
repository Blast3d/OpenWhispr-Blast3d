"use strict";

// Runs in the webview document. Only its public controls and layout are observed.
async function checkActualSize({ stage, image, sizing }, native) {
  const assert = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const near = (value, expected) => Math.abs(value - expected) <= 2;
  const painted = () =>
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const viewport = () => {
    const rect = stage.getBoundingClientRect();
    return {
      x: rect.x + stage.clientLeft,
      y: rect.y + stage.clientTop,
      width: stage.clientWidth,
      height: stage.clientHeight,
    };
  };
  function checkFit() {
    const view = viewport();
    const rect = image.getBoundingClientRect();
    const scale = Math.min(view.width / native.width, view.height / native.height);
    assert(
      near(rect.width, native.width * scale) && near(rect.height, native.height * scale),
      "Fit must preserve the source aspect ratio and fill the available axis"
    );
    assert(
      near(rect.x + rect.width / 2, view.x + view.width / 2) &&
        near(rect.y + rect.height / 2, view.y + view.height / 2),
      "Fit must center the image in the stage"
    );
    return { width: rect.width, height: rect.height };
  }
  const select = (mode) => {
    sizing.value = mode;
    sizing.dispatchEvent(new Event("change"));
  };
  await painted();
  const fillView = viewport();
  const fillImage = image.getBoundingClientRect();
  assert(
    fillImage.width >= fillView.width - 1 && fillImage.height >= fillView.height - 1,
    "Default mode must fill both axes for an ultrawide desktop frame"
  );
  assert(near(fillImage.width / fillImage.height * native.height, native.width), "Fill stretched the image");
  assert(stage.offsetHeight - stage.clientHeight === 15, "Fixture must reserve a classic horizontal scrollbar gutter");
  assert(stage.scrollHeight === stage.clientHeight && stage.offsetWidth === stage.clientWidth,
    "An ultrawide frame must fill the visible height with a single horizontal scrollbar");
  assert(Math.abs(stage.scrollLeft * 2 - (stage.scrollWidth - stage.clientWidth)) < 3,
    "Fill must initially center an ultrawide dashboard");
  select("fit");
  await painted();
  const fit = checkFit();
  select("actual");
  await painted();
  const size = image.getBoundingClientRect();
  assert(
    near(size.width, native.width) && near(size.height, native.height),
    "Actual size " +
      size.width +
      "x" +
      size.height +
      " must match the renderer " +
      native.width +
      "x" +
      native.height
  );
  stage.scrollTo(stage.scrollWidth, stage.scrollHeight);
  await painted();
  const rect = image.getBoundingClientRect();
  const view = viewport();
  const scroll = { x: stage.scrollLeft, y: stage.scrollTop };
  function checkAxis(size, space, scroll, edge, origin) {
    if (size > space + 1) {
      assert(
        scroll > 0 && near(edge, origin + space),
        "Scrolled edge is not reachable inside the scrollbar"
      );
    } else {
      assert(
        near(scroll, 0) && near(edge, origin + (size + space) / 2),
        "Fitting axis should stay centered without scrolling"
      );
    }
  }
  checkAxis(rect.width, view.width, scroll.x, rect.right, view.x);
  checkAxis(rect.height, view.height, scroll.y, rect.bottom, view.y);
  const clientX = Math.floor(
    (Math.max(rect.left, view.x) + Math.min(rect.right, view.x + view.width)) / 2
  );
  const clientY = Math.floor(
    (Math.max(rect.top, view.y) + Math.min(rect.bottom, view.y + view.height)) / 2
  );
  const target = document.elementFromPoint(clientX, clientY);
  assert(target && stage.contains(target), "Translated point must hit the visible stage");
  const hit = {
    clientX,
    clientY,
    x: clientX - view.x + scroll.x - Math.max(0, (view.width - native.width) / 2),
    y: clientY - view.y + scroll.y - Math.max(0, (view.height - native.height) / 2),
  };
  target.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      isPrimary: true,
      pointerType: "mouse",
      button: -1,
      clientX,
      clientY,
    })
  );
  await painted();
  select("fit");
  await painted();
  assert(stage.scrollLeft === 0 && stage.scrollTop === 0, "Fit must reset scrolling");
  return {
    fit,
    actual: { width: size.width, height: size.height },
    scroll,
    hit,
    restored: checkFit(),
  };
}
module.exports = { checkActualSize };
