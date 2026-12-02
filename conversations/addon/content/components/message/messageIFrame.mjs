/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import React from "react";
import PropTypes from "prop-types";
import { messageActions } from "../../reducer/reducerMessages.mjs";
import { summaryActions } from "../../reducer/reducerSummary.mjs";
import { Quoting } from "../../utils/quoting.mjs";

let index = 0;

const domParser = new DOMParser();
const TOGGLE_TEMPLATE = `<button
    class="link"
    style="cursor: pointer; user-select: none; background-color: inherit; border: inherit;"
    show-text=""
    hide-text=""
  >
    SHOW/HIDE
  </button>`;

/**
 * Create a DOM node that, when clicked, will hide or unhide `node`.
 * The returned DOM node is automatically attached to the DOM right before `node`.
 *
 * @param {object} node
 * @param {object} root0
 * @param {string} root0.showText
 * @param {string} root0.hideText
 * @param {string} [root0.linkClass]
 * @param {number} [root0.smallSize]
 * @param {string} [root0.linkColor]
 * @param {boolean} [root0.startHidden]
 * @param {Function} [root0.onToggle]
 * @returns {object}
 */
function createToggleForNode(
  node,
  {
    showText,
    hideText,
    linkClass = "",
    smallSize = 11,
    linkColor = "orange",
    startHidden = true,
    onToggle = () => {},
  }
) {
  const toggle = /** @type {HTMLButtonElement} */ (
    domParser.parseFromString(TOGGLE_TEMPLATE, "text/html").body.childNodes[0]
  );
  toggle.setAttribute("show-text", showText);
  toggle.setAttribute("hide-text", hideText);
  toggle.style.color = linkColor;
  toggle.style.fontSize = smallSize.toString();
  toggle.classList.add(...linkClass.split(/\s/));

  function show() {
    toggle.textContent = `- ${toggle.getAttribute("hide-text")} -`;
    toggle.setAttribute("state", "visible");
    node.style.display = "";
    // The callback may want to do something with the size of the revealed node, so call the callback after it's visible
    onToggle(true, node);
  }

  function hide() {
    toggle.textContent = `- ${toggle.getAttribute("show-text")} -`;
    toggle.setAttribute("state", "hidden");
    // The callback may want to do something with the size of the revealed node, so call the callback before it's hidden
    onToggle(false, node);
    node.style.display = "none";
  }

  toggle.addEventListener(
    "click",
    (event) => {
      if (toggle.getAttribute("state") === "visible") {
        hide();
      } else {
        show();
      }
    },
    true
  );

  if (startHidden) {
    hide();
  } else {
    show();
  }

  node.insertAdjacentElement("beforebegin", toggle);

  return toggle;
}

/**
 * Generate a callback for the `onToggle` function of a toggle element.
 * The callback will automatically resize the supplied iframe to grow or
 * shrink depending on whether the toggle is in the open state or closed state.
 *
 * @param {*} iframe
 * @returns {Function}
 */
function toggleCallbackFactory(iframe) {
  return (visible, node) => {
    const cs = iframe.contentWindow.getComputedStyle(node);
    const h =
      node.getBoundingClientRect().height +
      parseFloat(cs.marginTop) +
      parseFloat(cs.marginBottom);
    if (visible) {
      iframe.style.height = parseFloat(iframe.style.height) + h + "px";
    } else {
      iframe.style.height = parseFloat(iframe.style.height) - h + "px";
    }
  };
}

/**
 * Sleep for the specified number of milliseconds
 *
 * @param {number} ms - milliseconds to sleep
 */
