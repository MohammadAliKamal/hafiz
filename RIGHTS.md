# Rights and licenses

## Recitation audio

Hafiz plays and caches (per surah, for offline use) ayah-by-ayah MP3
recitations served from everyayah.com:

    https://everyayah.com/data/<reciter-set>/<surah><ayah>.mp3

The reciter sets used are listed in `i18n.js` (`RECITERS`). No recitation
audio is bundled in the app itself. Additions use complete published
ayah-by-ayah indexes for all 6,236 verses. Alternate bitrates of the
same recording are not separate choices. The catalog follows the app
text's Hafs verse numbering; translation and Warsh sets are not used.

### License evidence

- EveryAyah.com is operated by Verse By Verse Quran. The site's current
  pages publish no license statement, but its own "License for MP3s" page
  presented the recordings under the **Creative Commons
  Attribution-NonCommercial 2.5 Canada** license. That page is no longer
  live; the last working capture (October 21, 2012) is archived at the
  Wayback Machine:

  https://web.archive.org/web/20121021062917/http://www.versebyversequran.com/site/license

  The archived page embeds the CC BY-NC 2.5 Canada license deed
  (creativecommons.org/licenses/by-nc/2.5/ca/).

- Corroboration: QuraNor's sources page
  (https://www.quranor.com/sources/, checked November 2026) records the
  EveryAyah license as "CC BY-NC 2.5 Canada (2015 snapshot)" and quotes
  the site's terms verbatim: "This work is licensed under a Creative
  Commons Attribution-Noncommercial 2.5 Canada License. Feel free to link
  directly to our site (www.everyayah.com) or mirror the files on your own
  server if you like."

- The timings-files disclaimer
  (https://everyayah.com/data/timings_files/000_disclaimer.txt) requires
  linking back to the site. Hafiz does not use the timing files, but the
  app links back to everyayah.com from its About screen regardless, as
  attribution under CC BY-NC, alongside a link to the license deed itself
  (https://creativecommons.org/licenses/by-nc/2.5/ca/).

### Ownership note

The recordings themselves belong to their reciters and publishers;
everyayah.com collected and split them into per-ayah files. Hafiz is a
free, non-commercial app (no price, no ads, no in-app purchases), uses
the recordings unaltered, and credits everyayah.com in the app.

## Listen2Quran restored audio

The catalog was checked against Listen2Quran's developer catalog at
https://listen2quraan.pages.dev/api/v1/catalog.json. Hafiz lists only
Hafs recordings that advertise all 114 surahs with stream and timing,
and whose 114 archived timing files all pass Hafiz’s checks for ordered,
complete ayah ranges. Timing coverage is not an acoustic verification
of every boundary. Unrestored EveryAyah editions stay available.
Playback uses the published whole-surah M4A and timing metadata to stop
at ayah boundaries, without editing or bundling recordings. Offline
storage saves each selected surah and its validated timing data, not a
second public copy. See https://listen2quran.app/ and the publisher's
archive https://huggingface.co/datasets/TheGreatQuran/Listen2Quran.

Restored with SAWT by Quran-Lab (https://quranlab.ai/).
https://huggingface.co/Quran-Lab/sawt-v6-pro/blob/main/LICENSE documents
SAWT-NC-2.1 and the required attribution. Hafiz is free, has no ads or
paid features, and labels restored editions. The SAWT license is not an
independent confirmation of upstream recording rights. Keep this caveat
open before public distribution; no endorsement is implied.

## Coach voice prompts

The short coach voice prompts in `coach/*.mp3` were produced for Hafiz
by its developer and are part of this repository.

## Speech recognition model

The on-device speech model is downloaded once from Hugging Face
(whisper-base-ar-quran variants; see `worker.js`) and is covered by its
own license there.
