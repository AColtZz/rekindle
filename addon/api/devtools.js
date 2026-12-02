/* Demo / development only: runs code sent by scripts/devtest.py ("eval" command) in the mail window.
   Loaded by the debug harness in api/implementation.js, which only runs with the pref
   extensions.minimalcards.debug (set in the demo profile alone). scripts/package-atn.sh leaves this
   file out of the addons.thunderbird.net build; without it the "eval" command simply fails. */
/* exported runCode */
function runCode(code, win, cw, doc, Services, MailServices, mc) {
  const fn = new Function("win", "cw", "doc", "Services", "MailServices", "mc", `return (async () => { ${code} })();`);
  return fn(win, cw, doc, Services, MailServices, mc);
}