async function sleep(ms) {
  return new Promise((resolve, reject) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Runs `func()` asynchronously until `validator(func())` is truthy.
 * Sets progressively longer timeouts between calls to `func()` until
 * eventually erroring.
 *
 * @param {Function} func
 * @param {Function} validator
 */
async function runUntilValid(func, validator) {
  let ret = func();
  if (validator(ret)) {
    return ret;
  }
  // Wait for up to half a second.
  const TIMEOUTS = [
    0, 0, 10, 10, 10, 10, 20, 20, 20, 50, 50, 50, 50, 50, 50, 50, 50,
  ];
  for (const timeout of TIMEOUTS) {
    await sleep(timeout);
    ret = func();
    if (validator(ret)) {
      return ret;
    }
  }
  throw new Error(
    `Waited for intervals of ${TIMEOUTS} milliseconds, but validator never passed`
  );
}

/**
 * This class exists because we need to manually manage the iframe - we don't
 * want it reloading every time a prop changes.
 *
 * We only load the iframe when we need to - when it is expanded. If it is
 * collapsed, we avoid it. This helps performance.
 *
 * The height mechanism is awkward - we generally set the height short when
 * we start to render it, then expand it to the correct height once loaded,
 * which attempts to avoid a sub-scroll.
 */
// Rekindle: does this HTML mail declare its own dark mode (meta color-scheme or a dark media query)?
function bbmSupportsDark(doc) {
  for (const meta of doc.querySelectorAll('meta[name="color-scheme"], meta[name="supported-color-schemes"]')) {
    if (/dark/i.test(meta.getAttribute("content") || "")) {
      return true;
    }
  }
  for (const style of doc.querySelectorAll("style")) {
    const text = style.textContent || "";
    // not our own sheets: the reader's dark rules mention prefers-color-scheme too
    if (style.id == "bbm-mode" || text.includes("darkReaderEnabled")) {
      continue;
    }
    if (/prefers-color-scheme\s*:\s*dark/i.test(text)) {
      return true;
    }
  }
  return false;
}

// Rekindle: colour helpers for the dark reader (A: leave already-dark mails alone, B: smart recolour)
function bbmRgb(str) {
  const m = /rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?/.exec(str || "");
  if (!m) {
    return null;
  }
  let a = m[4] === undefined ? 1 : parseFloat(m[4]);
  if (m[4]?.endsWith("%")) {
    a /= 100;
  }
  return { r: +m[1] / 255, g: +m[2] / 255, b: +m[3] / 255, a };
}
function bbmToHsl({ r, g, b }) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max == min) {
    return { h: 0, s: 0, l };
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max == r ? (g - b) / d + (g < b ? 6 : 0) : max == g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s, l };
}
function bbmHslCss({ h, s, l }, a = 1) {
  return `hsla(${h.toFixed(1)}, ${(s * 100).toFixed(1)}%, ${(l * 100).toFixed(1)}%, ${a})`;
}
/* Is this mail dark by design? Follows the page from <body> down into the element that fills most of it,
   until one has a background colour of its own. No colour anywhere = the white default page. */
function bbmIsDarkMail(doc) {
  const win = doc.defaultView;
  const area = (el) => el.offsetWidth * el.offsetHeight;
  // not <html>: Thunderbird gives that its own (dark) page colour
  let el = doc.body;
  for (let depth = 0; el && depth < 8; depth++) {
    const cs = win.getComputedStyle(el);
    const c = bbmRgb(cs.backgroundColor);
    // <body> has Thunderbird's page colour; it only counts when the mail sets one itself
    const own = el != doc.body || el.hasAttribute("bgcolor") || /background/i.test(el.getAttribute("style") || "");
    if (own && c && c.a > 0.5) {
      return bbmToHsl(c).l < 0.3;
    }
    let best = null;
    for (const child of el.children) {
      if (!best || area(child) > area(best)) {
        best = child;
      }
    }
    if (!best || area(best) < 0.3 * area(el)) {
      return false;
    }
    el = best;
  }
  return false;
}
/* Smart colours: light backgrounds and borders get dark, dark text gets light; hue and saturation stay.
   Pictures and anything on a background image keep their colours. Returns the inline-style changes. */
