# Photos

The seventh app on the ring, and Settings › Photos. Since 2026-11-30 (the owner's decision) there is
one photo editor and one shelf: the editor at `/lab/editor/` and its **Library**. Its design is
[EDITOR.md](../../design/EDITOR.md); its engine is [engine/raw/README.md](../../../engine/raw/README.md).

## 1. What it is

- **The Library is the shelf.** Photos are brought in from the phone (a RAF, or a JPEG) and kept on the
  phone itself: the originals in the browser's private files (OPFS), the edits, ratings, flags and
  looks in IndexedDB (`th-editor`, `th-looks`, `th-engine`; Settings › Account and data › On this phone
  shows them as "Photo editor"). Nothing about a photo goes to the Worker.
- **Every way in lands there.** The ring, a chip, a Briefing tile and the mind's `app.open` open
  `/lab/editor/` (`APPS.photos` in `shared/contract/feed.ts`; `landing()` in `th/registry/apps.js`
  sends any old `/photos/…` link there too). `/photos/` itself is a one-line page that forwards to the
  Library, so old links and the installed app's shortcut still work; `?photo=`, `?edit=` and `?day=`
  simply land on the Library.
- **Settings › Photos** holds the editor's own settings (`photos.*` in `shared/contract/settings.ts`).
- The editor's page is cross-origin isolated by the service worker (`sw.js`, `EDITOR`) so its engine
  can run threads, and is kept for offline use once opened (`photos.offline`).

## 2. What was retired, and what was kept

The Photos app before (the shelf at `frontend/apps/photos/`, its editor and RAW engine
`engine/photos/`, the Google Drive connection, From Drive import (Google's picker), Recently deleted, the
Worker's `/v1/photos/*` routes and its daily Drive pass) was removed on 2026-11-30.

- **No stored data was deleted.** The Core object's tables `photos`, `photo_versions`, `photo_looks`
  and `photos_gone` (schema steps 41–46) and the Auth object's `drive_grant` and `drive_states` (Auth
  step 4) stay exactly as they were; nothing reads, writes, prunes or purges them any more. The
  previews in the private bucket stay too, and the originals stay in the owner's Google Drive.
- **Kept for the editor:** its XMP preset import reads presets through four small modules of the old
  app (`frontend/apps/photos/copied.js`, `edit/fields.js`, `edit/looks-apply.js`,
  `edit/xmp-import.js`) and the recipe tables `shared/contract/photos-recipe.ts` and
  `photos-paste.ts`. `apps/photos/drive.js` and `import.js` are stubs that fail plainly, kept only
  until the editor's own Drive backup (`lab/editor/app/backup.js`) is taken out.
