// Runs before the church's own script (main.js, the same file as on the owner's private test pages): what the app around
// this frame (../home.js) lends it. The files come through the app's sign-in and stay on the phone, never straight from
// here; what the church stores on the phone has names of its own; and the app hears how it goes. Opened by itself, or in
// another site's frame, there is none of that (`frameElement` is null there), so it goes home.
(() => {
  const own = window.frameElement;
  const lent = own?.church;
  if (!lent) return void window.location.replace('/');
  window.PAGE = 'cover=f_*&skins=1&data=rest/';
  window.KEEP = 'th-pauls-';
  /** As `fetch`, for a file of the church by its path (`night/cover/f_00-0.bin`); one it does not have is a 404. */
  window.FILES = async (path) => {
    const blob = await lent.file(String(path));
    return blob ? new Response(blob) : new Response(null, { status: 404 });
  };
  window.TOLD = lent.told;
})();