function bbmSmartPlan(doc) {
  const win = doc.defaultView;
  const SKIP = new Set(["IMG", "SVG", "VIDEO", "CANVAS", "PICTURE", "SCRIPT", "STYLE", "BR", "HEAD", "META", "LINK"]);
  const darkBg = (c) => {
    const hsl = bbmToHsl(c);
    return hsl.l > 0.5 ? bbmHslCss({ ...hsl, s: hsl.s * 0.8, l: 0.09 + (1 - hsl.l) * 0.45 }, c.a) : null;
  };
  const lightText = (c) => {
    const hsl = bbmToHsl(c);
    return hsl.l < 0.6 ? bbmHslCss({ ...hsl, l: 0.9 - hsl.l * 0.35 }, c.a) : null;
  };
  const plan = [];
  const walk = (el, onImage) => {
    if (SKIP.has(el.tagName.toUpperCase())) {
      return;
    }
    const cs = win.getComputedStyle(el);
    const props = [];
    const image = onImage || (cs.backgroundImage && cs.backgroundImage != "none");
    const root = el == doc.documentElement || el == doc.body;
    const bg = bbmRgb(cs.backgroundColor);
    if (bg && bg.a > 0 && !image) {
      const v = root ? (bbmToHsl(bg).l > 0.5 ? "transparent" : null) : darkBg(bg);
      if (v) {
        props.push(["background-color", v]);
      }
    }
    if (!onImage) {
      const fg = bbmRgb(cs.color);
      const v = fg && lightText(fg);
      if (v) {
        props.push(["color", v]);
      }
    }
    for (const side of ["top", "right", "bottom", "left"]) {
      if (parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0) {
        const c = bbmRgb(cs.getPropertyValue(`border-${side}-color`));
        const v = c && c.a > 0 && darkBg(c);
        if (v) {
          props.push([`border-${side}-color`, v]);
        }
      }
    }
    if (props.length) {
      // remember the mail's own inline value of each property, to put back when switched off
      plan.push({ el, props: props.map(([prop, value]) => [prop, value, el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]) });
    }
    for (const child of el.children) {
      walk(child, image);
    }
  };
  walk(doc.documentElement, false);
  return plan;
}

export class MessageIFrame extends React.Component {
  #addedRemoteContentListener = false;

  constructor(props) {
    super(props);
    this.index = index++;
    this.currentId = null;
    this.loading = false;
    this.onClickIframe = this.onClickIframe.bind(this);
    this._waitingForDom = false;
    this._remoteContentListener = this._onMsgHasRemoteContent.bind(this);
  }

  get iframeName() {
    return `convIframe${this.props.id}`;
  }

  componentDidUpdate(prevProps) {
    // Rekindle: the sun/moon toggle switches an open mail at once (no reload, no flash)
    if (prevProps.darkReaderEnabled != this.props.darkReaderEnabled && this.iframe?.contentDocument?.body) {
      this.bbmApplyMode(this.iframe.contentDocument);   // instant: no reload, no fade
    }
    let startLoad = false;
    // dueToExpansion is used so that we can indicate if this load is happening
    // as a result of an expansion or not. If it is a user expansion, we don't
    // want to scroll the message to view, since the user may be viewing somewhere
    // else.
    this.dueToExpansion = undefined;
    if (prevProps.id != this.props.id) {
      this.iframe.classList.remove(`convIframe${prevProps.id}`);
      this.iframe.classList.add(this.iframeName);
      this.reRegisterContentListener(`convIframe${prevProps.id}`);
      this.props.dispatch(
        summaryActions.messageUnloaded({
          msgId: prevProps.id,
        })
      );
    }
    if (prevProps.id != this.props.id && this.props.expanded) {
      // This is a hack which ensures that the iframe is a minimal height, so
      // that when the message loads, the scroll height is set correctly, rather
      // than to the potential height of the previously loaded message.
      // TODO: Could we use a client height somewhere along the line?
      this.iframe.classList.remove("hidden");
      this.iframe.style.height = "20px";
      startLoad = true;
      this.dueToExpansion = false;
    }
    let dueToReload = false;
    if (this.props.expanded) {
      this.iframe.classList.remove("hidden");
      if (
        this.currentId != this.props.id ||
        (prevProps.hasRemoteContent && !this.props.hasRemoteContent) ||
        (!prevProps.smimeReload && this.props.smimeReload)
      ) {
        startLoad = true;
        if (this.dueToExpansion === undefined) {
          this.dueToExpansion = true;
        }
        if (!prevProps.smimeReload && this.props.smimeReload) {
          dueToReload = true;
        }
        this.iframe.style.height = "20px";
      }
    } else {
      // Never start a load if we're going to be hidden.
      startLoad = false;
      // If we're changing URL, then also force the iframe to be about:blank.
      // This ensures that if the message is subsequently expanded, the proper
      // notifications are sent.
      if (prevProps.id != this.props.id) {
        this.iframe.src = "about:blank";
        this.currentId = null;
      }
      this.iframe.classList.add("hidden");
    }
    if (startLoad) {
      this.loading = true;
      this.currentId = this.props.id;
      this.props.dispatch(
        summaryActions.msgStreamMsg({
          dueToExpansion: this.dueToExpansion,
          id: this.props.id,
          // This supports early load completion if we're in a WebExtension context
          // and we don't actually load the message currently.
          iframe: this.iframe,
          dueToReload,
        })
      );
    }
  }

  componentDidMount() {
    this.iframe = this.div.ownerDocument.createElement("iframe");
    this.iframe.setAttribute("style", "height: 20px; overflow-y: hidden");
    this.iframe.setAttribute("type", "content");
    this.iframe.setAttribute("sandbox", "allow-same-origin");
    this.iframe.classList.add(this.iframeName);
    this.div.appendChild(this.iframe);

    this.registerListeners();
    if (this.props.expanded) {
      this.currentId = this.props.id;
      this.loading = true;
      this.dueToExpansion = false;
      this.props.dispatch(
        summaryActions.msgStreamMsg({
          id: this.props.id,
          // This supports early load completion if we're in a WebExtension context
          // and we don't actually load the message currently.
          iframe: this.iframe,
        })
      );
    } else {
      this.iframe.classList.add("hidden");
    }
  }

  componentWillUnmount() {
    this.bbmResize?.disconnect(); // Rekindle
    this.bbmResize = null;
    if (this.loading) {
      this.props.dispatch(
        summaryActions.msgStreamLoadFinished({
          dueToExpansion: this.dueToExpansion,
          id: this.props.id,
          iframe: this.iframe,
        })
      );
      this.loading = false;
    }
    this.unregisterListeners();
  }

  reRegisterContentListener(previousFrameName) {
    if (this.#addedRemoteContentListener) {
      browser.convMsgWindow.onMsgHasRemoteContent.removeListener(
        this._remoteContentListener,
        this.props.tabId,
        this.props.winId,
        previousFrameName
      );
      this.#addedRemoteContentListener = false;
    }
    browser.convMsgWindow.onMsgHasRemoteContent.addListener(
      this._remoteContentListener,
      this.props.tabId,
      this.props.winId,
      this.iframeName
    );
    this.#addedRemoteContentListener = true;
  }

  registerListeners() {
    if (!this._loadListener) {
      this._loadListener = this._onLoad.bind(this);
      this.iframe.addEventListener("load", this._loadListener, {
        capture: true,
      });
      this._domloadListener = this._onDOMLoaded.bind(this);
      browser.convMsgWindow.onMsgHasRemoteContent.addListener(
        this._remoteContentListener,
        this.props.tabId,
        this.props.winId,
        this.iframeName
      );
      this.#addedRemoteContentListener = true;
      if (window.browsingContext) {
        window.browsingContext.embedderElement.addEventListener(
          "click",
          this.onClickIframe
        );

        window.browsingContext.embedderElement.addEventListener(
          "DOMContentLoaded",
          this._domloadListener,
          { capture: true }
        );
      } else {
        console.warn("Not adding DOM loaded/click listeners for iframe");
      }
    }
    window.addEventListener("unload", () => this.unregisterListeners(), {
      once: true,
    });
  }

  unregisterListeners() {
    if (!this._loadListener) {
      return;
    }
    this.iframe.removeEventListener("load", this._loadListener, {
      capture: true,
    });
    this._loadListener = null;
    browser.convMsgWindow.onMsgHasRemoteContent.removeListener(
      this._remoteContentListener,
      this.props.tabId,
      this.props.winId,
      this.iframeName
    );
    this.#addedRemoteContentListener = false;

    if (window.browsingContext?.embedderElement) {
      window.browsingContext.embedderElement.removeEventListener(
        "click",
        this.onClickIframe
      );
      window.browsingContext.embedderElement.removeEventListener(
        "DOMContentLoaded",
        this._domloadListener,
        { capture: true }
      );
    }
    delete this._domloadListener;
  }

  /** Rekindle: re-measure when the reader gets wider or narrower (the text rewraps) */
  bbmWatchWidth() {
    if (this.bbmResize || !this.iframe) return;
    let lastWidth = 0;
    this.bbmResize = new ResizeObserver((entries) => {
      const w = Math.round(entries[0].contentRect.width);
      if (w && w != lastWidth) { lastWidth = w; this.adjustHeight(); }
    });
    this.bbmResize.observe(this.iframe);
  }

  async adjustHeight() {
    this.bbmWatchWidth();
    const doAdjustment = () => {
      const iframeDoc = this.iframe.contentDocument;

      // Sometimes vertical scroll bars may still appear. This is typically due
      // to tables having height=100% with additional items outside the table.
      // They should be doing something like height="calc(100% - n)".
      // It is unclear at this time if this is a Gecko issue, or a general
      // standards issue. See #1517 for more details.
      // We also add a +3 to try and avoid some emails getting scrollbars
      // at all.
      // Rekindle: shrink first, then measure. The document is at least as tall as the
      // frame, so measuring a tall frame kept it tall and every re-measure added 3px more.
      this.iframe.style.height = "1px";
      this.iframe.getBoundingClientRect(); // force layout, or the frame still has its old height here
      const scrollHeight = iframeDoc.documentElement.scrollHeight + 3;
      this.iframe.style.height = scrollHeight + "px";

      // So now we might overflow horizontally, which causes a horizontal
      // scrollbar to appear, which narrows the vertical height available,
      // which causes a vertical scrollbar to appear.
      let iframeStyle = window.getComputedStyle(this.iframe);
      let iframeExternalWidth = parseInt(iframeStyle.width);
      // 20px is a completely arbitrary default value which I hope is
      // greater
      if (iframeDoc.body.scrollWidth > iframeExternalWidth) {
        this.iframe.style.height =
          iframeDoc.documentElement.scrollHeight + 23 + "px";
      }
    };
    try {
      // When blockquotes are detected, an async function is run to compute
      // their height. We need to wait for this function to finish before we
      // adjust the height of the whole iframe. This is accomplished by waiting
      // for `this._waitingForDom` to be set to `false`.
      await runUntilValid(
        () => {},
        () => !this._waitingForDom
      );
      window.requestAnimationFrame(() => {
        doAdjustment();
      });
    } catch (e) {
      console.warn(
        "Possible race condition; timed out while trying to adjust iframe height",
        e
      );
      window.requestAnimationFrame(() => {
        doAdjustment();
      });
    }
  }

  _onLoad(event) {
    if (event.target.browsingContext?.currentURI?.spec == "about:blank") {
      return;
    }
    // TODO: Handle BIDI

    this.adjustHeight();
    this.loading = false;
    this.props.dispatch(
      summaryActions.msgStreamLoadFinished({
        dueToExpansion: this.dueToExpansion,
        id: this.props.id,
        iframe: this.iframe,
      })
    );
  }

  tweakFonts(iframeDoc) {
    if (!this.props.prefs.tweakBodies) {
      return [];
    }

    let textSize = Math.round(
      this.props.defaultFontSize * this.props.tenPxFactor * 1.2
    );

    // Assuming 16px is the default (like on, say, Linux), this gives
    //  18px and 12px, which is what Andy had in mind.
    // We're applying the style at the beginning of the <head> tag and
    //  on the body element so that it can be easily overridden by the
    //  html.
    // This is for HTML messages only.
    let styleRules = [];
    if (
      iframeDoc.querySelectorAll(":not(.mimemail-body) > .moz-text-html").length
    ) {
      styleRules = [
        "body, table {",
        // "  line-height: 112.5%;",
        "  font-size: " + textSize + "px;",
        "}",
      ];
    }

    // Do some reformatting + deal with people who have bad taste. All these
    // rules are important: some people just send messages with horrible colors,
    // which ruins the conversation view. Gecko tends to automatically add
    // padding/margin to html mails. We still want to honor these prefs but
    // usually they just black/white so this is pretty much what we want.
    let fg = this.props.browserForegroundColor;
    let bg = this.props.browserBackgroundColor;
    styleRules = styleRules.concat([
      "body {",
      "  margin: 0; padding: 0;",
      "}",
      "body:has(> .moz-text-html) {",
      "  color: " + fg + "; background-color: " + bg + ";",
      "}",
    ]);

    return styleRules;
  }

  async detectQuotes(iframe) {
    // Launch various crappy pieces of code heuristics to
    // convert most common quoting styles to real blockquotes. Spoiler:
    // most of them suck.
    Quoting.normalizeBlockquotes(iframe.contentDocument);

    const getQuoteLength = async (node) => {
      function heightFromStyle(style) {
        return parseInt(style.height) / (parseInt(style.fontSize) * 1.5);
      }

      try {
        const style = iframe.contentWindow.getComputedStyle(node);
        // If the computed height returned by `getQuoteLength` is NaN,
        // that means the DOM hasn't had a chance to render it, and so it's
        // size cannot be computed. In this case, we set a timeout to let
        // the DOM render before we measure the height
        this._waitingForDom = true;
        const height = await runUntilValid(
          () => heightFromStyle(style),
          (val) => val && !Number.isNaN(val)
        );
        this._waitingForDom = false;
        return height;
      } catch {
        // message arrived and window is not displayed, arg,
        // cannot get the computed style, BAD
      }
      return undefined;
    };

    // If the first email contains quoted text, it was probably forwarded to us
    // and we don't have the previous email for reference. In this case, don't normalize
    // the quote. See:
    // https://github.com/thunderbird-conversations/thunderbird-conversations/issues/179
    if (this.props.initialPosition > 0) {
      const win = iframe.contentWindow;
      // We look for the first blockquote that is long enough to be hidden
      for (const blockquote of win.document.querySelectorAll("blockquote")) {
        const quoteLength = await getQuoteLength(blockquote);
        if (quoteLength > this.props.prefs.hideQuoteLength) {
          createToggleForNode(blockquote, {
            hideText: browser.i18n.getMessage("messageBody.hideQuotedText"),
            showText: browser.i18n.getMessage("messageBody.showQuotedText"),
            linkClass: "showhidequote",
            smallSize: this.props.prefs.tweakChrome
              ? this.props.defaultFontSize * this.props.tenPxFactor * 1.1
              : Math.round((100 * this.props.defaultFontSize * 11) / 12) / 100,
            linkColor: "orange",
            onToggle: toggleCallbackFactory(iframe),
          });
          // We only put a show/hide button on the first suitable quote,
          // so if we've made it thus far, we're done.
          break;
        }
      }
    }
  }

  detectSigs(iframe) {
    if (!this.props.prefs.hideSigs) {
      return;
    }

    const win = iframe.contentWindow;
    const sigNode = win.document.querySelector(".moz-txt-sig");

    if (sigNode) {
      createToggleForNode(sigNode, {
        hideText: browser.i18n.getMessage("messageBody.hideSigText"),
        showText: browser.i18n.getMessage("messageBody.showSigText"),
        linkClass: "showhidesig",
        smallSize: this.props.prefs.tweakChrome
          ? this.props.defaultFontSize * this.props.tenPxFactor * 1.1
          : Math.round((100 * this.props.defaultFontSize * 11) / 12) / 100,
        linkColor: "rgb(56, 117, 215)",
        onToggle: toggleCallbackFactory(iframe),
      });
    }
  }

  injectCss(iframeDoc) {
    // Base CSS rules
    let cssRules = [
      'blockquote[type="cite"] {',
      "  border-right-width: 0px;",
      "  border-left: 1px #ccc solid;",
      "  color: #666 !important;",
      "}",
      "span.moz-txt-formfeed {",
      "  height: auto;",
      "}",
    ];

    // Additional CSS for dark mode
    cssRules.push(
      `@media screen and (prefers-color-scheme: dark) {
          html.darkReaderEnabled { 
          /* Override Thunderbird's styles in 138+ */
            background-color: inherit;
            color: inherit;
          }
          html.darkReaderEnabled > body {
            filter: invert(100%) hue-rotate(180deg) !important;
            background: rgb(28, 27, 34) !important;
          }
          html.darkReaderEnabled > body :is(img, [style*="background-image:"]:not([style*="background-image: none"]), [background*="."], g-emoji) {
            filter: invert(100%) hue-rotate(180deg) !important;
          }
      }`
    );

    return cssRules;
  }

  /* Rekindle: the sun/moon toggle (dark reader) decides how every mail looks:
       moon: dark. Plain text follows the dark window (light text, no invert); HTML mail is inverted by
             Betterbird's dark reader, unless it supports dark mode itself.
       sun:  white sheet with dark text, for plain text and HTML alike (HTML: unless Customize >
             HTML mail background is "As sent", or the mail brings its own dark mode).
     The rules live in one <style> that is rewritten on a switch; a toggle switches it at once, without reloading the mail. */
  bbmApplyMode(iframeDoc) {
    const isHtml = !!iframeDoc.querySelector(".moz-text-html");
    const isPlain = !isHtml && !!iframeDoc.querySelector(".moz-text-plain, .moz-text-flowed");
    const dark = !!this.props.darkReaderEnabled;
    const smartWanted = document.documentElement.getAttribute("mc-dark-style") == "smart";
    // read the mail's own colours with none of our rules applied: once per mail, the smart plan when first needed
    const measure = (fn) => {
      const root = iframeDoc.documentElement;
      const had = root.classList.contains("darkReaderEnabled");
      root.classList.remove("darkReaderEnabled");
      const own = iframeDoc.getElementById("bbm-mode");
      const ownText = own?.textContent;
      if (own) {
        own.textContent = "";
      }
      this.bbmSmartColours(false);
      try {
        return fn();
      } finally {
        root.classList.toggle("darkReaderEnabled", had);
        if (own) {
          own.textContent = ownText;
        }
      }
    };
    if (this._bbmDoc != iframeDoc) {
      this._bbmDoc = iframeDoc;
      this._bbmPlan = null;
      this._bbmSmartOn = false;
      this._bbmNativeDark = isHtml && measure(() => bbmSupportsDark(iframeDoc) || bbmIsDarkMail(iframeDoc));
    }
    if (isHtml && dark && smartWanted && !this._bbmNativeDark && !this._bbmPlan) {
      this._bbmPlan = measure(() => bbmSmartPlan(iframeDoc));
    }
    const nativeDark = !!this._bbmNativeDark;
    const smart = isHtml && dark && smartWanted && !nativeDark && !!this._bbmPlan;
    // the invert filter: plain text (neutralised below) and HTML in "Invert" style; never a mail that is dark already
    iframeDoc.documentElement?.classList.toggle("darkReaderEnabled", dark && !(isHtml && (nativeDark || smart)));
    this.bbmSmartColours(smart);
    this.iframe.classList.toggle("bbm-html", isHtml);
    let sheet = false;
    const rules = [];
    if (isPlain) {
      if (dark) {
        rules.push(
          ":root:root, :root:root > body { background: transparent !important; }",
          ":root:root { color-scheme: dark !important; } :root:root > body { color: CanvasText !important; }",
          ":root:root.darkReaderEnabled > body, :root:root.darkReaderEnabled > body * { filter: none !important; }"
        );
      } else {
        sheet = true;
      }
    } else if (isHtml) {
      const sheetWanted = document.documentElement.getAttribute("mc-html-sheet") != "asis";
      sheet = !dark && sheetWanted && !nativeDark;
      if (dark && (nativeDark || smart)) {
        // shown in its own (or recoloured) dark colours on the dark reader; default text light
        rules.push(":root:root { color-scheme: dark !important; }");
      }
      if (nativeDark || smart) {
        // no white page around a dark mail: the block's own colour shows in the margin
        rules.push(":root:root, :root:root > body { background: transparent !important; }");
      }
    }
    if (isHtml || isPlain) {
      // the same inner margin in both modes: text never touches the edge and does not move when toggling
      rules.push(":root:root > body { padding: 12px 16px !important; }");
    }
    if (sheet) {
      rules.push(
        ":root:root { color-scheme: light !important; background: #fff !important; }",
        ":root:root > body { background-color: #fff !important; color: #1d1d1f !important; }"
      );
    }
    this.iframe.classList.toggle("bbm-sheet", sheet);
    let style = iframeDoc.getElementById("bbm-mode");
    if (!style) {
      style = iframeDoc.createElement("style");
      style.id = "bbm-mode";
      (iframeDoc.head || iframeDoc.body.previousElementSibling || iframeDoc.documentElement).appendChild(style);
    }
    style.textContent = rules.join("\n");
  }

  /* Rekindle: smart colours on/off for the open mail: inline styles (they beat the mail's own !important);
     switched off, only those properties go back to the mail's own values (quote toggles etc. are kept) */
  bbmSmartColours(on) {
    if (!this._bbmPlan || on == this._bbmSmartOn) {
      return;
    }
    this._bbmSmartOn = on;
    for (const { el, props } of this._bbmPlan) {
      for (const [prop, value, own, prio] of props) {
        if (on) {
          el.style.setProperty(prop, value, "important");
        } else if (own) {
          el.style.setProperty(prop, own, prio);
        } else {
          el.style.removeProperty(prop);
        }
      }
    }
  }

  async _onDOMLoaded(event) {
    if (event.target != this.iframe.contentDocument) {
      return;
    }

    const iframeDoc = this.iframe.contentDocument;

    let styleRules = this.tweakFonts(iframeDoc);
    if (!(
      this.props.realFrom && this.props.realFrom.includes("bugzilla-daemon")
    )) {
      await this.detectQuotes(this.iframe);
    }
    this.detectSigs(this.iframe);
    styleRules = styleRules.concat(this.injectCss(iframeDoc));
    // Ugly hack (once again) to get the style inside the
    // <iframe>. I don't think we can use a chrome:// url for
    // the stylesheet because the iframe has a type="content"
    let style = iframeDoc.createElement("style");
    style.appendChild(iframeDoc.createTextNode(styleRules.join("\n")));
    let head = iframeDoc.body.previousElementSibling;
    head.appendChild(style);
    this.bbmApplyMode(iframeDoc);

    this.adjustHeight();
  }

  _onMsgHasRemoteContent() {
    this.props.dispatch(
      messageActions.setHasRemoteContent({
        // TODO: Not quite right, since we should check this is actually for
        // this intended frame... maybe. iframeNames don't seem to get refreshed
        // because we cache the listeners. Maybe need something more generic
        // especially when switching messages.
        msgId: this.props.id,
        hasRemoteContent: true,
      })
    );
  }

  onClickIframe(event) {
    // Only take clicks for this particular iframe.
    if (event.target.ownerDocument.URL != this.iframe.contentDocument.URL) {
      return;
    }
    // For the standalone window, we use the mail-message handler, which handles the link
    // correctly. This doesn't work in other areas.
    // Note we have to check this here, rather than avoiding adding the listener, as the
    // property might not be initialised when the iframe first starts to load.
    // @backward-compat { version 155 } Pre-155 doesn't have the message manager group
    // available, so we allow the standalone window for that.
    if (this.props.thunderbirdVersion >= 155 && this.props.isStandalone) {
      return;
    }
    this.props.dispatch(
      messageActions.clickIframe({
        event,
      })
    );
  }

  render() {
    // TODO: See comment in componentDidMount
    // <iframe className={`iframe${this.index}`} type="content" ref={f => this.iframe = f}/>
    return React.createElement("div", {
      className: `iframewrap${this.index}`,
      ref: (d) => (this.div = d),
    });
  }
}

MessageIFrame.propTypes = {
  browserBackgroundColor: PropTypes.string.isRequired,
  browserForegroundColor: PropTypes.string.isRequired,
  darkReaderEnabled: PropTypes.bool.isRequired,
  defaultFontSize: PropTypes.number.isRequired,
  dispatch: PropTypes.func.isRequired,
  expanded: PropTypes.bool.isRequired,
  hasRemoteContent: PropTypes.bool.isRequired,
  id: PropTypes.number.isRequired,
  isInTab: PropTypes.bool.isRequired,
  isStandalone: PropTypes.bool.isRequired,
  initialPosition: PropTypes.number.isRequired,
  smimeReload: PropTypes.bool.isRequired,
  tenPxFactor: PropTypes.number.isRequired,
  prefs: PropTypes.object.isRequired,
  realFrom: PropTypes.string.isRequired,
  tabId: PropTypes.number,
  winId: PropTypes.number,
  thunderbirdVersion: PropTypes.number.isRequired,
};
